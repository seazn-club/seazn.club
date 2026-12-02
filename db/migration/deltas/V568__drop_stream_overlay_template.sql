-- V568 — the overlay's template choice is retired (per-sport overlay T7; spec 2026-11-29 R26 / §6.8; owner-ruled
-- greenfield stance, RULES.md "Schema": drop, do not deprecate).
--
-- Every sport now draws its own design, so there is nothing for an organiser or a club to choose between. The three
-- columns that stored the choice go:
--   - `fixture_stream_settings.overlay_template` (V462) — the organiser's per-match style;
--   - `org_stream_defaults.overlay_template` (V558) — the club's default style;
--   - `fixture_stream_sessions.theme_id` (V410) — the style a composed session copied at its create.
--
-- Nothing else depends on them: no index, constraint, policy, view, function or trigger names any of the three (V410, V462
-- and V558 declared them as bare nullable text with no check, because templates lived in code). The columns hold the
-- values the owner's own test streams wrote; nothing is migrated forward, because nothing reads them any more.
--
-- relay-job.v1's `themeId` and the session read's `overlay.themeId` stay in their contracts, always null (the compositor
-- never starts since Stage A, R53; the seazn-hosted session owns that contract).
--
-- NOT here (T7b, its own migration): `fixture_stream_settings.overlay_delay_ms`, the `org_stream_defaults` table, and
-- `fixture_stream_sessions.overlay_delay_ms`, which stays — the session's copy of the delay, read by the relay job.
--
-- Table-safe as well as column-safe: the `org_stream_defaults` statement says `alter table if exists`, so this file also goes
-- through on a database where V558's table is already gone (a re-run or repair after V569) or was never created.
--
-- `lock_timeout` keeps the ACCESS EXCLUSIVE a drop takes from queueing every stream read behind a long transaction
-- (V413's reasoning); a drop of a nullable column rewrites no rows.
set local lock_timeout = '5s';

alter table fixture_stream_settings drop column if exists overlay_template;
alter table if exists org_stream_defaults drop column if exists overlay_template;
alter table fixture_stream_sessions drop column if exists theme_id;
