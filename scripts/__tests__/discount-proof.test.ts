// Unit coverage for scripts/lib/discount-proof-core.ts, the pure half of the Task 0 Stripe sandbox
// proof (scripts/discount-proof.ts). The network half is exercised by RUNNING the script; what is
// worth pinning here is every decision the script makes from what Stripe answers:
//
//   assertSandboxKey   — the one thing standing between this script and a live account.
//   classifyInvoices   — turns a clock's invoice list into the three counts the verdict reads.
//   judgeCase          — the verdict. "exactly ONE discounted paid invoice" is the whole claim.
//   judgeInvoices      — the same verdict read off the ordered invoices, which also pins WHICH invoice is the
//                        discounted one (the first paid) and that the renewal is a full-price payment.
//   halfUpDiscount     — the rulebook side of the rounding table (the plan's Global Constraints:
//                        round-half-up(price × percent / 100) in the minor unit).
//
// Every expected value below is a hand-worked literal, never a call back into the code under test.
// The PROOF_CURRENCIES parity with lib/currency.ts is NOT here: scripts/__tests__ runs from the repo
// root with no `@/` alias, so that guard lives in apps/web/src/__tests__/discount-proof-drift.test.ts.
import { describe, expect, it } from "vitest";
import {
  assertSandboxKey,
  classifyInvoices,
  formatRoundingTable,
  halfUpDiscount,
  judgeCase,
  judgeInvoices,
  keyTail,
  PROOF_CASES,
  PROOF_CURRENCIES,
  type RoundingRow,
} from "../lib/discount-proof-core.ts";

describe("PROOF_CASES", () => {
  it("is exactly the four cases the plan names, in order", () => {
    expect(PROOF_CASES).toEqual([
      { name: "monthly+trial", interval: "monthly", trial: true },
      { name: "annual+trial", interval: "annual", trial: true },
      { name: "monthly no-trial", interval: "monthly", trial: false },
      { name: "annual no-trial", interval: "annual", trial: false },
    ]);
    expect(PROOF_CASES.map((c) => c.name)).toEqual([
      "monthly+trial",
      "annual+trial",
      "monthly no-trial",
      "annual no-trial",
    ]);
  });

  it("covers both intervals with and without a trial (2 x 2, nothing doubled)", () => {
    const cells = new Set(PROOF_CASES.map((c) => `${c.interval}/${c.trial}`));
    expect(cells.size).toBe(4);
    expect([...cells].sort()).toEqual(["annual/false", "annual/true", "monthly/false", "monthly/true"]);
  });
});

describe("PROOF_CURRENCIES", () => {
  it("is the four currencies the platform quotes, as a literal list", () => {
    expect([...PROOF_CURRENCIES]).toEqual(["usd", "eur", "gbp", "inr"]);
  });
});

describe("classifyInvoices", () => {
  it("counts the one-discounted-one-undiscounted-one-trial shape", () => {
    expect(
      classifyInvoices([
        { amount_paid: 0, discountMinor: 0 },
        { amount_paid: 749, discountMinor: 750 },
        { amount_paid: 1499, discountMinor: 0 },
      ]),
    ).toEqual({ discountedPaid: 1, zeroDiscountPaid: 1, zeroValue: 1 });
  });

  it("counts two discounted paid invoices as two (the first failure shape)", () => {
    expect(
      classifyInvoices([
        { amount_paid: 749, discountMinor: 750 },
        { amount_paid: 749, discountMinor: 750 },
        { amount_paid: 1499, discountMinor: 0 },
      ]),
    ).toEqual({ discountedPaid: 2, zeroDiscountPaid: 1, zeroValue: 0 });
  });

  it("counts none when no invoice was discounted (the second failure shape)", () => {
    expect(
      classifyInvoices([
        { amount_paid: 1499, discountMinor: 0 },
        { amount_paid: 1499, discountMinor: 0 },
      ]),
    ).toEqual({ discountedPaid: 0, zeroDiscountPaid: 2, zeroValue: 0 });
  });

  it("answers all zeros for the empty list (the empty case, stated first)", () => {
    expect(classifyInvoices([])).toEqual({ discountedPaid: 0, zeroDiscountPaid: 0, zeroValue: 0 });
  });

  it("does not count an unpaid invoice that carries a discount as discounted-paid", () => {
    // A fully discounted or trial invoice has amount_paid 0: nothing was paid, so it is zero-value
    // whatever its discount line says. Only money that moved can be a "discounted paid" invoice.
    expect(classifyInvoices([{ amount_paid: 0, discountMinor: 1499 }])).toEqual({
      discountedPaid: 0,
      zeroDiscountPaid: 0,
      zeroValue: 1,
    });
  });

  it("refuses an amount that cannot exist rather than counting it somewhere", () => {
    // "cannot happen" owes a guard and a test that reaches it (TEST-STRATEGY.md).
    expect(() => classifyInvoices([{ amount_paid: -1, discountMinor: 0 }])).toThrow(/amount_paid/);
    expect(() => classifyInvoices([{ amount_paid: 10, discountMinor: -5 }])).toThrow(/discountMinor/);
    expect(() => classifyInvoices([{ amount_paid: 10.5, discountMinor: 0 }])).toThrow(/amount_paid/);
    expect(() => classifyInvoices([{ amount_paid: Number.NaN, discountMinor: 0 }])).toThrow(/amount_paid/);
  });
});

