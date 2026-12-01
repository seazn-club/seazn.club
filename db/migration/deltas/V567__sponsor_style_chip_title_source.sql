-- =============================================================================
-- Per-sport overlay T4 (spec 2026-11-29 R10 / §6.5, plan m13) — sponsors by
-- TIER, every sport.
--
-- A sponsor's look now comes from its tier alone: title and gold → banner,
-- silver → lower third, partner → the new CHIP. Both style CHECKs (the
-- assignment the overlay read writes, and the airing the compositor's heartbeat
-- writes, which copies the assignment's style) admit the chip.
--
-- A MAJOR break with a ticked title card goes to that title card: source
-- 'title', no rotation position (title cards take turns in their own round
-- robin, whose cursor is the count of the org's `source = 'title'` assignment
-- rows — no new column). Both source CHECKs admit 'title'; an airing copies its
-- assignment's source. `sponsor_assignments_position_iff_rotation` is unchanged:
-- a title row, like an operator row, carries no position.
--
-- Drop-and-add of a CHECK on a small table: `add constraint … check` scans the
-- table once under ACCESS EXCLUSIVE; `lock_timeout` keeps the migration from
-- queueing every overlay read's INSERT behind a long transaction (V413's
-- reasoning). Every existing row already satisfies the wider sets.
-- =============================================================================
set local lock_timeout = '5s';

alter table sponsor_assignments drop constraint if exists sponsor_assignments_style_check;
alter table sponsor_assignments add constraint sponsor_assignments_style_check
  check (style in ('lower_third', 'banner', 'chip'));
alter table sponsor_assignments drop constraint if exists sponsor_assignments_source_check;
alter table sponsor_assignments add constraint sponsor_assignments_source_check
  check (source in ('rotation', 'operator', 'title'));

alter table sponsor_airings drop constraint if exists sponsor_airings_style_check;
alter table sponsor_airings add constraint sponsor_airings_style_check
  check (style in ('lower_third', 'banner', 'chip'));
alter table sponsor_airings drop constraint if exists sponsor_airings_source_check;
alter table sponsor_airings add constraint sponsor_airings_source_check
  check (source in ('rotation', 'scene', 'operator', 'title'));
