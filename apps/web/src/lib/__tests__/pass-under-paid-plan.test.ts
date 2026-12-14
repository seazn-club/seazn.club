// An Event Pass under a PAID plan (v17 gap #327/#337).
//
// Until V344 the resolver stopped consulting the pass the moment the resolved
// plan was paid, on the premise that Pro was a strict superset of any pass. The
// L rung (#294) ended that: `entrants.per_division.max` is 256 on Pro and
// UNLIMITED on L. So an organiser who bought L for a competition and then
// subscribed to Pro silently lost unlimited entrants on the competition they
// had already paid to unlock — a PAID action that took something away.
//
// What ships instead is the BETTER of the two, per axis. This suite pins the
// three directions of that it can witness, because getting any one of them backwards is a
// money-facing bug:
//
//   * pass better  → pass wins   (divisions: the M pass vs Pro, both read from the table)
//   * plan better  → plan wins   (streaming credits: Pro vs the M pass, both read from the table)
//   * lower better → smaller wins (registration.fee_bps: the pass below Pro and below Community; the other direction, a plan
//     below the pass, is `pass-vs-plan.test.ts`'s pure `betterInt` sweep, because no plan the product holds charges less than the pass)
//
// A fourth direction, "the pass says false and the plan's true survives", has no key to stand on in the catalogue now: no feature is true on
// Community or Pro and false on a pass rung. A case for it would need a made-up `plan_entitlements` row in a table every parallel worker reads.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { planFiniteInt } from "./_plan-catalogue";
import { getLimit, hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PASS_KEYS, RETIRED_PASS_KEYS } from "@/lib/currency";
import { PLAN_KEYS } from "@/lib/types";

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

  // The witness of the fourth direction, which has no case of its own (header): the resolver lets a pass's `false` leave the plan's `true`
  // standing (`entitlements.ts`, the pass overlay). That is only unobservable while the catalogue holds no key that is true on a plan and
  // false on a pass rung. The plans are EVERY plan an organisation can hold (`PLAN_KEYS`): Community plus a pass is the common purchase,
  // so a key true on Community and false on a pass rung would make the overlay observable just as one on Pro would. The day a migration
  // creates one, this reds, and the case "the pass says false, the plan's true survives" is owed here.
  it("premise: no feature is true on any plan and false on a pass rung, so a pass's `false` has nothing to revoke", async () => {
    const passRungs = [...PASS_KEYS, ...RETIRED_PASS_KEYS];
    expect(PLAN_KEYS.length, "anti-vacuity: the plans an organisation can hold").toBeGreaterThan(1);
    const rows = await sql<{ plan_key: string; feature_key: string; pass_key: string; plan_true: boolean; pass_value: boolean | null }[]>`
      select base.plan_key, base.feature_key, pass.plan_key as pass_key, (base.bool_value is true) as plan_true, pass.bool_value as pass_value
        from plan_entitlements base
        join plan_entitlements pass on pass.feature_key = base.feature_key and pass.plan_key in ${sql(passRungs)}
       where base.plan_key in ${sql([...PLAN_KEYS])} and base.bool_value is not null and pass.bool_value is not null`;
    // Anti-vacuity, per plan: the join found boolean keys stated on both sides for EACH plan, and one is true on it, or "none is
    // plan-true and pass-false" is about nothing for that plan (a premise that checked Pro alone left Community unwitnessed).
    for (const plan of PLAN_KEYS) {
      const own = rows.filter((r) => r.plan_key === plan);
      expect(own.length, `${plan}: boolean keys stated on both the plan and a pass rung`).toBeGreaterThan(0);
      expect(own.some((r) => r.plan_true), `${plan}: at least one is true on the plan`).toBe(true);
    }
    const revoking = rows.filter((r) => r.plan_true && r.pass_value === false).map((r) => `${r.plan_key}/${r.feature_key}/${r.pass_key}`);
    expect(revoking, "features true on a plan and false on a pass rung").toEqual([]);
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

  it("charges the LOWER of the plan's and the pass's entry-fee rate, in basis points: the pass lowers a higher plan rate on its own competition only", async () => {
    // The money case, read from the table in the key a charge reads (V577, `registration.fee_bps`). A plain max-of-both would
    // bill the organiser the HIGHER rate on every entry to their passed competition: a pass, or a plan, that they PAID for
    // making them worse off. The pass undercuts both plans (2.5% against Pro's 3% and Community's 5%), so the pass-lower arm is
    // witnessed on both; the plan-lower arm has no plan to stand on any more and is `pass-vs-plan.test.ts`'s.
    const key = "registration.fee_bps";
    const pass = await planFiniteInt(sql, "event_pass_l", key);
    const pro = await planFiniteInt(sql, "pro", key);
    const community = await planFiniteInt(sql, "community", key);
    expect(pass, "premise: the pass undercuts Pro, so the pass-lower arm is witnessed").toBeLessThan(pro);
    expect(pass, "premise: the pass undercuts Community too").toBeLessThan(community);

    let checked = 0;
    for (const [plan, own] of [["community", community], ["pro", pro]] as const) {
      // A competition of its own per plan: a pass, once bought, is not taken back.
      const passed = await seedCompetition(orgId);
      await setPlan(orgId, plan);
      expect(await getLimit(orgId, key, passed), `${plan}: no pass yet, the plan's own rate`).toBe(own);
      await grantPass(orgId, passed, "event_pass_l");
      expect(await getLimit(orgId, key, passed), `${plan}: the pass lowers the plan's rate on its own competition`).toBe(pass);
      // …and only on that competition: the org-level read, and a competition without the pass, are the plan's own.
      expect(await getLimit(orgId, key), `${plan}: the org-level read is the plan's own`).toBe(own);
      expect(await getLimit(orgId, key, await seedCompetition(orgId)), `${plan}: a competition without the pass`).toBe(own);
      checked++;
    }
    expect(checked, "anti-vacuity: both plans were swept").toBe(2);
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