describe("judgeCase", () => {
  it("passes on exactly one discounted paid invoice plus an undiscounted paid renewal", () => {
    expect(judgeCase({ discountedPaid: 1, zeroDiscountPaid: 1, zeroValue: 0 })).toEqual({ ok: true, reason: "" });
    // The trial shape adds a zero-value invoice and still passes.
    expect(judgeCase({ discountedPaid: 1, zeroDiscountPaid: 1, zeroValue: 1 }).ok).toBe(true);
    // More than one undiscounted renewal is fine; only the discounted count is exact.
    expect(judgeCase({ discountedPaid: 1, zeroDiscountPaid: 2, zeroValue: 0 }).ok).toBe(true);
  });

  it("fails when TWO paid invoices were discounted (the coupon outlived its month)", () => {
    const verdict = judgeCase({ discountedPaid: 2, zeroDiscountPaid: 1, zeroValue: 0 });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/2 paid invoices/);
  });

  it("fails when NO paid invoice was discounted (the coupon never applied)", () => {
    const verdict = judgeCase({ discountedPaid: 0, zeroDiscountPaid: 2, zeroValue: 0 });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/no paid invoice carried the discount/);
  });

  it("fails when no undiscounted renewal was seen (the clock never reached it: vacuous, not a pass)", () => {
    const verdict = judgeCase({ discountedPaid: 1, zeroDiscountPaid: 0, zeroValue: 1 });
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/renewal/);
  });

  it("fails the empty classification", () => {
    expect(judgeCase({ discountedPaid: 0, zeroDiscountPaid: 0, zeroValue: 0 }).ok).toBe(false);
  });
});

describe("judgeInvoices", () => {
  // Oldest first, the order the script sorts them into. The shapes are Stripe's own, hand-worked: a Pro monthly
  // list price is 1499, so a 50% first invoice shows 750 off and 749 paid.
  const trial = { amount_paid: 0, discountMinor: 0, subtotal: 0 };
  const first = { amount_paid: 749, discountMinor: 750, subtotal: 1499 };
  const renewal = { amount_paid: 1499, discountMinor: 0, subtotal: 1499 };

  it("passes: first paid invoice discounted, a later paid invoice at full price (with and without a trial invoice)", () => {
    expect(judgeInvoices([first, renewal])).toEqual({ ok: true, reason: "" });
    expect(judgeInvoices([trial, first, renewal])).toEqual({ ok: true, reason: "" });
  });

  it("fails when the discount sits on a LATER paid invoice (reversed order): the counts alone cannot see this", () => {
    // One discounted, one undiscounted: judgeCase(classifyInvoices(...)) passes this. The order is the defect.
    const verdict = judgeInvoices([renewal, first]);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/first paid invoice/);
  });

  it("fails when the later paid invoice is only partly discounted off the list price", () => {
    // Paid 1000 of a 1499 subtotal with NO discount line (a credit balance, say): not the full-price renewal.
    const partial = { amount_paid: 1000, discountMinor: 0, subtotal: 1499 };
    const verdict = judgeInvoices([first, partial]);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/full-price renewal/);
  });

  it("fails when the renewal itself carries a discount line (two discounted paid invoices)", () => {
    const discountedRenewal = { amount_paid: 1000, discountMinor: 499, subtotal: 1499 };
    const verdict = judgeInvoices([first, discountedRenewal]);
    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toMatch(/2 paid invoices/);
  });

  it("fails with no discounted invoice, with no renewal, and with no invoices at all", () => {
    expect(judgeInvoices([renewal, renewal]).ok).toBe(false);
    expect(judgeInvoices([trial, first]).ok).toBe(false);
    expect(judgeInvoices([]).ok).toBe(false);
  });

  it("passes with a second full-price renewal after the first", () => {
    expect(judgeInvoices([first, renewal, renewal]).ok).toBe(true);
  });
});

