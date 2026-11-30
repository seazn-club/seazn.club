-- =============================================================================
-- R55/R56 (per-sport overlay design §1, owner "apply rec" 2026-11-30) — a Correct
-- is ONE write, and the replacement names the event it replaces.
--
-- A Correct on the v3 scoring pad used to be two requests: the replacement, then
-- (after its ack) a `core.void` of the original. Between the two, every reader
-- saw both events. It is now one request (`replaces_event_id` on
-- POST /fixtures/{id}/events) that writes, in ONE transaction, the `core.void` of
-- the original at tip+1 and the replacement at tip+2 (append-event.ts).
--
-- This column is the link (R56): set on the REPLACEMENT row only, naming the
-- event it replaces — the same id the void row before it names in
-- `voids_event_id`. NULL on every other row, including the void. A reader that
-- needs "this event was corrected, not just re-recorded" (the overlay's
-- same-moment rule) reads it from the stored event.
--
-- NOT in the hash-chain canonical: V226's `score_events_hash_chain` names its
-- columns explicitly (id|fixture_id|seq|type|payload|voids_event_id|
-- recorded_by|recorded_at), so adding one here changes no existing row's
-- `row_hash`. Same treatment `idempotency_key` (V413) and `device_link_id` get.
--
-- `add column` with no default and no NOT NULL is a catalog-only change on
-- PG 11+; the foreign key validates against an all-NULL column. `lock_timeout`
-- keeps the migration from queueing every scorer's INSERT behind a long
-- transaction (V413's reasoning).
-- =============================================================================
set local lock_timeout = '5s';

alter table score_events
  add column if not exists replaces_event_id uuid references score_events(id);

-- The advisor convention for a foreign key (V275 `score_events_voids_idx`): partial, so it holds only the rows that carry
-- a link. Built over an all-NULL column, it is empty and instant.
create index if not exists score_events_replaces_idx
  on score_events (replaces_event_id) where replaces_event_id is not null;
