// An Event Pass under a PAID plan (v17 gap #327/#337).
//
// Until V344 the resolver stopped consulting the pass the moment the resolved
// plan was paid, on the premise that Pro was a strict superset of any pass. The
// L rung (#294) ended that: `entrants.per_division.max` is 256 on Pro and
// UNLIMITED on L. So an organiser who bought L for a competition and then
// subscribed to Pro silently lost unlimited entrants on the competition they
// had already paid to unlock — a PAID action that took something away.
//
// What ships instead is the BETTER of the two, per axis. This suite pins all
// four directions of that, because getting any one of them backwards is a
// money-facing bug:
//
//   * pass better  → pass wins   (divisions: the M pass vs Pro, both read from the table)
//   * plan better  → plan wins   (streaming credits: Pro vs the M pass, both read from the table)
//   * lower better → smaller wins (registration.fee_bps: Enterprise below the pass, the pass below Pro)
//   * pass says false → plan's true survives (the pass never revokes)
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { planFiniteInt } from "./_plan-catalogue";
import { getLimit, hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

async function seedOrg(): Promise<string> {
  const s = uniq();
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`passplan-${s}@test.local`}, 'Pass Plan Owner', true) returning id`;
  const [{ id: subId }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status)
    values (${ownerId}, 'community', 'active') returning id`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${"Pass Plan " + s}, ${"pass-plan-" + s}, ${ownerId}, ${subId}) returning id`;
  return orgId;
}

async function seedCompetition(orgId: string): Promise<string> {
  const s = uniq();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug)
    values (${orgId}, ${"Passed " + s}, ${"passed-" + s}) returning id`;
  return id;
}

async function setPlan(orgId: string, planKey: string): Promise<void> {
  await sql`
    update subscriptions set plan_key = ${planKey}, status = 'active'
     where id = (select subscription_id from organizations where id = ${orgId})`;
  await invalidateOrgEntitlements(orgId);
}

async function grantPass(orgId: string, compId: string, rung: string): Promise<void> {
  await sql`
    insert into competition_passes (competition_id, org_id, pass_key)
    values (${compId}, ${orgId}, ${rung})`;
  await invalidateOrgEntitlements(orgId);
}