describe("assertSandboxKey", () => {
  const accepted = ["sk_test_x", "rk_test_x"];
  const refused: (string | undefined)[] = ["sk_live_x", "rk_live_x", "", undefined, "pk_test_x", " sk_test_x"];

  it("accepts a test secret key and a test restricted key", () => {
    for (const key of accepted) expect(() => assertSandboxKey(key), key).not.toThrow();
    expect(accepted.length).toBe(2);
  });

  it("refuses a live key, a live restricted key, an empty key, a missing key and a non-secret test key", () => {
    for (const key of refused) expect(() => assertSandboxKey(key), String(key)).toThrow();
    expect(refused.length).toBe(6);
  });

  it("never puts the key itself in its refusal message", () => {
    const secret = "sk_live_SUPERSECRETVALUE1234";
    let message = "";
    try {
      assertSandboxKey(secret);
    } catch (err) {
      message = err instanceof Error ? err.message : String(err);
    }
    expect(message).not.toBe("");
    expect(message).not.toContain("SUPERSECRETVALUE");
    expect(message).not.toContain(secret);
  });
});

describe("keyTail", () => {
  it("shows only the last 4 characters", () => {
    expect(keyTail("sk_test_abcdefgh1234")).toBe("1234");
    expect(keyTail("sk_test_abcdefgh1234")).not.toContain("abcdefgh");
  });

  it("shows nothing for a key too short to hide anything", () => {
    expect(keyTail("abcd")).toBe("");
    expect(keyTail(undefined)).toBe("");
  });
});

describe("halfUpDiscount", () => {
  // Worked by hand: list x percent / 100, then round half up (a .5 goes UP).
  const cases: [list: number, percent: number, expected: number][] = [
    [1499, 50, 750], //  749.5  -> 750
    [749, 50, 375], //   374.5  -> 375 (the .5 on an EVEN floor: half-up and half-even and floor differ here)
    [179, 50, 90], //     89.5  -> 90
    [899, 50, 450], //   449.5  -> 450
    [1499, 33, 495], //  494.67 -> 495
    [2999, 33, 990], //  989.67 -> 990
    [9900, 33, 3267], // exact
    [10, 33, 3], //        3.3  -> 3 (below the half: rounds DOWN)
    [0, 50, 0],
  ];

  it("rounds a .5 up and anything below .5 down, across the worked table", () => {
    for (const [list, percent, expected] of cases) {
      expect(halfUpDiscount(list, percent), `${list} at ${percent}%`).toBe(expected);
    }
    expect(cases.length).toBe(9);
  });

  it("refuses an input that is not a whole minor-unit amount or a whole percent in 1..99", () => {
    expect(() => halfUpDiscount(-1, 50)).toThrow();
    expect(() => halfUpDiscount(10.5, 50)).toThrow();
    expect(() => halfUpDiscount(100, 0)).toThrow();
    expect(() => halfUpDiscount(100, 100)).toThrow();
    expect(() => halfUpDiscount(100, 33.5)).toThrow();
  });
});

describe("formatRoundingTable", () => {
  const row = (over: Partial<RoundingRow>): RoundingRow => ({
    currency: "gbp",
    product: "seazn_stream_pack_5",
    list: 749,
    percent: 50,
    stripeDiscount: 375,
    halfUpDiscount: 375,
    ...over,
  });

  it("prints the header, the rule and one line per row with the match column", () => {
    const lines = formatRoundingTable([row({}), row({ currency: "eur", list: 849, stripeDiscount: 424, halfUpDiscount: 425 })]).split("\n");
    expect(lines).toEqual([
      "| currency | product | list | percent | stripe discount | half-up discount | match |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| gbp | seazn_stream_pack_5 | 749 | 50 | 375 | 375 | yes |",
      "| eur | seazn_stream_pack_5 | 849 | 50 | 424 | 425 | NO |",
    ]);
  });

  it("refuses zero rows: an empty table proves nothing", () => {
    expect(() => formatRoundingTable([])).toThrow(/zero rows/);
  });
});
