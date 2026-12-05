-- =============================================================================
-- V571 — cron_gate(): a PLACEHOLDER fixture no longer holds the external-play gate open, and the pre-mint arm is the pre-mint pass's
-- own candidate rule. Redefines V570's function (`create or replace`); only the online-boards statement moves.
-- =============================================================================
-- THE DEFECT (seen live on stg). V570's online-boards probe counted an online-chess division as work when it held ANY fixture in a
-- playable status. A Swiss stage keeps TBD-vs-TBD placeholder fixtures for its future rounds (the UI says 'Awaiting draw'; no entrants, no
-- time) and the app can neither score nor finish one, so on a real event both the external-play and the external-play-premint gates stayed
-- open for the WHOLE tournament, and stg's old test divisions held them open for weeks: one Fly machine woken a minute, for nothing.
--
-- WHAT EACH KEY ASKS NOW (the per-select findings; the sweep is apps/web/src/server/usecases/external-play/sweep, the pass is
-- sweep/pass.ts SWEEP_JOBS):
--
--   external-play, the online-boards half: a division of the online-board rule (guard.ts onlinePlayDivisionWhere) holding a PLAYABLE fixture
--   (preflight.ts isPlayableFixtureStatus) with BOTH entrants set. A paired board stays a board whether or not it has a start time, whether
--   its round is open or not yet opened, whether it is scheduled or in play, and whatever the division's status. Of the sweep's jobs only two
--   read `fixtures` with no bridge row to start from; every other one starts from a bridge row, a room, a participant or a parked room, and
--   those arms are untouched:
--     no_show     sweep/no-show.ts noShowCandidates: fixtures joined to the round's OPEN, no bridge row needed, no entrant named, no start
--                 time. Its action loads the board through the guard (guard.ts loadOnlinePlayFixture: both entrants set) and returns on a board
--                 with no pairing, so an unpaired fixture is selected and never acted on.
--     mint_retry  sweep/mint-retry.ts retryCandidates: arm 1 (a throttled create) needs a bridge row's marker; arm 2 (a stranded board) names
--                 both entrants and the online-board rule itself.
--   No select contradicts "a paired board keeps the arm open"; both are NARROWER than the arm (they need an opened round), which is the
--   safe direction: a paired board of a round not yet opened, or of a completed division, keeps the arm true as it did under V570.
--   KNOWN RESIDUAL, not changed here: the arm that reads the rooms (a room not yet ended, `fixture_video_meetings`) also opens
--   external-play, and the pre-mint pass makes an unadopted room for a placeholder of a started division; while such a room is unended
--   it holds external-play open through THAT arm, not this one.
--
--   external-play-premint: premint.ts premintBoardWhere, conjunct for conjunct, plus premintCandidates' side rule (a board is wanted while
--   EITHER side has no room on file). This is NOT 'both entrants set': the pre-mint pass deliberately makes an "unadopted" room for a
--   placeholder of a started division (premint.ts header; `ensureMeeting(..., { unpaired: "allow" })`), so a placeholder of a started
--   division stays a candidate until each side has a room, and then it is not. What closes it: a division still in setup with no pairing, a
--   completed one, a camera policy that is off (the ladder: stage, then division, then competition), an unseated Swiss bye shell, a round
--   already opened, no live paid-or-frozen online package, and a board whose two sides both have a room. Left out (a SUPERSET, never
--   narrower), because the database cannot see them: EXTERNAL_PLAY_PREMINT, the club's PostHog offer, a billing freeze, the open check-in
--   window (EXTERNAL_PLAY_WINDOW_DEFER is an env flag, so closing on it would strand work wherever the flag is off) and the call cap.
--
-- Everything else in the function is V570's, character for character: the owner guard, every other arm, the grants and the ACL loop
-- (apps/web/src/server/__tests__/cron-gate-migration.test.ts holds the two files to each other, and each arm to the app statement it mirrors).
-- THE FILE NAME STILL SAYS `stream` (see V570's last paragraph below). V570 itself is untouched: it is merged and applied.
--
-- The rest of this header is V570's, kept because it is the function's own documentation.
-- -----------------------------------------------------------------------------
-- apps/cron-worker fires its FAST jobs (stream-tick, external-play, external-play-premint, email-outbox) every minute, and
-- every firing used to call the Seazn app, which on stg (`min_machines_running = 0`) wakes a Fly machine. The Worker now asks the
-- database first (owner 2026-12-02: a direct database read; 2026-12-03: through ONE SECURITY DEFINER function rather than by
-- exposing this schema's tables to PostgREST). `cron_gate()` answers one boolean per gated job:
--
--   {"stream-tick": bool, "external-play": bool, "external-play-premint": bool, "email-outbox": bool}
--
-- A key is TRUE when ANY of that job's candidate queries could return a row. Every arm is the route's own candidate predicate or a
-- SUPERSET of it (a key may say "maybe work", never "no work" when there is some): the route re-judges each candidate itself, so
-- a false open costs one idle call, while a false closed would strand work. Where an arm is looser than the route, it says what
-- it leaves out. The state lists are the app's own declarations (named at each arm); apps/web/src/server/__tests__/
-- cron-gate-migration.test.ts imports or reads them out of the app and holds this file to them, then runs every arm against a database.
--
-- WHO MAY CALL IT. PostgREST calls it as `service_role` (the Worker's key). Every table read here is FORCE ROW LEVEL SECURITY with
-- a grant to `app_user` only, so the function runs as its OWNER, the migration role, which bypasses RLS (a superuser locally and in
-- CI, BYPASSRLS on Supabase: the same fact V451 and email-outbox/role-check.ts already rely on). An owner that can do neither would
-- see every table as empty and answer all-false, which the Worker would read as "no work" for ever: so the function REFUSES, by
-- name, when its owner cannot bypass RLS, and a refusal reaches the Worker as a non-2xx, i.e. "unknown", i.e. the pre-gate cadence.
--
-- `set search_path = ''` and fully qualified names: a SECURITY DEFINER function must not resolve a name through a caller-chosen path.
-- STABLE and read-only: no write, no lock beyond the reads' own.
--
-- Execute is granted to `service_role` ONLY. `revoke ... from public` is unconditional. Then EVERY other explicit grantee of the
-- function (on Supabase, the API roles can hold EXECUTE through default privileges) is revoked by a loop over the function's own
-- ACL, so this file names no role but `service_role`: apps/web/src/server/__tests__/realtime-role-sweep.test.ts refuses any
-- migration that names the two token roles outside a realtime policy, a revoke included. `service_role` does not exist on a
-- plain Postgres (local and CI), so its statements are guarded by pg_roles and skipped there. It also needs USAGE on this schema
-- to resolve the call, and no more: it gets no table privilege from this file (the tables stay app_user's). PostgREST can only
-- call a function of a schema listed in the project's "Exposed schemas" (Settings > API), which is a one-time dashboard step per
-- project: see apps/cron-worker/README.md.
--
-- Idempotent on purpose (`create or replace`, repeatable grants): the test re-runs this file inside a rolled-back transaction
-- with the Supabase roles created, to check the grants this file makes where those roles exist.
--
-- THE FILE NAME SAYS `stream` ON PURPOSE. This function reads fixture_stream_sessions and fixture_stream_inputs, and
-- apps/web/src/server/relay/__tests__/rls-static.test.ts refuses any delta that mentions a stream table and is not in its fold,
-- which selects deltas by name (/stream|capture|youtube|seazn/). In the fold, this file is held to that suite's claims: it
-- creates no policy, no trigger and no grant to app_user. A rename that drops the word reds that test.
-- =============================================================================

create or replace function ${flyway:defaultSchema}.cron_gate() returns jsonb
  language plpgsql stable security definer
  set search_path = '' as $$
declare
  online_boards boolean;
  premint_boards boolean;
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
