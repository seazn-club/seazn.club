-- =============================================================================
-- Plan limits PR 2 (batch G, task G1), release B: the percent fee COLUMNS. V590 (release A) removed the rows and the function that the app
-- before the plan-limits deploy kept alive; this file removes the last of what V577 added beside the basis-point columns
-- (design docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md, batch G).
--
-- Merges only after release A (V590 and the code that stops writing the percent) is LIVE on prod. prod.yml migrates BEFORE it deploys, so for
-- the minutes between the two, and for good on a rollback or a failed deploy, the app that is still serving is the previous release's, and
-- the one before A names `fee_percent` in its SQL text on every registration read (`regGroupCols`), in the checkout stamp and in the
-- competition lock. Dropping the columns in A's own file would have made each of those throw `column ... does not exist`. A tag is cut from
-- main, so a merge of this file before A's tag is deployed puts both in one release and brings that failure back: do not merge it early.
--
-- §1  The two triggers V577 put on the percent columns, and the function they call
-- §2  The percent fee columns: `competitions.fee_percent` and `registration_groups.fee_percent`
-- §3  The two column comments V577 wrote, which say the percent is "kept until the contract migration"
-- =============================================================================

-- `lock_timeout` keeps the ACCESS EXCLUSIVE a column drop takes on two hot tables from queueing every registration and competition read
-- behind a long transaction (V413's reasoning); a drop of a nullable column rewrites no rows.
set local lock_timeout = '5s';

-- §1  The triggers and their function.
--
-- V577 §3 added `fee_bps` beside `fee_percent` and a trigger on each table that carried a percent-only write by the old app into basis points.
-- The app has read and written basis points alone since release A; nothing reads the percent. The triggers and their function go first (a
-- trigger whose column list names `fee_percent` would otherwise block the column's drop), then the columns. Plain drops, no `if exists`: the
-- objects were verified present, and a missing one means the schema is not what this file was written against.
drop trigger trg_competitions_fee_bps_from_percent on competitions;
drop trigger trg_registration_groups_fee_bps_from_percent on registration_groups;
drop function fee_bps_from_legacy_percent();

-- §2  The columns.
alter table competitions drop column fee_percent;
alter table registration_groups drop column fee_percent;

-- §3  The column comments V577 wrote say the percent is "kept until the contract migration": that is this file, so they are restated.
comment on column competitions.fee_bps is
  'The card fee rate this competition locked at its first paid entry, in basis points (250 = 2.5%). NULL = not locked.';
comment on column registration_groups.fee_bps is
  'The card fee rate this cart''s checkout was minted at, in basis points (250 = 2.5%).';
