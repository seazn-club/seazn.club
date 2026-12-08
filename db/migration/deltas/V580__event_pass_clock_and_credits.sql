-- =============================================================================
-- V580 — the Event Pass: one rung, a clock that starts at the first qualifying event, and credits that expire with the pass
-- (design docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md, batch C).
--
-- PR 3's whole migration. V577 is merged and is never edited: this file carries the PR 3 sections the plan wrote under V577.
-- EXPAND-ONLY, like V577: it drops and renames nothing, so the app version that runs before the deploy keeps working against
-- it. The retired rung's `plans` row and its `plan_entitlements` rows stay (the old app reads them, and a larger pass that the
-- old app writes in the migrate -> deploy window still resolves from them); the contract migration that drops them is PR 6's.
-- The number is re-checked at build time; whichever branch merges second renumbers.
--
-- PROD TODAY (read 2026-12-07): no Event Pass of either size, no size pack, no pass credit redemption. Staging holds test data
-- only, so each section must run over it without an error and nothing more.
--
-- §1  One rung: a pass that names the larger rung names `event_pass` (task C1)
-- §2  The pass clock: when a pass starts and stops applying (task C2; added by that task)
-- §3  Pass credits: what a pass grants and when it expires (task C3; added by that task)
-- =============================================================================

-- §1  One rung.
--
-- The larger rung (`event_pass_l`) stops being sold, and the one Event Pass that is sold lifts a competition at least as far on
-- every key the larger rung lifted it (more divisions, no entrant cap, the rest equal or better; the C1 test sweeps the rows), so a
-- pass that was bought as the larger rung is repointed to the one rung instead of being left naming a rung nobody sells. Only
-- `competition_passes` is repointed: a refusal row in `pass_mint_refusals` records which rung a paid session CLAIMED and is
-- history that a human resolves, and every other table that names a pass key is read through this one.
do $$
declare
  n integer;
begin
  update competition_passes set pass_key = 'event_pass' where pass_key = 'event_pass_l';
  get diagnostics n = row_count;
  raise notice 'event pass migration §1: repointed % event_pass_l pass(es) to event_pass', n;
end
$$;
