// Batch A gate M1. `GET /api/orgs/{id}/entitlements` lists every key on the org's plan row. V577 §3 added `registration.fee_bps` (the key a
// charge reads) BESIDE the old `registration.fee_percent`, which stays in `plan_entitlements` until batch G drops it and which no charge
// reads any more. The response must carry the rate that is charged and not the dead one: a panel or an integration reading the percent
// would quote a rate nothing bills (the same reason the staff doors refuse a write to it, `staffFeeKeyRefusal`).
//
// Real Postgres required; skipped without DATABASE_URL. Auth is stubbed as in public-dashboard-usage-meter.test.ts; the route's own
// SQL and resolver run for real.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireOrgRole: vi.fn(async () => ({
    user: { id: "d0d0d0d0-0000-4000-8000-000000000009" },
    role: "owner" as const,
  })),
}));

import { GET as entitlementsGET } from "@/app/api/orgs/[id]/entitlements/route";
import { FEE_BPS_KEY, LEGACY_FEE_PERCENT_KEY } from "@/lib/fee-rate";
import { sql } from "@/lib/db";
import { PLAN_KEYS } from "@/lib/types";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

async function orgOn(plan: (typeof PLAN_KEYS)[number]): Promise<string> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Legacy Fee " + suffix}, ${"legacy-fee-" + suffix}) returning id`;
  if (plan !== "community") await setOrgPlan(orgId, plan);
  return orgId;
}

async function read(orgId: string) {
  const res = await entitlementsGET(new Request("http://test/api"), { params: Promise.resolve({ id: orgId }) });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { plan_key: string; entitlements: Record<string, { limit?: number | null; enabled?: boolean }> } };
  return body.data;
}

describe.skipIf(!HAS_DB)("the org entitlements read carries the charged fee rate and not the legacy percent (batch A gate M1)", () => {
  it("every plan an org can hold: fee_bps is listed with the plan's own rate, fee_percent is not, and every other key on the row still is", async () => {
    let checked = 0;
    for (const plan of PLAN_KEYS) {
      // Premise: the legacy row IS still on the plan row (it stays until batch G), so an absence below is the route's doing and not an
      // already-empty table. Without this the test would pass on a catalogue that had simply lost the row.
      const [legacy] = await sql<{ n: number }[]>`
        select count(*)::int as n from plan_entitlements where plan_key = ${plan} and feature_key = ${LEGACY_FEE_PERCENT_KEY}`;
      expect(legacy!.n, `premise: ${plan} still has a ${LEGACY_FEE_PERCENT_KEY} row`).toBe(1);

      const orgId = await orgOn(plan);
      const read1 = await read(orgId);
      expect(read1.plan_key).toBe(plan);
      expect(Object.keys(read1.entitlements), `${plan}: the dead percent key is not listed`).not.toContain(LEGACY_FEE_PERCENT_KEY);
      expect(read1.entitlements[FEE_BPS_KEY], `${plan}: the charged rate is listed`).toEqual({ limit: await planFiniteInt(sql, plan, FEE_BPS_KEY) });

      // The filter removes that ONE key: the listed keys are exactly the plan row's keys minus the legacy one.
      const rows = await sql<{ feature_key: string }[]>`select feature_key from plan_entitlements where plan_key = ${plan}`;
      const expected = rows.map((r) => r.feature_key).filter((k) => k !== LEGACY_FEE_PERCENT_KEY).sort();
      expect(expected.length, `${plan}: anti-vacuity, the plan row has keys`).toBeGreaterThan(10);
      expect(Object.keys(read1.entitlements).sort(), `${plan}: nothing else was dropped`).toEqual(expected);

      // A second call answers the same.
      expect(Object.keys((await read(orgId)).entitlements).sort()).toEqual(expected);
      checked++;
    }
    console.info(`entitlements legacy fee key: ${checked} plans checked`);
    expect(checked).toBe(PLAN_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

// PR 5 (E1a review M3). The route listed the keys of the RAW `subscriptions.plan_key`. A row naming a key the product does not know (a pass
// rung that was written onto a subscription, a retired plan) listed THAT plan's keys, so the panel showed the pass rung's shorter menu while
// every value, resolved through `knownPlanKey`, was Community's. The list is now the resolved plan's, and the reported key is too.
describe.skipIf(!HAS_DB)("the org entitlements read lists the plan the org RESOLVES to (E1a review M3)", () => {
  it("an org whose subscription row names a pass rung reads as Community: Community's keys and plan_key, not the rung's", async () => {
    const [{ n: communityKeys }] = await sql<{ n: number }[]>`select count(*)::int as n from plan_entitlements where plan_key = 'community'`;
    const [{ n: rungKeys }] = await sql<{ n: number }[]>`select count(*)::int as n from plan_entitlements where plan_key = 'event_pass'`;
    // The differential: with equal menus the raw read and the resolved one would agree and this test would witness nothing.
    expect(rungKeys, "premise: the rung's menu differs from Community's").not.toBe(communityKeys);

    const orgId = await orgOn("community");
    await setOrgPlan(orgId, "event_pass");
    const rows = await sql<{ feature_key: string }[]>`select feature_key from plan_entitlements where plan_key = 'community'`;
    const expected = rows.map((r) => r.feature_key).filter((k) => k !== LEGACY_FEE_PERCENT_KEY).sort();
    expect(expected.length, "anti-vacuity: Community's row has keys").toBeGreaterThan(10);

    for (const call of [1, 2]) {
      const read1 = await read(orgId);
      expect(read1.plan_key, `call ${call}: the reported key is the resolved plan`).toBe("community");
      expect(Object.keys(read1.entitlements).sort(), `call ${call}: Community's keys`).toEqual(expected);
    }
  });
});
