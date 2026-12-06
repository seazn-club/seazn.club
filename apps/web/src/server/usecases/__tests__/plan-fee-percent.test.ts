// planFeePercent: the rate a PLAN charges, as copy quotes it before an org is
// on that plan. The past-due remove dialog prints
// Community's, and the billing page reads it through this function.
//
// Expected values come from plan_entitlements, read here by the test's own
// query — never from the function under test. Real Postgres required; skipped
// without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { AnyPlanKey } from "@/lib/currency";
import { platformFeeDefault } from "@/lib/platform-settings";
import { planFeePercent } from "../registrations";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("planFeePercent", () => {
  const rows = () =>
    sql<{ plan_key: string; int_value: number | null }[]>`
      select plan_key, int_value from plan_entitlements
       where feature_key = 'registration.fee_percent'
       order by plan_key`;

  it("Community's rate is Community's plan_entitlements row", async () => {
    const [community] = (await rows()).filter((r) => r.plan_key === "community");
    // Premise: the row the dialog quotes exists and sets a rate (V398's guard).
    expect(community?.int_value).toBeGreaterThan(0);
    expect(await planFeePercent("community")).toBe(community!.int_value);
  });

  it("every plan with a rate reads its OWN row, not the platform default", async () => {
    const fallback = await platformFeeDefault();
    let checked = 0;
    let differsFromDefault = 0;
    for (const r of await rows()) {
      if (r.int_value == null || r.int_value <= 0) continue;
      expect(await planFeePercent(r.plan_key as AnyPlanKey), r.plan_key).toBe(r.int_value);
      checked++;
      if (r.int_value !== fallback) differsFromDefault++;
    }
    // Anti-vacuity. And Community's rate equals the platform default today
    // (5 and 5), so a function that always returned the default would pass
    // the case above: at least one row here must tell the two apart.
    expect(checked).toBeGreaterThanOrEqual(3);
    expect(differsFromDefault).toBeGreaterThan(0);
  });

  it("a plan with no rate falls to the platform default, as feePercentFor does", async () => {
    // The fallback branch, reached with a key no row carries (the type
    // forbids it in product code, which is why the cast lives here).
    const nothing = "no_such_plan" as AnyPlanKey;
    const [row] = await sql`
      select 1 from plan_entitlements
       where plan_key = ${nothing} and feature_key = 'registration.fee_percent'`;
    expect(row).toBeUndefined();
    expect(await planFeePercent(nothing)).toBe(await platformFeeDefault());
  });
});
