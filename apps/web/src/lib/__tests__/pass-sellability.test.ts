// WHICH EVENT PASS RUNGS ARE SOLD — the authority.
//
// One rung is sold. The larger rung stopped being sold and, with the contract migration, stopped being a plan: its `plans` and
// `plan_entitlements` rows are gone, so no pass can name it. A key that is not a sold rung is read as the one rung (`passKeyForSession`,
// lib/billing.ts).
//
// The authority is ONE list: `PASS_KEYS`, in lib/currency.ts. Selling surfaces read it.
import { describe, expect, it } from "vitest";
import {
  ALL_PLAN_KEYS,
  PASS_KEYS,
  SUPPORTED_CURRENCIES,
  isPassKey,
  passPrice,
} from "@/lib/currency";
import stripePlans from "@/config/stripe-plans.json";

describe("PASS_KEYS — the rungs that are sold", () => {
  it("sells at least one rung, with no repeats", () => {
    // Non-empty is not decoration: an empty sold list would make every "no surface offers the larger pass" assertion pass
    // vacuously, on a product that sells no pass at all.
    expect(PASS_KEYS.length).toBeGreaterThan(0);
    expect(new Set(PASS_KEYS).size).toBe(PASS_KEYS.length);
  });

  it("tells a sold rung from a key that is not one, and the sold one is a plan key", () => {
    // `isPassKey` is what the checkout route's validation, the webhook and the reconcile paths read a rung back out of Stripe
    // metadata with, and what the readers use to fall back on a stored key that is not sold.
    for (const key of PASS_KEYS) expect(isPassKey(key), key).toBe(true);
    expect(isPassKey("not_a_rung")).toBe(false);
    for (const key of PASS_KEYS) expect(ALL_PLAN_KEYS).toContain(key);
  });

  it("every rung that is sold is one we can actually charge for", () => {
    // The list decides what a buy surface offers, so a rung named here with no price seed would put a dead button in front of a
    // customer.
    const seeded = new Map((stripePlans.passes ?? []).map((p) => [p.key as string, p]));
    let checked = 0;
    for (const key of PASS_KEYS) {
      expect(seeded.has(key), `${key} has no stripe-plans.json price`).toBe(true);
      for (const currency of SUPPORTED_CURRENCIES) {
        expect(passPrice(currency, key), `${key} in ${currency}`).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every rung in every currency").toBe(PASS_KEYS.length * SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
  });
});
