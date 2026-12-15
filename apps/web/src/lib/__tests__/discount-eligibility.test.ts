// proDiscountEligible: who may be given the Pro sale (discount switch spec 2026-12-13, Task 4).
//
// The rule is "a billing group that has NEVER had Pro": no `trial_used_at` (the group's one trial was never started) AND no
// Stripe subscription ever attached (`stripe_subscription_id`, which a canceled group keeps, so a lapsed customer is still
// "had Pro"). The two fields catch different returning customers, so each has its own case, and a group with no row at all
// (the first-ever checkout) is eligible. Sport: not applicable. Pure function, no database.
import { describe, expect, it } from "vitest";
import { proDiscountEligible, proSaleTerms } from "@/lib/discount-eligibility";

const STAMP = "2026-11-02T10:00:00.000Z";

type Group = { trial_used_at: string | null; stripe_subscription_id: string | null };

// Each row states the group and the expected answer; the claim is WHICH shape is refused, so every shape has its own row.
const CASES: { name: string; group: Group | null | undefined; eligible: boolean }[] = [
  { name: "never had Pro: no trial stamp, no subscription", group: { trial_used_at: null, stripe_subscription_id: null }, eligible: true },
  { name: "trialled but never subscribed (trial_used_at set)", group: { trial_used_at: STAMP, stripe_subscription_id: null }, eligible: false },
  { name: "the lapsed customer: a subscription id, trial_used_at null", group: { trial_used_at: null, stripe_subscription_id: "sub_old" }, eligible: false },
  { name: "trialled and subscribed", group: { trial_used_at: STAMP, stripe_subscription_id: "sub_old" }, eligible: false },
  { name: "no group row at all (first-ever checkout)", group: null, eligible: true },
  { name: "no group row at all, as an undefined array read", group: undefined, eligible: true },
];

describe("proDiscountEligible", () => {
  it("answers every shape of group (anti-vacuity: the table is not empty, and both answers occur)", () => {
    expect(CASES.length, "cases checked").toBe(6);
    expect(CASES.some((c) => c.eligible), "an eligible case exists").toBe(true);
    expect(CASES.some((c) => !c.eligible), "an ineligible case exists").toBe(true);
    for (const c of CASES) expect(proDiscountEligible(c.group), c.name).toBe(c.eligible);
  });

  it("each field refuses on its own: clearing one of the two never makes a returning group eligible", () => {
    // The mutation this exists for: a predicate that read only one field would pass three of the four group shapes.
    expect(proDiscountEligible({ trial_used_at: STAMP, stripe_subscription_id: null })).toBe(false);
    expect(proDiscountEligible({ trial_used_at: null, stripe_subscription_id: "sub_old" })).toBe(false);
  });

  it("an empty string is a value that is there, not a null (a stamp or id of '' is still 'had Pro')", () => {
    // Postgres returns null for an unset column, never ''. A '' that did arrive is not "never": fail toward full price.
    expect(proDiscountEligible({ trial_used_at: "", stripe_subscription_id: null })).toBe(false);
    expect(proDiscountEligible({ trial_used_at: null, stripe_subscription_id: "" })).toBe(false);
  });

  it("a row that does not carry a field at all (a query that forgot to select it) is NOT eligible: it fails toward full price", () => {
    // `undefined` is not `null`. A page whose SELECT omits `stripe_subscription_id` would otherwise read as "never subscribed" and
    // quote a sale the checkout then refuses; the predicate demands the two columns be present AND null.
    expect(proDiscountEligible({ trial_used_at: null } as unknown as Group)).toBe(false);
    expect(proDiscountEligible({ stripe_subscription_id: null } as unknown as Group)).toBe(false);
    expect(proDiscountEligible({} as unknown as Group)).toBe(false);
  });

  it("is a pure function of the row: asking twice, or with the fields in another order, gives the same answer", () => {
    const g: Group = { trial_used_at: null, stripe_subscription_id: null };
    expect(proDiscountEligible(g)).toBe(proDiscountEligible(g));
    expect(proDiscountEligible({ stripe_subscription_id: null, trial_used_at: null })).toBe(true);
  });
});

// The terms a viewer is shown: the sale's percent AND its length, judged by the same predicate as the checkout (Task 3).
describe("proSaleTerms", () => {
  const SALE = { percent: 35, months: 3 };

  it("a group that has never had Pro is shown the sale's percent and its months", () => {
    expect(proSaleTerms(SALE, { trial_used_at: null, stripe_subscription_id: null })).toEqual({ percent: 35, months: 3 });
    expect(proSaleTerms(SALE, null), "no group row yet (the first-ever checkout)").toEqual({ percent: 35, months: 3 });
  });

  it("a group that has had Pro is shown nothing, and so is a viewer when no sale is on", () => {
    expect(proSaleTerms(SALE, { trial_used_at: STAMP, stripe_subscription_id: null })).toBeNull();
    expect(proSaleTerms(SALE, { trial_used_at: null, stripe_subscription_id: "sub_old" })).toBeNull();
    expect(proSaleTerms(null, { trial_used_at: null, stripe_subscription_id: null })).toBeNull();
    expect(proSaleTerms(undefined, null)).toBeNull();
  });

  it("agrees with the checkout's predicate: shown exactly when proDiscountEligible says the coupon is carried", () => {
    const groups: (Group | null)[] = [
      { trial_used_at: null, stripe_subscription_id: null },
      { trial_used_at: STAMP, stripe_subscription_id: null },
      { trial_used_at: null, stripe_subscription_id: "sub_old" },
      null,
    ];
    for (const group of groups) expect(proSaleTerms(SALE, group) !== null, JSON.stringify(group)).toBe(proDiscountEligible(group));
    expect(groups.length, "groups checked").toBe(4);
  });
});
