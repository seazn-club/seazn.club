-- V573 — Score timing is retired as a stored choice (per-sport overlay T7b; spec 2026-11-29 R27; owner-ruled greenfield
-- stance, RULES.md "Schema": drop, do not deprecate).
--
-- The "Score timing" row and the club-level timing setting are gone from the product: the overlay's delay is now
-- server-owned only, `overlayDelayMs` = `overlayDelayDefaultMs(court)` (server/relay/config.ts — 3.1 s for a composed
-- match stream, 0 s for a court stream; provisional until the C11 re-measure). So nothing stores an organiser's or a club's
-- override any more:
--   - `fixture_stream_settings.overlay_delay_ms` (V462) — the organiser's per-match timing;
--   - the table `org_stream_defaults` (V558) — the club's default timing. V572 already dropped its only other column
--     (`overlay_template`), so what is left is `overlay_delay_ms` and its bookkeeping (`revision`, `updated_by`,
--     `updated_at`): the whole table goes.
--
-- KEPT, deliberately: `fixture_stream_sessions.overlay_delay_ms` (V410) — the session's own copy of the delay, written once
-- at the session's create and read by the relay job (`overlayDelayMs` and the overlay URL's `delay=`). A session that is
-- running keeps the delay it copied; only the SOURCE of a new session's copy changed.
--
-- Counts read before this was written (orchestrator, read-only): `fixture_stream_settings.overlay_delay_ms` not null — 0 on stg,
-- 0 on prod; `org_stream_defaults` — 1 row on stg (test data), and the table does not exist on prod yet (V558 is unreleased
-- there). Nothing is migrated forward, because nothing reads either any more.
--
-- What is guaranteed, and by which file: THIS file is re-runnable and goes through on a database that never ran V558 (`drop ...
-- if exists` on both statements). The PAIR is safe because V572 says `alter table if exists org_stream_defaults` too: in version
-- order (prod runs V558, V572, then this) V572 finds the table, and a repair or re-run of V572 after this file finds none and
-- skips. Before V572 was made table-safe the pair was NOT safe in that second case (V572 errored on the missing table).
-- No index, constraint, policy, view,
-- function or trigger names the column (V462 declared it as a bare nullable integer with an inline check, which the drop
-- takes with it), and the table has no dependants (its only foreign key is outgoing, to `organizations`).
--
-- `lock_timeout` keeps the ACCESS EXCLUSIVE a drop takes from queueing every stream read behind a long transaction
-- (V413's reasoning); a drop of a nullable column rewrites no rows.
set local lock_timeout = '5s';

alter table fixture_stream_settings drop column if exists overlay_delay_ms;
drop table if exists org_stream_defaults;
