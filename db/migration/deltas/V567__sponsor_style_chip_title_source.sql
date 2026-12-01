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

-- The title round robin's cursor (`server/sponsors/assign.ts` `titleClaimCursor`) counts the org's `source = 'title'`
-- rows on every writing poll that opens a break, under the org's rotation lock. The table's only org index
-- (`sponsor_assignments_org_position_key`, V492) is partial on `position is not null`, which a title row never has, so the
-- count would scan the table. A partial index on the cursor's own predicate keeps it to the org's title rows (T4 review
-- m2: 50 ms → 1 ms at 188k rows, 62k of them title). NOT CONCURRENTLY (V491, V413: it hangs inside Flyway's
-- schema-history transaction and leaves an INVALID index); the build holds a write lock for one scan of a small table.
create index sponsor_assignments_org_title_idx on sponsor_assignments (org_id) where source = 'title';
