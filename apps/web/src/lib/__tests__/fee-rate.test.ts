// The card fee rate in basis points (plan 2026-12-06 Task A2a; FP1: the 2.5% Event Pass rate cannot be an integer percent).
// Pure, no database. Every expected value below is HAND-COMPUTED from the rule the plan states (`min(fee, round(fee × bps /
// 10 000))`, today's rounding at registrations/helpers.ts `applicationFeeCents`), never read back from the module under test.
// Another sport: N/A, the fee is per entry and has no sport input.
import { describe, expect, it } from "vitest";
import { applicationFeeMinor, bpsToLegacyPercent, feeNumber, formatFeePercent, percentToBps } from "@/lib/fee-rate";

describe("applicationFeeMinor: the platform's cut of one card charge, in minor units", () => {
  // [fee in minor units, rate in bps, the cut] — each worked by hand in its comment.
  const CASES: [number, number, number][] = [
    [1250, 250, 31], // 1250 × 250 / 10 000 = 31.25 → 31
    [1250, 300, 38], // 1250 × 300 / 10 000 = 37.5 → 38 (Math.round: half up)
    [1999, 250, 50], // 49.975 → 50
    [1999, 500, 100], // 99.95 → 100
    [500, 300, 15], // 15 exactly
    [0, 250, 0], // a zero charge takes nothing
    [1000, 10_000, 1000], // 100% is the whole fee
  ];

  it("charges round(fee × bps / 10 000) on every case of the table", () => {
    let checked = 0;
    for (const [fee, bps, cut] of CASES) {
      expect(applicationFeeMinor(fee, bps), `${fee} at ${bps} bps`).toBe(cut);
      checked++;
    }
    expect(checked, "anti-vacuity: the table was walked").toBe(CASES.length);
  });

  it("2.5% is not 2%: a 1999 charge takes 50 at 250 bps, against the integer-percent 2% cut of 40", () => {
    // The integer-percent column could only say 2 or 3 for the pass; the old formula at 2% (applicationFeeCents(1999, 2) =
    // round(39.98)) is 40. The bps rate must land between, at 50.
    expect(applicationFeeMinor(1999, 250)).toBe(50);
    expect(applicationFeeMinor(1999, percentToBps(2))).toBe(40);
  });

  it("never takes more than the fee itself, whatever the rate says", () => {
    expect(applicationFeeMinor(1000, 15_000)).toBe(1000);
    expect(applicationFeeMinor(999, 10_100)).toBe(999);
  });

  it("refuses an input that is not a whole, non-negative number (a guard, not a comment)", () => {
    const bad: [number, number][] = [[12.5, 250], [-1, 250], [1250, 2.5], [1250, -250], [Number.NaN, 250], [1250, Number.POSITIVE_INFINITY]];
    for (const [fee, bps] of bad) expect(() => applicationFeeMinor(fee, bps), `${fee} at ${bps}`).toThrow(RangeError);
  });
});

describe("feeNumber: the rate as a bare, locale-neutral number (help tokens, copy interpolation)", () => {
  it("prints 250 as 2.5, and whole percents without a decimal", () => {
    const CASES: [number, string][] = [[250, "2.5"], [300, "3"], [500, "5"], [125, "1.25"], [100, "1"], [7, "0.07"]];
    for (const [bps, text] of CASES) expect(feeNumber(bps), `${bps} bps`).toBe(text);
  });

  it("refuses a fractional or negative bps value", () => {
    for (const bps of [2.5, -1, Number.NaN]) expect(() => feeNumber(bps), String(bps)).toThrow(RangeError);
  });
});

describe("formatFeePercent: the rate as a person reads it, in their locale", () => {
  it("writes the French rate with a decimal comma, and the English one with a point", () => {
    expect(formatFeePercent(250, "fr")).toMatch(/^2,5\s?%$/u);
    expect(formatFeePercent(250, "en")).toBe("2.5%");
  });

  it("covers every locale the app ships, each naming 2.5 and never 25 or 0.025", () => {
    const LOCALES = ["en", "es", "fr", "nl"];
    let checked = 0;
    for (const locale of LOCALES) {
      const text = formatFeePercent(250, locale);
      expect(text, locale).toMatch(/^2[.,]5\s?%$/u);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });

  it("drops the decimals of a whole percent", () => {
    expect(formatFeePercent(300, "en")).toBe("3%");
    expect(formatFeePercent(500, "nl")).toBe("5%");
  });
});

describe("percentToBps and bpsToLegacyPercent: the two directions between the columns", () => {
  it("reads a legacy percent as hundreds of basis points", () => {
    expect(percentToBps(2)).toBe(200);
    expect(percentToBps(5)).toBe(500);
    expect(percentToBps(2.5)).toBe(250);
  });

  it("writes the legacy percent ROUNDED DOWN, so a rollback to the old app never charges more than the bps rate", () => {
    // [bps, the integer percent the dual-write stores]
    const CASES: [number, number][] = [[250, 2], [300, 3], [500, 5], [299, 2], [100, 1]];
    for (const [bps, pct] of CASES) expect(bpsToLegacyPercent(bps), `${bps} bps`).toBe(pct);
  });

  it("refuses a value that is not a whole, non-negative number of bps, and a percent that is not finite", () => {
    for (const bps of [2.5, -100, Number.NaN]) expect(() => bpsToLegacyPercent(bps), String(bps)).toThrow(RangeError);
    for (const pct of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => percentToBps(pct), String(pct)).toThrow(RangeError);
  });
});
