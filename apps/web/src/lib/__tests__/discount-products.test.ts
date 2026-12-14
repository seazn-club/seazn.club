// The sale switch's closed product list and percent rule (discount switch, Task 1). Pure: no database, no Stripe.
import { describe, expect, it } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import {
  DISCOUNT_MONTHS_DEFAULT,
  DISCOUNT_MONTHS_MAX,
  DISCOUNT_MONTHS_MIN,
  DISCOUNT_PERCENT_MAX,
  DISCOUNT_PERCENT_MIN,
  DISCOUNT_PRODUCTS,
  DISCOUNT_PRODUCT_LABEL,
  isDiscountMonths,
  isDiscountPercent,
} from "@/lib/discount-products";

describe("DISCOUNT_PRODUCTS", () => {
  it("is exactly the three switchable products, in that order", () => {
    expect([...DISCOUNT_PRODUCTS]).toEqual(["stream_credit_packs", "pro", "event_pass"]);
  });

  it("carries no AI credit pack: those keep their promotion-code box and get no switch", () => {
    // The AI pack keys are read from the catalogue the checkout sells from, so a renamed pack cannot slip past a
    // hard-coded list; the count pins that the list was not empty (anti-vacuity).
    const aiPackKeys = (stripePlans.packs ?? []).map((p) => p.key);
    expect(aiPackKeys).toHaveLength(4);
    for (const key of [...aiPackKeys, "credits_10", "credits_25", "credits_50", "credits_100"]) {
      expect((DISCOUNT_PRODUCTS as readonly string[]).includes(key), `${key} must not be switchable`).toBe(false);
    }
  });

  it("has a staff-facing label for every product and none extra", () => {
    expect(Object.keys(DISCOUNT_PRODUCT_LABEL).sort()).toEqual([...DISCOUNT_PRODUCTS].sort());
    expect(DISCOUNT_PRODUCT_LABEL).toEqual({
      stream_credit_packs: "Seazn credit packs",
      pro: "Pro subscription",
      event_pass: "Event Pass",
    });
  });
});

describe("isDiscountPercent", () => {
  it("states the band as 5 to 90", () => {
    expect([DISCOUNT_PERCENT_MIN, DISCOUNT_PERCENT_MAX]).toEqual([5, 90]);
  });

  it("accepts a whole number inside the band, edges included", () => {
    const accepted = [5, 50, 90];
    expect(accepted).toHaveLength(3);
    for (const n of accepted) expect(isDiscountPercent(n), `${n} is a valid percent`).toBe(true);
  });

  it("refuses everything else: just outside the band, 0, 100, fractions, strings, NaN and null", () => {
    const refused: unknown[] = [4, 91, 0, 100, 49.5, "50", Number.NaN, null];
    expect(refused).toHaveLength(8);
    for (const x of refused) expect(isDiscountPercent(x), `${String(x)} is not a valid percent`).toBe(false);
  });

  it("refuses the other shapes a hand-edited jsonb row can hold", () => {
    const refused: unknown[] = [undefined, true, false, [], {}, Infinity, -5, 5.0000001];
    expect(refused).toHaveLength(8);
    for (const x of refused) expect(isDiscountPercent(x), `${JSON.stringify(x)} is not a valid percent`).toBe(false);
  });
});

// Sale months (billing redesign PR 6, Task 2): the length of the Pro sale, in months, set by staff.
describe("isDiscountMonths", () => {
  it("states the band as 1 to 12, default 1", () => {
    expect([DISCOUNT_MONTHS_MIN, DISCOUNT_MONTHS_MAX, DISCOUNT_MONTHS_DEFAULT]).toEqual([1, 12, 1]);
  });

  it("accepts a whole number of months inside the band and refuses one outside it", () => {
    expect(isDiscountMonths(3)).toBe(true);
    expect(isDiscountMonths(13)).toBe(false);
  });
});
