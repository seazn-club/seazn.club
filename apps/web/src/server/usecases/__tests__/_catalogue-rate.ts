// Pin an org's Online Chess catalogue rate for a suite that types its figures at the table of a package bought before the rate was
// stored. A leaf of its own so the shared seeds (`_external-play-seed.ts`) and the online-package rig can both reach it without an import cycle.
import { expect } from "vitest";
import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";

/** The rate every package bought before the ruling was priced at (V584 gives each such row this value). */
export const OLD_RATE = 1;
export const RATE_KEY = "online_chess.credits_per_16";

/** Pin an org's catalogue rate by a staff override, and assert the resolver now answers it. The suites that test the money MECHANICS (debit
 *  and return splits, forfeits, the books, locks) type their figures at the table of a package bought before the ruling (rate `OLD_RATE`:
 *  16 -> 1, 32 -> 2 ...), so they run on an org pinned there and every figure they type still holds; the catalogue's own rate of 2, and what
 *  a package bought at the old rate does beside it, are `online-package/__tests__/rate.test.ts`'s. */
export async function pinCatalogueRate(orgId: string, rate: number): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
    values (${orgId}, ${RATE_KEY}, ${rate}, 'test - the mechanics suites price at the old table')`;
  await invalidateOrgEntitlements(orgId);
  expect(await getLimit(orgId, RATE_KEY), "premise: the org's catalogue rate is pinned").toBe(rate);
}