/** The SQL resolver's answer, which must never disagree with the TS one. */
async function sqlHasFeature(orgId: string, key: string, compId?: string): Promise<boolean> {
  const [row] = await sql<{ v: boolean }[]>`
    select org_has_feature(${orgId}, ${key}, ${compId ?? null}) as v`;
  return row!.v;
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("an Event Pass under a paid plan (#327/#337)", () => {
  let orgId = "";
  let compId = "";
  beforeEach(async () => {
    orgId = await seedOrg();
    compId = await seedCompetition(orgId);
  });

  it("keeps the pass's HIGHER ceiling when the org upgrades to Pro", async () => {
    // #337 itself: a cap the pass lifts above the plan's must survive the upgrade, or a PAID action takes something away.
    // The pair is chosen from the table, never typed: `divisions.per_competition.max` is higher on the M pass than on Pro
    // (entrants no longer separate them: both are the format's own maximum, NULL). The rule for a cap: the larger wins.
    const key = "divisions.per_competition.max";
    const passRow = await planFiniteInt(sql, "event_pass", key);
    const planRow = await planFiniteInt(sql, "pro", key);
    expect(passRow, "premise: the pass is the higher side").toBeGreaterThan(planRow);
    await grantPass(orgId, compId, "event_pass");
    await setPlan(orgId, "pro");
    expect(await getLimit(orgId, key, compId)).toBe(Math.max(passRow, planRow));
  });

  it("keeps the PLAN's higher ceiling rather than the pass's lower one", async () => {
    // The other direction, and the one a naive "pass wins" overlay gets wrong. The pair is again read from the table:
    // `streaming.credits.monthly` is higher on Pro than on the M pass.
    const key = "streaming.credits.monthly";
    const passRow = await planFiniteInt(sql, "event_pass", key);
    const planRow = await planFiniteInt(sql, "pro", key);
    expect(planRow, "premise: the plan is the higher side").toBeGreaterThan(passRow);
    await setPlan(orgId, "pro");
    await grantPass(orgId, compId, "event_pass");
    expect(await getLimit(orgId, key, compId)).toBe(Math.max(passRow, planRow));
  });

  it("charges the LOWER of the plan's and the pass's entry-fee rate, in basis points, whichever side that is", async () => {
    // The money case, read from the table in the key a charge reads (V577, `registration.fee_bps`). A plain max-of-both would
    // bill the organiser the HIGHER rate on every entry to their passed competition: a pass, or a plan, that they PAID for
    // making them worse off. Both directions are witnessed, so neither can be a boring pass:
    //   * Enterprise charges less than the pass: the plan's lower rate must survive the pass;
    //   * Pro charges MORE than the pass (3% against 2.5%): the pass lowers it.
    const key = "registration.fee_bps";
    const pass = await planFiniteInt(sql, "event_pass_l", key);
    const pro = await planFiniteInt(sql, "pro", key);
    const enterprise = await planFiniteInt(sql, "enterprise", key);
    expect(enterprise, "premise: Enterprise undercuts the pass, so the plan-lower arm is witnessed").toBeLessThan(pass);
    expect(pass, "premise: the pass undercuts Pro, so the pass-lower arm is witnessed").toBeLessThan(pro);

    await setPlan(orgId, "enterprise");
    expect(await getLimit(orgId, key, compId), "no pass yet: the plan's own rate").toBe(enterprise);
    await grantPass(orgId, compId, "event_pass_l");
    expect(await getLimit(orgId, key, compId), "the pass must not raise the plan's rate").toBe(enterprise);

    await setPlan(orgId, "pro");
    expect(await getLimit(orgId, key, compId), "the pass lowers Pro's rate on its own competition").toBe(pass);
    // …and only on that competition: the org-level read is Pro's own.
    expect(await getLimit(orgId, key)).toBe(pro);
  });

  it("does not let the pass switch off a feature the plan grants", async () => {
    // `dashboard.branding` is true on ENTERPRISE and false on both rungs.
    // Before #327 the pass arm never ran under a paid plan so this could not
    // arise; now it does, and a coalesce that took the pass's `false` first
    // would strip a paid feature from exactly the competition the org paid
    // extra for.
    //
    // The plan under test is `enterprise` because V396 (W2 T15) moved badge
    // removal off Pro, and this key is now the ONLY plan-true / both-rungs-
    // false shape left in the whole matrix — a query for another candidate
    // returns nothing. So this case has to follow the key rather than stay on
    // Pro; the invariant it guards is unchanged, and it is asserted at the one
    // place the matrix still expresses it.
    await setPlan(orgId, "enterprise");
    await grantPass(orgId, compId, "event_pass_l");
    expect(await hasFeature(orgId, "dashboard.branding", compId)).toBe(true);
    expect(await sqlHasFeature(orgId, "dashboard.branding", compId)).toBe(true);
  });

  it("still lifts a community org's blocked feature, in both resolvers", async () => {
    // The pre-existing behaviour this change must not disturb, asserted in SQL
    // as well: V344 rewrote the pass arm of org_has_feature, and
    // entitlements-sql-parity is the tie between the two resolvers.
    await grantPass(orgId, compId, "event_pass");
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime", compId)).toBe(true);
    // Scoped to the competition that holds it, exactly as before.
    const other = await seedCompetition(orgId);
    expect(await hasFeature(orgId, "realtime", other)).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime", other)).toBe(false);
  });

  it("grants a pass-only feature to a PAID org too, in both resolvers", async () => {
    // The bool half of #327: a key the pass says true and the plan does not.
    // Both resolvers have to agree, or the public views and the app disagree
    // about the same competition.
    await setPlan(orgId, "pro");
    await grantPass(orgId, compId, "event_pass_l");
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from plan_entitlements
       where plan_key = 'event_pass_l' and feature_key = 'realtime' and bool_value`;
    // Canary: if the matrix ever stops granting this on the rung, the assertion
    // below would pass for the wrong reason.
    expect(row!.n).toBe(1);
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime", compId)).toBe(true);
  });
});
