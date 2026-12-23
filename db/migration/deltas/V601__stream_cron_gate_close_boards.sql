-- =============================================================================
-- V601 - cron_gate(): a fifth key, `external-play-close`. Redefines V571's function (`create or replace`); two statements and one key are new.
--        And `fixture_external_play.table_settled_at`, which the second of them reads.
-- =============================================================================
-- THE NUMBER is claimed at merge, not reserved: every member of this family replaces the whole function, so the one applied LAST is the gate.
-- V595 (online knockout tie-break games, another branch) and this one must reach a database in number order; whichever merges second takes
-- a number above every one already on main.
--
-- WHY (owner 2026-12-22). A board whose check-in has ended was closed by the 5-minute sweep, so its players waited up to five minutes for a
-- result nobody was playing for. The Worker now has a job of its own for it, `external-play-close` (apps/cron-worker/src/schedule.ts), due on
-- every pass, about every 30 s. The app must not be called when there is nothing to close, so the job is gated here like the others:
--
--   {"stream-tick": bool, "external-play": bool, "external-play-close": bool, "external-play-premint": bool, "email-outbox": bool}
--
-- WHAT THE KEY ASKS is written at its statement below. It is TRUE only while a board of an OPENED round is 15 s past its OWN check-in deadline (its
-- batch's start, its extensions) and still has nobody's result and no game: never for a paired round nobody opened, never for a round still
-- checking in.
--
-- The 5-minute sweep and its key are untouched: it still closes no-shows with everything else it does, so a gate that answers wrong, a Worker
-- that is off, or a board too old for this key is late by the old five minutes and never lost.
--
-- Everything else is V571's, character for character: the owner guard, every other arm, the grants and the ACL loop. V570's and V571's headers
-- hold the function's own documentation (who may call it, why it is SECURITY DEFINER, why the file name says `stream`); they are merged and
-- applied, so they are not repeated here. apps/web/src/server/__tests__/cron-gate-migration.test.ts holds this file to V571, to window.ts (over
-- real boards, a millisecond either side of the deadline) and to the app statement each arm mirrors.
-- =============================================================================

-- A pass that closes many boards stores each stage's table once, after its last board (sweep/stage-settle.ts). A board whose no-show is in the ledger
-- while this is null still owes that: written by that file alone, so a pass that died before it is finished by the next one.
-- A nullable column is a catalogue-only change, but its lock must not queue behind a long transaction (as V594).
set local lock_timeout = '5s';
alter table ${flyway:defaultSchema}.fixture_external_play add column if not exists table_settled_at timestamptz;
comment on column ${flyway:defaultSchema}.fixture_external_play.table_settled_at is
  'When the stage''s table was stored with this board''s no-show in it (sweep/stage-settle.ts). Null on a board with no no-show, and on one whose table is still owed.';

create or replace function ${flyway:defaultSchema}.cron_gate() returns jsonb
  language plpgsql stable security definer
  set search_path = '' as $$
declare
  online_boards boolean;
  premint_boards boolean;
  close_boards boolean;
  close_tables boolean;
begin
  if not exists (select 1 from pg_catalog.pg_roles where rolname = current_user and (rolsuper or rolbypassrls)) then
    raise exception 'cron_gate: its owner % neither is a superuser nor bypasses row level security, so every table would read as empty and the gate would close for ever', current_user
      using errcode = 'insufficient_privilege';
  end if;

  -- A PAIRED playable fixture (preflight.ts isPlayableFixtureStatus; both entrants set) of an online-play boardgame division (guard.ts
  -- onlinePlayDivisionWhere). The sweep's no-show (sweep/no-show.ts noShowCandidates) and mint retry (sweep/mint-retry.ts retryCandidates)
  -- on a board with NO bridge row yet ask NO division status, no start time and not that its round be open of a paired board, so
  -- neither does this: a completed division with a paired playable fixture is still theirs, and so is a paired board with no start time.
  -- Both act through the guard (guard.ts loadOnlinePlayFixture), which refuses a board with a seat empty: a TBD-vs-TBD placeholder is
  -- selected by nothing that acts on it, so it opens nothing. SUPERSET: the round being opened (`stage_round_opens`), the no-show window,
  -- the paid online package and the entitlement freeze are not asked. An online-chess division with a pairing left unfinished keeps it open.
  online_boards := exists (select 1 from ${flyway:defaultSchema}.divisions d
                           where d.sport_key = 'boardgame'
                             and coalesce(d.config->>'onlinePlay', 'off') = 'lichess'
                             and exists (select 1 from ${flyway:defaultSchema}.fixtures f
                                          where f.division_id = d.id and f.status in ('scheduled', 'in_play')
                                            and f.home_entrant_id is not null and f.away_entrant_id is not null));

  -- The pre-mint pass's own candidate rule (usecases/external-play/premint.ts premintBoardWhere, conjunct for conjunct, in its own
  -- aliases, and premintCandidates' side rule): a board of an online division that the pass would still make a room for. A placeholder of a
  -- STARTED division is a candidate (the pass makes an unadopted room for it) until both its sides have a room; one of a division still in
  -- setup, an unseated Swiss bye shell, a round already opened, a camera policy of off and a division with no live paid or frozen package
  -- are not. SUPERSET: the club's offer, the billing freeze, the open check-in window and the call cap are not asked (nothing here can see them).
  premint_boards := exists (select 1
                              from ${flyway:defaultSchema}.divisions d
                              join ${flyway:defaultSchema}.competitions c on c.id = d.competition_id
                             where d.sport_key = 'boardgame'
                               and coalesce(d.config->>'onlinePlay', 'off') = 'lichess'
                               and exists (select 1
                                             from ${flyway:defaultSchema}.fixtures f
                                             join ${flyway:defaultSchema}.stages s on s.id = f.stage_id
                                            where f.division_id = d.id
                                              and (d.status not in ('setup', 'scheduled') or (f.home_entrant_id is not null and f.away_entrant_id is not null))
                                              and d.status <> 'completed'
                                              and coalesce(s.camera_policy, d.camera_policy, c.camera_policy) <> 'off'
                                              and f.status in ('scheduled', 'in_play')
                                              and not (coalesce(f.ext_key ~ '^sw-r\d+-bye$', false) and f.home_entrant_id is null and f.away_entrant_id is null)
                                              and not exists (select 1 from ${flyway:defaultSchema}.stage_round_opens po where po.stage_id = f.stage_id and po.round_no = f.round_no)
                                              and exists (select 1 from ${flyway:defaultSchema}.division_online_packages op
                                                           where op.division_id = d.id and op.refunded_at is null and (op.paid_at is not null or op.frozen_at is not null))
                                              and (not exists (select 1 from ${flyway:defaultSchema}.fixture_video_meetings m where m.fixture_id = f.id and m.side = 'home')
                                                   or not exists (select 1 from ${flyway:defaultSchema}.fixture_video_meetings m where m.fixture_id = f.id and m.side = 'away'))));

  -- The no-show close's own candidate rule (usecases/external-play/sweep/no-show.ts noShowCandidates, then noShow's window look and the guard,
  -- guard.ts loadOnlinePlayFixture): a paired playable board of a STARTED online-play boardgame division, in an OPENED round, with no game on
  -- file (no bridge row, or a pending one with no challenge), whose no-show is not in the ledger yet and whose OWN check-in deadline has passed.
  --
  -- THE DEADLINE is external-play/window.ts, windowFor(boardAnchor(...)): the round's stamp to the millisecond (a JS Date holds no more),
  -- plus one CHECKIN_BATCH_GAP_MS (60000) per CHECKIN_BATCH_SIZE (20) boards ranked ahead of it when the round STORED `staggered` (the rank is
  -- round-open.ts boardRankSql: every fixture row of the (stage, round) counts, by (seq_in_round, id)), plus DEADLINE_AFTER_MS (600000), plus
  -- the board's own check-in extension. A retune of any of them needs a new definition of this function: the test beside it fails first.
  --
  -- NOT AT ONCE: from NO_SHOW_CLOSE_AFTER_MS (15000) after the deadline, as both closers do, so a check-in pressed in its last second is saved first.
  -- NOT FOR EVER. The key looks at a board for NO_SHOW_CLOSE_WITHIN_MS (1800000) after its deadline and the close pass takes the same bound, so
  -- a board nobody can close (an org with no owner, a refused forfeit) opens it for half an hour and is the 5-minute sweep's from then on.
  -- The two looks at `opened_at` alone are there for the cost: no deadline is earlier than the stamp plus DEADLINE_AFTER_MS, and none that
  -- still counts is later than ROUND_WINDOW_SCAN_LOOKBACK_MS plus the bound (18540000), so an old round's boards are never ranked.
  -- The boards are a scalar sub-select, not a join, for the same reason: it is asked once per RECENT round. As a join the planner, which has no
  -- idea how few rounds are recent, read the whole table of opens again for every online division, every 30 seconds.
  -- SUPERSET: a live mint claim, a clock Lichess has no word for, and a board the check-in line still holds (at most
  -- LINE_DEADLINE_GRACE_MS, 5 minutes) are not asked; the pass judges them.
  close_boards := exists (select 1
                            from ${flyway:defaultSchema}.stage_round_opens o
                           where o.opened_at <= now() - interval '600000 milliseconds'
                             and o.opened_at >= now() - interval '18540000 milliseconds'
                             and (select true
                                    from ${flyway:defaultSchema}.fixtures f
                                    join ${flyway:defaultSchema}.divisions d on d.id = f.division_id
                                    left join ${flyway:defaultSchema}.fixture_external_play ep on ep.fixture_id = f.id
                                   where f.stage_id = o.stage_id and f.round_no = o.round_no
                                     and d.sport_key = 'boardgame'
                                     and coalesce(d.config->>'onlinePlay', 'off') = 'lichess'
                                     and d.status not in ('setup', 'scheduled')
                                     and f.status in ('scheduled', 'in_play')
                                     and f.home_entrant_id is not null and f.away_entrant_id is not null
                                     and (ep.fixture_id is null or (ep.status = 'pending' and ep.challenge_id is null))
                                     and not exists (select 1 from ${flyway:defaultSchema}.score_events se
                                                      where se.fixture_id = f.id and se.idempotency_key = 'extplay-noshow:' || f.id::text)
                                     and now() - (date_trunc('milliseconds', o.opened_at)
                                                  + (600000 + coalesce(ep.checkin_extra_ms, 0)
                                                     + case when o.staggered
                                                            then 60000 * ((select count(*)::int from ${flyway:defaultSchema}.fixtures rk
                                                                            where rk.stage_id = f.stage_id and rk.round_no = f.round_no
                                                                              and (rk.seq_in_round, rk.id) < (f.seq_in_round, f.id)) / 20)
                                                            else 0 end) * interval '1 millisecond')
                                         between interval '15000 milliseconds' and interval '1800000 milliseconds'
                                   limit 1));

  -- the other half of `external-play-close`: a table the close pass still OWES (sweep/stage-settle.ts settleStages, the same boards). It stores each
  -- stage's table once, after its last board, so a pass that died in between has no board left to be called for: this calls it.
  -- For the same half an hour from the no-show, for the same reason, and with the same look at `opened_at`; then it is the sweep's. A no-show from before
  -- this column existed stored its own table and has no mark: it is asked for no longer than that either, and one pass marks it.
  -- One taken back (a void) is not owed: the void stored the table.
  close_tables := exists (select 1
                            from ${flyway:defaultSchema}.stage_round_opens o
                            join ${flyway:defaultSchema}.stages s on s.id = o.stage_id
                           where o.opened_at >= now() - interval '18540000 milliseconds'
                             and s.kind in ('league', 'group', 'swiss')
                             and (select true
                                    from ${flyway:defaultSchema}.fixtures f
                                    join ${flyway:defaultSchema}.fixture_external_play ep on ep.fixture_id = f.id
                                    join ${flyway:defaultSchema}.score_events se on se.fixture_id = f.id and se.idempotency_key = 'extplay-noshow:' || f.id::text
                                   where f.stage_id = o.stage_id and f.round_no = o.round_no
                                     and ep.table_settled_at is null
                                     and not exists (select 1 from ${flyway:defaultSchema}.score_events v where v.fixture_id = se.fixture_id and v.voids_event_id = se.id)
                                     and se.recorded_at >= now() - interval '1800000 milliseconds'
                                   limit 1));

  return jsonb_build_object(

    -- stream-tick: the route's four passes. TRUE when ANY has work.
    'stream-tick',
      -- pass 2, tickOpenSessions (relay/domain/session.ts ACTIVE_STATES): every session in an active state. Exact.
      exists (select 1 from ${flyway:defaultSchema}.fixture_stream_sessions s
               where s.state in ('requested', 'provisioning', 'warming', 'live', 'ending'))
      -- pass 1, endDueBroadcasts (youtube/end-step.ts OPEN_STATES, candidatesOf): an open broadcast not backed off. SUPERSET: the
      -- end rule (never due while a session is active, due 5 minutes after the last one ends) and the connection's
      -- `status <> 'revoked'` join are not asked. A broadcast on a revoked connection is purged by the daily pass, so the
      -- over-open is bounded to a day.
      or exists (select 1 from ${flyway:defaultSchema}.youtube_broadcasts b
                  where b.state in ('created', 'bound', 'reserved', 'live', 'ending')
                    and (b.next_attempt_at is null or b.next_attempt_at <= now()))
      -- passes 3 and 4, seaznLockQuery and replayDiscoveryQuery (usecases/seazn-recordings.ts, seazn-replays.ts): the OUTPUT input
      -- (video/output-input.ts ROLE_OF: composed -> programme, passthrough -> camera) of a Seazn session in a recording state
      -- (RECORDING_STATES: live, ending, then the terminal states), with an ingest id, not yet both locked and discovered.
      -- SUPERSET: discovery's time cuts (the finalisation grace, a fixture decided 15 minutes ago, the 6 h fallback) are not asked,
      -- and with SEAZN_HOSTED_REPLAY off on the app an input is never marked discovered, so it keeps this open for good.
      or exists (select 1
                   from ${flyway:defaultSchema}.fixture_stream_inputs i
                   join ${flyway:defaultSchema}.fixture_stream_sessions s on s.id = i.session_id
                  where s.destination_kind = 'seazn'
                    and s.state in ('live', 'ending', 'completed', 'failed')
                    and ((s.mode = 'composed' and i.role = 'programme') or (s.mode = 'passthrough' and i.role = 'camera'))
                    and i.ingest_input_id is not null
                    and (i.recordings_locked_at is null or i.replays_discovered_at is null))
      -- pass 4's mover, replayClaimQuery (usecases/seazn-replays.ts): a replay row due now and still to be acted on. The
      -- predicate is the claim's, word for word.
      or exists (select 1 from ${flyway:defaultSchema}.fixture_video_replays r
                  where r.next_attempt_at <= now()
                    and (r.state not in ('playable', 'deleted')
                         or (r.state = 'playable' and r.cf_deleted_at is null)
                         or (r.state = 'deleted' and r.bunny_cleaned_at is null))),

    -- external-play: the sweep's jobs.
    'external-play',
      -- close_unplayable, reconcile, mint_retry and no_show on a pending bridge row (every status but `finished`), and
      -- close_strays (sweep/close-strays.ts: a finished row whose create was sent, no game, strays not yet closed). SUPERSET of both.
      exists (select 1 from ${flyway:defaultSchema}.fixture_external_play ep
               where ep.status <> 'finished'
                  or (ep.status = 'finished' and ep.challenge_id is null and ep.create_sent_at is not null and ep.strays_closed_at is null))
      -- teardown (a room not yet ended) and the camera evidence (sweep/camera-evidence.ts: an ended room not yet settled).
      -- SUPERSET: the evidence's 2-minute readable delay is not asked.
      or exists (select 1 from ${flyway:defaultSchema}.fixture_video_meetings m
                  where m.ended_at is null or m.camera_evidence_at is null)
      -- arbiter_revoke and arbiter_revocation (sweep/arbiter-revoke.ts): an arbiter's watch not yet removed. SUPERSET: whether its
      -- TTL has lapsed is not asked.
      or exists (select 1 from ${flyway:defaultSchema}.fixture_video_participants vp
                  where vp.preset = 'arbiter' and vp.removed_at is null)
      -- the parked-rooms job (sweep/teardown.ts parkedRoomCandidates): any row. Exact.
      or exists (select 1 from ${flyway:defaultSchema}.video_rooms_to_end)
      or online_boards,

    -- external-play-close: the no-show close alone (sweep/close-pass.ts), every pass of the Worker: a board to close, or a table owed. Its boards are a part of what holds
    -- external-play open above (a paired playable board of an online division), so the 5-minute sweep stays behind it as the safety net.
    'external-play-close', close_boards or close_tables,

    -- external-play-premint: the pre-mint pass's OWN candidate rule (premint.ts premintBoardWhere, conjunct for conjunct, and
    -- premintCandidates' side rule), NOT the external-play online-boards arm above: the online-board division half, a started-or-paired
    -- fixture of a division not completed, a camera that is not off, a playable status, not an unseated Swiss bye shell, a round never
    -- opened, a live paid-or-frozen package, and a side with no room on file. It does not ask both entrants (the pass makes an
    -- unadopted room for a placeholder of a started division). A bridge row, a room or an arbiter alone does not open it.
    'external-play-premint', premint_boards,

    -- email-outbox (email-outbox/worker.ts): the retry worker's claim (dueNow), the expiry of a past-due row (expirePastDue) and the
    -- exhausted-lease end (endExhausted): a `queued` row due or past its expiry, a `sending` row whose lease lapsed. SUPERSET: the
    -- first-attempt window and the attempts bound are not asked.
    'email-outbox',
      exists (select 1 from ${flyway:defaultSchema}.email_outbox o
               where (o.status = 'queued' and o.next_attempt_at <= now())
                  or (o.status = 'queued' and o.expires_at <= now())
                  or (o.status = 'sending' and o.lease_until < now()))
  );
