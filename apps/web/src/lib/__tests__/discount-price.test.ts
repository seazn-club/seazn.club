// The shown-price function of the discount switch (spec 2026-12-13, Task 3): what a buyer is SHOWN when a product is on sale.
//
// Every expected figure below is a LITERAL: either hand-worked from the rule (price x percent / 100, a half rounds UP) or one of
// the 48 rows Task 0 measured out of Stripe's own Checkout (`amount_subtotal` and `total_details.amount_discount` for the
// price in each currency). None is recomputed with the code under test, because a derived oracle could not fail. The sweep at
// the end asserts PROPERTIES of the rounding rule (inside half a minor unit of exact, and a half goes up), not a second copy of
// the formula.
import { describe, expect, it } from "vitest";
import { discountMinor, shownPrice } from "@/lib/discount-price";
import { SUPPORTED_CURRENCIES, PASS_KEYS, passPrice, proPrice } from "@/lib/currency";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";
import { DISCOUNT_PERCENT_MAX, DISCOUNT_PERCENT_MIN } from "@/lib/discount-products";

describe("shownPrice: hand-worked cases (full, percent -> what the buyer pays)", () => {
  // [full, percent, pay, why this row]
  const CASES: readonly [number, number, number, string][] = [
    [1499, 50, 749, "the design's own example: 749.5 is a half, and the half goes up on the DISCOUNT (750), so the buyer pays 749"],
    [12899, 50, 6449, "Pro annual: 6449.5 is a half"],
    [179, 50, 89, "a one-credit pack in gbp: 89.5 is a half"],
    [59900, 15, 50915, "inr: 8985 off exactly, no rounding at all"],
    [1099, 33, 736, "an odd minor amount: 362.67 off rounds to 363"],
    [2999, 90, 300, "the top of the band: 2699.1 off rounds to 2699"],
    [2999, 5, 2849, "the bottom of the band: 149.95 off rounds to 150"],
    [4497, 50, 2248, "a LINE TOTAL, 3 x 1499: Stripe discounts the line, 2248.5 rounds to 2249 off, so the buyer pays 2248, not 3 x 749"],
  ];

  it.each(CASES)("%i at %i percent pays %i (%s)", (full, percent, pay) => {
    expect(shownPrice(full, percent)).toEqual({ fullMinor: full, payMinor: pay, percent });
  });

  it("checked every literal case (zero would be a vacuous pass)", () => {
    expect(CASES.length).toBe(8);
  });
});

describe("shownPrice: no sale", () => {
  it("a null percent shows the list price and says so", () => {
    expect(shownPrice(1499, null)).toEqual({ fullMinor: 1499, payMinor: 1499, percent: null });
  });

  it("is the same for every currency's amounts (the empty case holds for the whole catalogue)", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const full of [passPrice(currency, "event_pass"), proPrice("monthly", currency)]) {
        expect(shownPrice(full, null).payMinor).toBe(full);
        checked++;
      }
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length * 2);
  });
});

describe("discountMinor: the rule, and where it refuses", () => {
  it("returns the amount taken OFF (the half rounds up), the complement of what shownPrice charges", () => {
    expect(discountMinor(1499, 50)).toBe(750);
    expect(discountMinor(179, 50)).toBe(90);
    expect(discountMinor(2999, 90)).toBe(2699);
  });

  it("discounts a multi-unit line as ONE line, not per unit (Task 0 m6): 3 x 1499 at 50% takes 2249 off, not 3 x 750", () => {
    // 3 x 1499 = 4497; half of it is 2248.5, which Stripe rounds up to 2249. Summing the per-unit discounts would say 2250.
    expect(discountMinor(4497, 50)).toBe(2249);
    expect(3 * discountMinor(1499, 50)).toBe(2250);
    expect(discountMinor(4497, 50)).not.toBe(3 * discountMinor(1499, 50));
  });

  it("refuses a percent outside the stored band: 4 and 91, 50.5, a numeric string, NaN, 0 and 100", () => {
    const refused: unknown[] = [DISCOUNT_PERCENT_MIN - 1, DISCOUNT_PERCENT_MAX + 1, 50.5, "50", Number.NaN, 0, 100, -50];
    for (const percent of refused) {
      expect(() => discountMinor(1499, percent as number), String(percent)).toThrow(RangeError);
    }
    expect(refused.length).toBe(8);
  });

  it("accepts both ends of the band", () => {
    expect(() => discountMinor(1499, DISCOUNT_PERCENT_MIN)).not.toThrow();
    expect(() => discountMinor(1499, DISCOUNT_PERCENT_MAX)).not.toThrow();
  });

  it("refuses an amount that is not a positive whole number of minor units", () => {
    const refused: number[] = [0, -1499, 14.99, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER];
    for (const full of refused) {
      expect(() => discountMinor(full, 50), String(full)).toThrow(RangeError);
    }
    expect(refused.length).toBe(6);
  });

  it("shownPrice refuses the same inputs when a percent is given", () => {
    expect(() => shownPrice(1499, 4)).toThrow(RangeError);
    expect(() => shownPrice(1499, 91)).toThrow(RangeError);
    expect(() => shownPrice(0, 50)).toThrow(RangeError);
  });
});

