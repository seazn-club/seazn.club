-- =============================================================================
-- V570 — cron_gate(): the cron Worker's work gate, in one read-only function.
-- =============================================================================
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

  -- Boards with a playable fixture (usecases/external-play/preflight.ts isPlayableFixtureStatus) in an online-play boardgame
  -- division (guard.ts onlinePlayDivisionWhere), from ONE scan that feeds two keys:
  --   online_boards  = any such division. The sweep's no-show (sweep/no-show.ts noShowCandidates) and mint retry (sweep/mint-retry.ts
  --                    retryCandidates) on a board with NO bridge row yet ask NO division status at all, so neither does this: a
  --                    completed division with a playable fixture is still theirs.
  --   premint_boards = one that is not completed: the pre-mint pass's own rule (premint.ts premintBoardWhere `d.status <> 'completed'`:
  --                    nothing of a completed division will be opened, so no room is made for it).
  -- SUPERSET of both: the round being opened (`stage_round_opens`), the no-show window, the paid online package and the entitlement
  -- freeze are not asked. An online-chess division left unfinished keeps both open.
  select count(*) > 0, coalesce(bool_or(d.status <> 'completed'), false)
    into online_boards, premint_boards
    from ${flyway:defaultSchema}.divisions d
   where d.sport_key = 'boardgame'
     and coalesce(d.config->>'onlinePlay', 'off') = 'lichess'
     and exists (select 1 from ${flyway:defaultSchema}.fixtures f
                  where f.division_id = d.id and f.status in ('scheduled', 'in_play'));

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

    -- external-play-premint: the pre-mint pass's candidate rule is the online-boards half and nothing else, minus a completed
    -- division. A bridge row, a room or an arbiter alone does not open it.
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
