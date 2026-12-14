// What an included Seazn credit is WORTH, for the lines on /pricing that say "20 Seazn credits / month, worth $29.99" (Task 7b, owner
// 2026-12-14). The value is a count times the cheapest per-credit price of a credit pack someone can buy, at LIST price, in the
// viewer's currency, rounded half-up to that currency's minor unit; in rupees, to the whole rupee and DOWN (owner ruling 2026-12-14: the rest
// of the page prices INR in whole rupees, and a worth never claims a rupee the plan does not hand over).
//
// Every expectation here is worked from the pack catalogue (`STREAM_CREDIT_PACKS`, the table the checkout charges), by a different
// route than the function takes: the test compares per-credit rates as floats and rounds with `Math.round`; the function compares by
// cross-multiplication and rounds on integers. They agree on the table; the fabricated tables below are where they could part.
import { afterEach, describe, expect, it, vi } from "vitest";

// The on-sale registry, mutable so a test can switch a pack off. The REAL `onSale` reads it through `streamPacksOnSale`.
const sale = vi.hoisted(() => ({ event_pass: true, stream_pack_1: true, stream_pack_5: true, stream_pack_20: true, credits_10: true, credits_25: true, credits_50: true, credits_100: true, seazn_hosted: true }));
vi.mock("@/config/on-sale.json", () => ({ default: sale }));

import { creditWorthMinor } from "../stream-credit-worth";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor, type StreamCreditPack } from "../stream-credit-packs";
import { SUPPORTED_CURRENCIES } from "../currency";

afterEach(() => {
  sale.stream_pack_1 = true;
  sale.stream_pack_5 = true;
  sale.stream_pack_20 = true;
});

/** The cheapest per-credit rate of `packs` in `currency`, as a float: the route the function does NOT take. */
function bestRate(packs: readonly StreamCreditPack[], currency: string): number | null {
  const rates = packs.flatMap((p) => {
    const a = streamPackAmountMinor(p, currency);
    return a === undefined ? [] : [a / p.credits];
  });
  return rates.length === 0 ? null : Math.min(...rates);
}

/** What `n` credits at `rate` (minor units per credit) are worth, by the route the function does NOT take: float arithmetic, `Math.round` for
 *  every currency but the rupee, `Math.floor` to a whole rupee for it. */
const expectedWorth = (n: number, rate: number, currency: string): number =>
  currency === "inr" ? Math.floor((n * rate) / 100) * 100 : Math.round(n * rate);

/** A pack of `credits` credits priced `amount` in every currency the catalogue sells in (gbp too). */
const pack = (credits: number, amount: number): StreamCreditPack => ({
  ...STREAM_CREDIT_PACKS[0]!,
  size: credits as StreamCreditPack["size"],
  credits,
  gbpPence: amount,
  options: { eur: amount, usd: amount, inr: amount },
});

