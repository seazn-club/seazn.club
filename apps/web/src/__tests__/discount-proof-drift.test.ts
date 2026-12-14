// scripts/discount-proof.ts (the Task 0 Stripe sandbox proof for the discount switch) runs under plain
// `node --experimental-strip-types`, which cannot resolve the app's `@/` alias, so it cannot import
// `SUPPORTED_CURRENCIES` from lib/currency.ts. Its currency list is typed once, as `PROOF_CURRENCIES` in
// scripts/lib/discount-proof-core.ts, and THIS test is what makes that copy safe: a currency added to or
// withdrawn from the platform without the proof following reds here, rather than the rounding table
// silently covering the wrong set.
//
// It lives in apps/web rather than beside the script because only here do both sides resolve: scripts/__tests__
// runs from the repo root with no `@/` alias (same reason as stripe-connect-fixture-drift.test.ts and the
// REQUIRED_CURRENCIES guard in stripe-sync.test.ts).
import { describe, expect, it } from "vitest";
import { SUPPORTED_CURRENCIES } from "@/lib/currency";
import { PROOF_CURRENCIES } from "../../../../scripts/lib/discount-proof-core.ts";

describe("scripts/discount-proof.ts currency list", () => {
  it("is the platform's SUPPORTED_CURRENCIES, same members in the same order", () => {
    // Anti-vacuity: an empty list on both sides would compare equal and prove nothing.
    expect(SUPPORTED_CURRENCIES.length).toBeGreaterThan(0);
    expect([...PROOF_CURRENCIES]).toEqual([...SUPPORTED_CURRENCIES]);
  });
});
