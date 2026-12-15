-- =============================================================================
-- Plan limits PR 2 (batch G, task G1): the CONTRACT, release A. It removes the rows and the function that V577 and V588 kept alive for the app
-- version that ran before the plan-limits deploy (design docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md, batch G).
--
-- Ships only after prod has run PR 1's app for longer than any Stripe Checkout session the old app minted can stay open (24 hours), so no
-- reader of the names below is left. The number is re-checked at build time; whichever branch merges second renumbers.
--
-- §1  The percent fee rows: plan cells and staff overrides on `registration.fee_percent`
-- §2  `pass_applies`: the pass's old end-with-the-competition rule (the pass clock reads `pass_ends_at` since V582)
-- §3  The retired plans: `event_pass_l` (the larger Event Pass) and `enterprise`, their entitlement rows, then their `plans` rows
--
-- NOT here, on purpose: the two `fee_percent` COLUMNS (competitions, registration_groups), V577's two triggers and their function. prod.yml
-- migrates BEFORE it deploys, so for the minutes between the two (and for good on a rollback or a failed deploy) the app that is still serving is
-- PR 1's, and it names `fee_percent` in its SQL text on every registration read and in its checkout stamp and lock. Those objects go in the next
-- release's V591, which merges only after this one is live on prod. Everything below is compatible with PR 1's app: it never reads the percent
-- plan row for a charge, nothing calls `pass_applies`, and the only reader of the retired plans is staff-only admin.
--
-- The guard is the foreign keys, on purpose: `subscriptions.plan_key` (V101), `plan_entitlements.plan_key` (V101) and
-- `competition_passes.pass_key` (V271) all reference `plans(key)`. A subscription on a retired plan, or a pass that names the retired rung,
-- makes §3's last statement fail, Flyway rolls the whole file back, and the schema stays at the version before; once the row is moved by hand
-- the same run applies. This file deletes no subscription and no pass. The census that justified it (prod, read-only, 2026-12-15): no
-- subscription on either plan, no pass at all, no percent override, no competition or cart carrying a percent lock.
-- =============================================================================

-- §1  The percent fee rows.
--
-- Every plan that carried a `registration.fee_percent` cell has a `registration.fee_bps` cell since V577 §3, and every staff override on the
-- percent key was copied to the bps key there. The app has refused to write the percent key since A2b. Rows only: the bps rows stay.
do $$
declare
  plan_rows integer;
  override_rows integer;
begin
  delete from plan_entitlements where feature_key = 'registration.fee_percent';
  get diagnostics plan_rows = row_count;
  delete from org_entitlement_overrides where feature_key = 'registration.fee_percent';
  get diagnostics override_rows = row_count;
  raise notice 'V590 §1: % plan_entitlements rows on registration.fee_percent removed', plan_rows;
  raise notice 'V590 §1: % org_entitlement_overrides on registration.fee_percent removed', override_rows;
end
$$;

-- §2  `pass_applies(text, date, date)`.
--
-- V343 made it the one definition of "this competition's Event Pass still applies"; V582 stopped `org_has_feature` calling it when the pass
-- got its own clock (`pass_ends_at`), and kept it for the app version that ran before that deploy. No function body references it now
-- (`select proname from pg_proc where prosrc like '%pass_applies%'` prints no row on prod), and the app never did.
drop function pass_applies(text, date, date);

-- §3  The retired plans.
--
-- `event_pass_l`: the larger Event Pass, off sale since PR 1 (V577 §4a repointed every pass on it to `event_pass`). `enterprise`: retired by
-- V588, which refused to run over a subscription on it. Their entitlement rows first (the child rows), then the plans themselves, where the
-- foreign keys above refuse if a subscription or a pass still names either.
do $$
declare
  entitlement_rows integer;
  plan_rows integer;
begin
  delete from plan_entitlements where plan_key in ('event_pass_l', 'enterprise');
  get diagnostics entitlement_rows = row_count;
  delete from plans where key in ('event_pass_l', 'enterprise');
  get diagnostics plan_rows = row_count;
  raise notice 'V590 §3: removed % retired plans (event_pass_l, enterprise) and their % entitlement rows', plan_rows, entitlement_rows;
end
$$;
