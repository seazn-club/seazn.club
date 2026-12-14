// The arithmetic behind the affiliate kit's money lines. Pure. Every expected figure is worked out here from the inputs the test
// itself chooses (a price, a percentage, a count), never read back from the function, and never a price out of the pricing seed:
// the functions take their inputs, so a test picks inputs whose answer it can do by hand.
import { describe, expect, it } from "vitest";
import {
  CALC_DEFAULT_CLUBS,
  CALC_MAX_CLUBS,
  CALC_MIN_CLUBS,
  clampClubs,
  commissionMinor,
  earnings,
  paymentsOver,
} from "@/lib/affiliate-kit-math";

describe("commissionMinor", () => {
  it("is the percentage of the amount, in minor units", () => {
    // 1000 minor x 25% = 250; 2000 x 10% = 200; 400 x 50% = 200 (whole numbers, no rounding in play)
    expect(commissionMinor(1000, 25)).toBe(250);
    expect(commissionMinor(2000, 10)).toBe(200);
    expect(commissionMinor(400, 50)).toBe(200);
  });
  it("rounds to the nearest minor unit, half up, so a figure shown is a figure a payment can pay", () => {
    // 333 x 50% = 166.5 -> 167 ; 331 x 50% = 165.5 -> 166 ; 332 x 25% = 83 exactly ; 334 x 25% = 83.5 -> 84
    expect(commissionMinor(333, 50)).toBe(167);
    expect(commissionMinor(331, 50)).toBe(166);
    expect(commissionMinor(332, 25)).toBe(83);
    expect(commissionMinor(334, 25)).toBe(84);
  });
  it("is nothing for a free plan and nothing for a nil share", () => {
    expect(commissionMinor(0, 40)).toBe(0);
    expect(commissionMinor(1099, 0)).toBe(0);
  });
  it("moves with the percentage (a differential: two shares, two answers)", () => {
    expect(commissionMinor(1000, 30)).not.toBe(commissionMinor(1000, 31));
  });
});

describe("paymentsOver", () => {
  it("a monthly customer pays twelve times a year, a yearly one once", () => {
    expect(paymentsOver("month", 1)).toBe(12);
    expect(paymentsOver("year", 1)).toBe(1);
  });
  it("scales with the length of the programme (not a typed 24)", () => {
    expect(paymentsOver("month", 3)).toBe(36);
    expect(paymentsOver("year", 3)).toBe(3);
  });
});

describe("clampClubs", () => {
  it("keeps a count inside the slider and the default for anything that is not a number", () => {
    expect(clampClubs(7)).toBe(7);
    expect(clampClubs("7")).toBe(7);
    expect(clampClubs(CALC_MIN_CLUBS - 5)).toBe(CALC_MIN_CLUBS);
    expect(clampClubs(CALC_MAX_CLUBS + 5)).toBe(CALC_MAX_CLUBS);
    expect(clampClubs("")).toBe(CALC_DEFAULT_CLUBS);
    expect(clampClubs("abc")).toBe(CALC_DEFAULT_CLUBS);
    expect(clampClubs(null)).toBe(CALC_DEFAULT_CLUBS);
    expect(clampClubs(Number.NaN)).toBe(CALC_DEFAULT_CLUBS);
    expect(clampClubs(4.9)).toBe(4);
  });
  it("the default is itself inside the bounds", () => {
    expect(CALC_DEFAULT_CLUBS).toBeGreaterThanOrEqual(CALC_MIN_CLUBS);
    expect(CALC_DEFAULT_CLUBS).toBeLessThanOrEqual(CALC_MAX_CLUBS);
  });
});

describe("earnings", () => {
  it("works the example through by hand: 3 clubs on 2000 a month at 25% for 2 years", () => {
    // share per payment 2000 x 25% = 500 ; 3 clubs -> 1500 a month ; 24 monthly payments -> 36000
    const e = earnings({ clubs: 3, priceMinor: 2000, billing: "month", percent: 25, years: 2 });
    expect(e).toEqual({ shareMinor: 500, perPeriodMinor: 1500, totalMinor: 36000, payments: 24 });
  });
  it("a yearly customer: 3 clubs on 20000 a year at 25% for 2 years", () => {
    // share 5000 ; 3 clubs -> 15000 a year ; 2 payments -> 30000
    const e = earnings({ clubs: 3, priceMinor: 20000, billing: "year", percent: 25, years: 2 });
    expect(e).toEqual({ shareMinor: 5000, perPeriodMinor: 15000, totalMinor: 30000, payments: 2 });
  });
  it("the total is the per-period figure times the payments, for every club count (anti-vacuity: counts the sweep)", () => {
    let checked = 0;
    for (let clubs = CALC_MIN_CLUBS; clubs <= CALC_MAX_CLUBS; clubs++) {
      for (const billing of ["month", "year"] as const) {
        const e = earnings({ clubs, priceMinor: 1099, billing, percent: 40, years: 2 });
        // worked out independently: one club earns round(1099 x 0.4) = 440 per payment
        expect(e.shareMinor).toBe(440);
        expect(e.perPeriodMinor).toBe(clubs * 440);
        expect(e.totalMinor).toBe(clubs * 440 * (billing === "month" ? 24 : 2));
        checked++;
      }
    }
    expect(checked).toBe((CALC_MAX_CLUBS - CALC_MIN_CLUBS + 1) * 2);
  });
  it("clamps a club count outside the slider instead of multiplying by it", () => {
    const over = earnings({ clubs: 10_000, priceMinor: 1000, billing: "month", percent: 10, years: 1 });
    expect(over.perPeriodMinor).toBe(CALC_MAX_CLUBS * 100);
    const under = earnings({ clubs: 0, priceMinor: 1000, billing: "month", percent: 10, years: 1 });
    expect(under.perPeriodMinor).toBe(CALC_MIN_CLUBS * 100);
  });
  it("a different price or share gives a different answer (the inputs, not a constant, drive it)", () => {
    const base = earnings({ clubs: 2, priceMinor: 1000, billing: "month", percent: 40, years: 2 });
    expect(earnings({ clubs: 2, priceMinor: 1010, billing: "month", percent: 40, years: 2 }).perPeriodMinor).not.toBe(base.perPeriodMinor);
    expect(earnings({ clubs: 2, priceMinor: 1000, billing: "month", percent: 41, years: 2 }).perPeriodMinor).not.toBe(base.perPeriodMinor);
    expect(earnings({ clubs: 2, priceMinor: 1000, billing: "month", percent: 40, years: 3 }).totalMinor).not.toBe(base.totalMinor);
  });
});