describe("discountMinor against what Stripe measured (Task 0, sandbox api 2026-06-24.dahlia, 48 rows, 0 differ)", () => {
  // [currency, product, list, percent, Stripe's own total_details.amount_discount]. Pasted from the Task 0 report's table, never
  // recomputed. The rows that tell half-up from floor and half-even: usd 1499/50 (749.5 -> 750), gbp 749/50 (374.5 -> 375,
  // half-even would say 374), the 199s (99.5 -> 100) and gbp 179/50 (89.5 -> 90).
  const STRIPE: readonly [string, string, number, number, number][] = [
    ["usd", "seazn_pro_monthly", 1499, 33, 495],
    ["usd", "seazn_pro_monthly", 1499, 50, 750],
    ["usd", "seazn_pro_annual", 12899, 33, 4257],
    ["usd", "seazn_pro_annual", 12899, 50, 6450],
    ["usd", "seazn_event_pass", 2999, 33, 990],
    ["usd", "seazn_event_pass", 2999, 50, 1500],
    ["usd", "seazn_stream_pack_1", 199, 33, 66],
    ["usd", "seazn_stream_pack_1", 199, 50, 100],
    ["usd", "seazn_stream_pack_5", 899, 33, 297],
    ["usd", "seazn_stream_pack_5", 899, 50, 450],
    ["usd", "seazn_stream_pack_20", 2999, 33, 990],
    ["usd", "seazn_stream_pack_20", 2999, 50, 1500],
    ["eur", "seazn_pro_monthly", 1299, 33, 429],
    ["eur", "seazn_pro_monthly", 1299, 50, 650],
    ["eur", "seazn_pro_annual", 10899, 33, 3597],
    ["eur", "seazn_pro_annual", 10899, 50, 5450],
    ["eur", "seazn_event_pass", 2799, 33, 924],
    ["eur", "seazn_event_pass", 2799, 50, 1400],
    ["eur", "seazn_stream_pack_1", 199, 33, 66],
    ["eur", "seazn_stream_pack_1", 199, 50, 100],
    ["eur", "seazn_stream_pack_5", 849, 33, 280],
    ["eur", "seazn_stream_pack_5", 849, 50, 425],
    ["eur", "seazn_stream_pack_20", 2799, 33, 924],
    ["eur", "seazn_stream_pack_20", 2799, 50, 1400],
    ["gbp", "seazn_pro_monthly", 1099, 33, 363],
    ["gbp", "seazn_pro_monthly", 1099, 50, 550],
    ["gbp", "seazn_pro_annual", 8899, 33, 2937],
    ["gbp", "seazn_pro_annual", 8899, 50, 4450],
    ["gbp", "seazn_event_pass", 2499, 33, 825],
    ["gbp", "seazn_event_pass", 2499, 50, 1250],
    ["gbp", "seazn_stream_pack_1", 179, 33, 59],
    ["gbp", "seazn_stream_pack_1", 179, 50, 90],
    ["gbp", "seazn_stream_pack_5", 749, 33, 247],
    ["gbp", "seazn_stream_pack_5", 749, 50, 375],
    ["gbp", "seazn_stream_pack_20", 2499, 33, 825],
    ["gbp", "seazn_stream_pack_20", 2499, 50, 1250],
    ["inr", "seazn_pro_monthly", 59900, 33, 19767],
    ["inr", "seazn_pro_monthly", 59900, 50, 29950],
    ["inr", "seazn_pro_annual", 499900, 33, 164967],
    ["inr", "seazn_pro_annual", 499900, 50, 249950],
    ["inr", "seazn_event_pass", 149900, 33, 49467],
    ["inr", "seazn_event_pass", 149900, 50, 74950],
    ["inr", "seazn_stream_pack_1", 9900, 33, 3267],
    ["inr", "seazn_stream_pack_1", 9900, 50, 4950],
    ["inr", "seazn_stream_pack_5", 44900, 33, 14817],
    ["inr", "seazn_stream_pack_5", 44900, 50, 22450],
    ["inr", "seazn_stream_pack_20", 149900, 33, 49467],
    ["inr", "seazn_stream_pack_20", 149900, 50, 74950],
  ];

  it("took the whole 48-row table (a shortened paste fails)", () => {
    expect(STRIPE.length).toBe(48);
  });

  it.each(STRIPE)("%s %s: %i at %i percent is %i off", (_currency, _product, full, percent, stripeOff) => {
    expect(discountMinor(full, percent)).toBe(stripeOff);
    // What the buyer is shown is exactly what Stripe will charge: list price less Stripe's own discount.
    expect(shownPrice(full, percent).payMinor).toBe(full - stripeOff);
  });
});

