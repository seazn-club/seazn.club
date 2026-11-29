-- V563 — the Seazn passes index the session's OUTPUT input, not only a programme input (Stage A, Task 6)
--
-- Stage A (owner decision 22): a Seazn-hosted match starts passthrough and its CAMERA input becomes the output, played and
-- recorded the way a composed session's programme input is. The two every-minute Seazn passes (usecases/seazn-recordings.ts
-- `lockSeaznRecordings`, usecases/seazn-replays.ts `replayDiscoveryQuery`) now select the session's output input
-- (server/video/output-input.ts: programme for composed, camera for passthrough), so V542's two partial indexes, whose predicate
-- named `role = 'programme'`, could no longer serve a passthrough session's camera row. Each is recreated with its other
-- conditions EXACTLY as V542 wrote them and without the role conjunct; the role is the passes' own condition, on the session's
-- mode, and the session side is still read by its primary key.
--
-- The cost (controller ruling, 2026-11-29): every session's camera input now sits in both indexes too, a YouTube or pasted one
-- included, until the retention sweep retires it (usecases/relay-sweep.ts nulls ingest_input_id) — as a composed non-Seazn
-- programme input already did under V542. Only the passes mark an input, and they mark Seazn output inputs alone.
--
-- NOT CONCURRENTLY (V491, V413: it hangs inside Flyway's schema-history transaction and leaves an INVALID index). The drop and
-- the build hold a write lock on fixture_stream_inputs for as long as the build's scan takes: a few rows per session.
drop index if exists fixture_stream_inputs_seazn_unlocked_idx;
create index fixture_stream_inputs_seazn_unlocked_idx on fixture_stream_inputs (session_id)
  where recordings_locked_at is null and ingest_input_id is not null;

drop index if exists fixture_stream_inputs_seazn_undiscovered_idx;
create index fixture_stream_inputs_seazn_undiscovered_idx on fixture_stream_inputs (session_id)
  where replays_discovered_at is null and ingest_input_id is not null;