describe("creditWorthMinor: the catalogue, in every currency the platform sells in", () => {
  // The counts the owner named (Community 5, the pass 10, Pro 20) and the two ends: one credit, and a count between two packs' sizes.
  const COUNTS = [1, 5, 10, 20, 37];

  it("is the count times the largest pack's per-credit price, for every currency and count (checked is printed)", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      const rate = bestRate(STREAM_CREDIT_PACKS, currency);
      expect(rate, `premise: ${currency} has a pack price`).not.toBeNull();
      for (const n of COUNTS) {
        expect(creditWorthMinor(n, currency), `${n} credits in ${currency}`).toBe(expectedWorth(n, rate!, currency));
        checked += 1;
      }
    }
    console.log(`worth cells checked=${checked}`);
    expect(checked, "anti-vacuity: every currency x every count").toBe(SUPPORTED_CURRENCIES.length * COUNTS.length);
  });

  it("is the 20-pack's rate and not the 5-pack's price: 5 credits in USD is worth 5 x 20-pack / 20, not the 5-pack", () => {
    const five = STREAM_CREDIT_PACKS.find((p) => p.credits === 5)!;
    const twenty = STREAM_CREDIT_PACKS.find((p) => p.credits === 20)!;
    const fivePrice = streamPackAmountMinor(five, "usd")!;
    const twentyPrice = streamPackAmountMinor(twenty, "usd")!;
    // The differential the brief asks for: the two answers are different numbers, so a function that quoted the 5-pack's price cannot pass.
    expect(Math.round((5 * twentyPrice) / 20)).not.toBe(fivePrice);
    expect(creditWorthMinor(5, "usd")).toBe(Math.round((5 * twentyPrice) / 20));
    expect(creditWorthMinor(5, "usd")).not.toBe(fivePrice);
  });

  it("rounds a half UP to the minor unit: 10 credits at 29.99 / 20 is 1499.5, which is 1500", () => {
    const twentyPrice = streamPackAmountMinor(STREAM_CREDIT_PACKS.find((p) => p.credits === 20)!, "usd")!;
    expect((10 * twentyPrice) / 20 % 1, "premise: the pass's 10 credits fall exactly on a half").toBe(0.5);
    expect(creditWorthMinor(10, "usd")).toBe(Math.floor((10 * twentyPrice) / 20) + 1);
  });
});

describe("creditWorthMinor: rupees are whole, and cut DOWN (owner, 2026-12-14)", () => {
  const COUNTS = STREAM_CREDIT_PACKS.map((p) => p.credits).concat(10, 37);

  it("is a whole number of rupees and never above the exact value, for every count; a count whose exact value has paise is cut, not rounded", () => {
    const rate = bestRate(STREAM_CREDIT_PACKS, "inr")!;
    let cut = 0;
    for (const n of COUNTS) {
      const got = creditWorthMinor(n, "inr")!;
      expect(got % 100, `${n} credits: no paise`).toBe(0);
      expect(got, `${n} credits: never overstated`).toBeLessThanOrEqual(n * rate);
      expect(got, `${n} credits: cut by less than a rupee`).toBeGreaterThan(n * rate - 100);
      if (!Number.isInteger((n * rate) / 100)) cut += 1;
    }
    console.log(`inr counts checked=${COUNTS.length} with paise cut=${cut}`);
    expect(cut, "anti-vacuity: at least one count has paise to cut").toBeGreaterThan(0);
  });

  it("differs from rounding to the nearest rupee exactly where the paise are half a rupee or more", () => {
    const rate = bestRate(STREAM_CREDIT_PACKS, "inr")!;
    // The counts where the two rules part, found from the table: floor and round differ iff the paise are >= 50.
    const parting = COUNTS.filter((n) => Math.round((n * rate) / 100) !== Math.floor((n * rate) / 100));
    expect(parting.length, "premise: the catalogue has a count that rounding would push up a rupee").toBeGreaterThan(0);
    for (const n of parting) expect(creditWorthMinor(n, "inr"), `${n} credits`).toBe(Math.floor((n * rate) / 100) * 100);
  });

  it("is null rather than 'worth ₹0' when the credits are worth under a rupee, and whole rupees on a table with an odd rate", () => {
    // 100 credits for 50 paise: one credit is half a paise's worth of a rupee -> 0 whole rupees -> nothing to say.
    expect(creditWorthMinor(1, "inr", [pack(100, 5000)]), "50 paise a credit").toBeNull();
    // ...two of them are exactly one rupee.
    expect(creditWorthMinor(2, "inr", [pack(100, 5000)])).toBe(100);
    // 3 credits for 10 rupees: one credit is 3.33 rupees -> 3; two are 6.66 -> 6; three are 10.
    expect(creditWorthMinor(1, "inr", [pack(3, 1000)])).toBe(300);
    expect(creditWorthMinor(2, "inr", [pack(3, 1000)])).toBe(600);
    expect(creditWorthMinor(3, "inr", [pack(3, 1000)])).toBe(1000);
    // Only the rupee: the same table in dollars still rounds half-up to the cent.
    expect(creditWorthMinor(1, "usd", [pack(3, 1000)])).toBe(333);
    expect(creditWorthMinor(2, "usd", [pack(3, 1000)])).toBe(667);
  });
});

