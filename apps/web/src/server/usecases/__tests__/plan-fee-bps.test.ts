// planFeeBps: the rate a PLAN charges, in basis points, as copy quotes it before an org is on that plan (plan 2026-12-06 Task
// A2b). The past-due remove dialog prints Community's, and the billing page reads it through this function.
//
// Expected values come from plan_entitlements, read here by the test's own query, never from the function under test. The rows
// read are `registration.fee_bps`, the key a card charge reads (V577 §3); the legacy `registration.fee_percent` rows still exist
// beside them until batch G and hold different numbers (Pro 2 against 300 bps), so a reader still on the old key fails here.
// Another sport: N/A, the rate has no sport input. Real Postgres required; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import type { AnyPlanKey } from "@/lib/currency";
import { planFeeBps } from "../registrations";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("planFeeBps", () => {
  const rows = () =>
    sql<{ plan_key: string; int_value: number | null }[]>`
      select plan_key, int_value from plan_entitlements
       where feature_key = 'registration.fee_bps'
       order by plan_key`;

  it("Community's rate is Community's registration.fee_bps row", async () => {
    const [community] = (await rows()).filter((r) => r.plan_key === "community");
    // Premise: the row the dialog quotes exists and sets a rate.
    expect(community?.int_value).toBeGreaterThan(0);
    expect(await planFeeBps("community")).toBe(community!.int_value);
  });

  it("every plan with a rate reads its OWN fee_bps row, not the legacy percent row beside it", async () => {
    const legacy = new Map(
      (
        await sql<{ plan_key: string; int_value: number | null }[]>`
          select plan_key, int_value from plan_entitlements where feature_key = 'registration.fee_percent'`
      ).map((r) => [r.plan_key, r.int_value]),
    );
    let checked = 0;
    let differsFromLegacy = 0;
    for (const r of await rows()) {
      if (r.int_value == null || r.int_value <= 0) continue;
      expect(await planFeeBps(r.plan_key as AnyPlanKey), r.plan_key).toBe(r.int_value);
      checked++;
      if (r.int_value !== legacy.get(r.plan_key)) differsFromLegacy++;
    }
    // Anti-vacuity: at least three plans carry a rate, and a reader still on the percent key (which would answer 5, 3, 2)
    // would disagree with every one of them, so at least one row here tells the two keys apart.
    expect(checked).toBeGreaterThanOrEqual(3);
    expect(differsFromLegacy).toBeGreaterThan(0);
  });

  it("a plan with no fee row refuses fee_rate_unread; it never falls to the admin platform default", async () => {
    // A key no row carries (the type forbids it in product code, which is why the cast lives here).
    const nothing = "no_such_plan" as AnyPlanKey;
    const [row] = await sql`
      select 1 from plan_entitlements
       where plan_key = ${nothing} and feature_key = 'registration.fee_bps'`;
    expect(row).toBeUndefined();
    await expect(planFeeBps(nothing)).rejects.toMatchObject({ status: 500, code: "fee_rate_unread" });
  });
});