end $$;

revoke all on function ${flyway:defaultSchema}.cron_gate() from public;

do $$
declare
  other_grantee text;
begin
  -- every explicit grantee but the owner and service_role (default privileges are how one gets here): the function's own ACL
  -- is the list, so no role is named and a role added tomorrow is covered too.
  for other_grantee in
    select pg_catalog.pg_get_userbyid(a.grantee)
      from pg_catalog.pg_proc p
     cross join lateral pg_catalog.aclexplode(p.proacl) a
     where p.oid = '${flyway:defaultSchema}.cron_gate()'::pg_catalog.regprocedure
       and a.grantee <> 0
       and a.grantee <> p.proowner
       and a.grantee is distinct from (select r.oid from pg_catalog.pg_roles r where r.rolname = 'service_role')
  loop
    execute pg_catalog.format('revoke all on function ${flyway:defaultSchema}.cron_gate() from %I', other_grantee);
  end loop;
  if exists (select from pg_catalog.pg_roles where rolname = 'service_role') then
    grant usage on schema ${flyway:defaultSchema} to service_role;
    grant execute on function ${flyway:defaultSchema}.cron_gate() to service_role;
  end if;
end $$;

comment on function ${flyway:defaultSchema}.cron_gate() is
  'The cron Worker work gate (apps/cron-worker): one boolean per gated job, true when the job may have work. SECURITY DEFINER, read-only, execute for service_role only.';