describe("creditWorthMinor: the rule, on tables the catalogue does not hold", () => {
  it("rounds a half UP when the lower neighbour is even (2.5 is 3, never the half-even 2)", () => {
    // 2 credits for 5 -> 2.5 per credit; one credit is worth 2.5 -> 3. Half-to-even would say 2, and so would a floor.
    expect(creditWorthMinor(1, "usd", [pack(2, 5)])).toBe(3);
    // ...and a third of a minor unit rounds down, so the +1 is the half's, not every remainder's.
    expect(creditWorthMinor(1, "usd", [pack(3, 10)])).toBe(3);
    expect(creditWorthMinor(2, "usd", [pack(3, 10)])).toBe(7);
  });

  it("takes the LOWEST per-credit price, not the largest pack: a mid-sized pack that is cheaper per credit wins", () => {
    // 1 @ 100, 5 @ 300 (60 each), 20 @ 1400 (70 each): the 20-pack is the largest and the dearest per credit.
    const table = [pack(1, 100), pack(5, 300), pack(20, 1400)];
    expect(creditWorthMinor(10, "usd", table)).toBe(600);
    // The largest pack as the rate would say 700: the two answers differ, so the rule is "lowest per credit".
    expect(creditWorthMinor(10, "usd", table)).not.toBe(700);
    // The order of the table does not decide it.
    expect(creditWorthMinor(10, "usd", [...table].reverse())).toBe(600);
  });

  it("is null, never 0 or NaN, when there is nothing to price it by", () => {
    // A currency the catalogue carries no price for (the tiles quote none either: `streamPackAmountMinor` is undefined for it).
    expect(streamPackAmountMinor(STREAM_CREDIT_PACKS[0]!, "jpy")).toBeUndefined();
    expect(creditWorthMinor(5, "jpy")).toBeNull();
    // An empty table, and a table whose only pack has no price in this currency.
    expect(creditWorthMinor(5, "usd", [])).toBeNull();
    const noUsd = { ...pack(5, 500), options: { eur: 500, inr: 500 } } as unknown as StreamCreditPack;
    expect(creditWorthMinor(5, "usd", [noUsd])).toBeNull();
    // ...but a pack that cannot be priced is skipped, not fatal, while another can be.
    expect(creditWorthMinor(5, "usd", [noUsd, pack(5, 500)])).toBe(500);
    // A count that is not a positive whole number of credits has no worth: a free grant of 0 says nothing, and 2.5 credits is not a grant.
    for (const bad of [0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(creditWorthMinor(bad, "usd"), `count ${bad}`).toBeNull();
    // A pack with a zero or fractional price is a corrupt row, skipped rather than quoted as a free credit.
    expect(creditWorthMinor(5, "usd", [pack(5, 0)])).toBeNull();
    expect(creditWorthMinor(5, "usd", [pack(5, 99.5)])).toBeNull();
  });
});

describe("creditWorthMinor: only a pack someone can BUY sets the rate", () => {
  it("with the 20-pack switched off, the rate is the next pack's; with every pack off there is no worth", () => {
    const withTwenty = creditWorthMinor(20, "usd");
    expect(withTwenty, "premise: all three on").not.toBeNull();
    sale.stream_pack_20 = false;
    const without = creditWorthMinor(20, "usd");
    expect(without, "a pack nobody can buy sets no price").not.toBe(withTwenty);
    // Worked from the table: the best of the two packs left.
    const left = STREAM_CREDIT_PACKS.filter((p) => p.credits !== 20);
    expect(without).toBe(Math.round(20 * bestRate(left, "usd")!));
    sale.stream_pack_1 = false;
    sale.stream_pack_5 = false;
    expect(creditWorthMinor(20, "usd"), "no pack on sale: nothing to quote").toBeNull();
  });
});