describe("shownPrice over the whole catalogue (every currency x every sold price x the band's corners and middle)", () => {
  const PERCENTS = [5, 33, 50, 90] as const;

  /** Every list price a sale can touch: the pass, Pro's two intervals, and each Seazn credit pack, per currency. */
  function catalogue(): { label: string; full: number }[] {
    const out: { label: string; full: number }[] = [];
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const key of PASS_KEYS) out.push({ label: `${currency} ${key}`, full: passPrice(currency, key) });
      for (const interval of ["monthly", "annual"] as const) {
        out.push({ label: `${currency} pro ${interval}`, full: proPrice(interval, currency) });
      }
      for (const pack of STREAM_CREDIT_PACKS) {
        const amount = streamPackAmountMinor(pack, currency);
        expect(amount, `${currency} ${pack.lookupKey} has a price`).toBeTypeOf("number");
        out.push({ label: `${currency} ${pack.lookupKey}`, full: amount as number });
      }
    }
    return out;
  }

  it("keeps the buyer's price inside (0, full), moves it only down as the percent grows, and rounds a half up", () => {
    let checked = 0;
    for (const { label, full } of catalogue()) {
      let lastDiscount = -1;
      for (const percent of PERCENTS) {
        const shown = shownPrice(full, percent);
        const off = discountMinor(full, percent);
        const where = `${label} at ${percent}%`;
        expect(shown.payMinor, `${where}: the buyer pays something`).toBeGreaterThan(0);
        expect(shown.payMinor, `${where}: and less than the list price`).toBeLessThan(full);
        expect(off, `${where}: a bigger percent never takes less off`).toBeGreaterThanOrEqual(lastDiscount);
        // The rounding rule, stated without the formula: the discount is within half a minor unit of the exact amount
        // (full x percent / 100), and an exact half goes UP. In hundredths of a unit that is -50 < off*100 - full*percent <= 50.
        const overshoot = off * 100 - full * percent;
        expect(overshoot, `${where}: never more than half a unit away, and a half rounds up`).toBeGreaterThan(-50);
        expect(overshoot, `${where}: never more than half a unit away`).toBeLessThanOrEqual(50);
        lastDiscount = off;
        checked++;
      }
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length * (PASS_KEYS.length + 2 + STREAM_CREDIT_PACKS.length) * PERCENTS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("meets at least one exact half in the catalogue, so the half-up property is exercised and not just assumed", () => {
    let halves = 0;
    for (const { full } of catalogue()) {
      for (const percent of PERCENTS) {
        if (discountMinor(full, percent) * 100 - full * percent === 50) halves++;
      }
    }
    expect(halves).toBeGreaterThan(0);
  });
});
