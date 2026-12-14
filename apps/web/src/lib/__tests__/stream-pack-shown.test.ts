// What a Seazn credit-pack tile SHOWS while the `stream_credit_packs` sale is on (discount switch Task 3b): the pack's list price, the
// price the buyer pays after the sale, and the per-match line over what they pay.
//
// Every expected figure is a LITERAL. The list prices are the owner's ruling (`_owner-prices.ts`); the sale figures are hand-worked
// from the rule in the global constraints (discount = round-half-up(price x percent / 100) in the minor unit, the buyer pays the rest;
// Task 0 measured Stripe doing exactly that), and the per-match figure is the sale price over the pack's credits, rounded to the minor
// unit as `streamPackPerMatchMinor` rounds the list one. None of it is recomputed with the code under test.
import { describe, expect, it } from "vitest";
import { shownStreamPack } from "@/lib/stream-pack-shown";
import { STREAM_CREDIT_PACKS, streamPack, streamPackPerMatchMinor } from "@/lib/stream-credit-packs";
import { OWNER_CURRENCIES, OWNER_PACK_PRICES } from "@/lib/__tests__/_owner-prices";
import { PACK_SALE_AT_50 } from "@/lib/__tests__/_stream-pack-sale-literals";

describe("shownStreamPack at 50 percent: every pack in every currency (hand-worked literals)", () => {
  it.each(PACK_SALE_AT_50.map((r) => [r.size, r.currency, r.pay, r.perMatch, r.why] as const))("pack %i in %s pays %i and shows %i a match (%s)", (size, currency, pay, perMatch) => {
    const pack = streamPack(size)!;
    expect(shownStreamPack(pack, currency, 50)).toEqual({
      fullMinor: OWNER_PACK_PRICES[size][currency],
      payMinor: pay,
      perMatchMinor: perMatch,
      percent: 50,
    });
  });

  it("covers the whole catalogue: every pack and every currency of the owner's price kit has a row (zero would be a vacuous pass)", () => {
    expect(PACK_SALE_AT_50.length).toBe(STREAM_CREDIT_PACKS.length * OWNER_CURRENCIES.length);
    const seen = new Set(PACK_SALE_AT_50.map((r) => `${r.size}/${r.currency}`));
    expect(seen.size, "no row repeated").toBe(PACK_SALE_AT_50.length);
    for (const pack of STREAM_CREDIT_PACKS) for (const currency of OWNER_CURRENCIES) expect(seen.has(`${pack.size}/${currency}`), `${pack.size}/${currency}`).toBe(true);
  });
});

describe("shownStreamPack at the edges of the band and at a non-half percent", () => {
  // The 5-pack in gbp (749p) at the percents the switch can hold: [percent, pay, per match]
  const ROWS: readonly [number, number, number][] = [
    [5, 712, 142], // 37.45 off rounds to 37; 142.4 a match
    [30, 524, 105], // 224.7 off rounds to 225; 104.8 a match
    [90, 75, 15], // 674.1 off rounds to 674; 15 a match
  ];
  it.each(ROWS)("749p at %i percent pays %i and shows %i a match", (percent, pay, perMatch) => {
    const got = shownStreamPack(streamPack(5)!, "gbp", percent)!;
    expect(got.payMinor).toBe(pay);
    expect(got.perMatchMinor).toBe(perMatch);
    expect(got.fullMinor, "the list price is not touched").toBe(749);
  });
  it("checked every row", () => {
    expect(ROWS.length).toBe(3);
  });
});

describe("shownStreamPack with no sale (the empty case)", () => {
  it("is the list price and the list per-match line, for every pack and currency, and agrees with streamPackPerMatchMinor", () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      for (const currency of OWNER_CURRENCIES) {
        const got = shownStreamPack(pack, currency, null)!;
        expect(got.percent, `${pack.size}/${currency}`).toBeNull();
        expect(got.payMinor, `${pack.size}/${currency}`).toBe(OWNER_PACK_PRICES[pack.size][currency]);
        expect(got.fullMinor, `${pack.size}/${currency}`).toBe(got.payMinor);
        // The one drift guard between the sale's per-match rounding and the list's: with no sale they are the same function.
        expect(got.perMatchMinor, `${pack.size}/${currency}`).toBe(streamPackPerMatchMinor(pack, currency));
        // ...and both are the hand-worked list figure.
        expect(got.perMatchMinor, `${pack.size}/${currency}`).toBe(PACK_SALE_AT_50.find((r) => r.size === pack.size && r.currency === currency)!.listPerMatch);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("the list per-match figures of the brief: the 5-pack in gbp is 150p a match (so 75p at 50% is a real saving)", () => {
    expect(shownStreamPack(streamPack(5)!, "gbp", null)!.perMatchMinor).toBe(150);
  });
});

describe("shownStreamPack for a currency the pack has no price in", () => {
  it("quotes nothing (undefined), with or without a sale, and does not throw", () => {
    let checked = 0;
    for (const pack of STREAM_CREDIT_PACKS) {
      for (const currency of ["jpy", "cad", "", "GBP"]) {
        expect(shownStreamPack(pack, currency, null), `${pack.size}/${currency} no sale`).toBeUndefined();
        expect(shownStreamPack(pack, currency, 50), `${pack.size}/${currency} on sale`).toBeUndefined();
        checked++;
      }
    }
    expect(checked).toBe(STREAM_CREDIT_PACKS.length * 4);
  });
});

describe("shownStreamPack refuses a percent that is not a stored one", () => {
  it("a percent outside the band throws, as shownPrice does: it is never read as 'no sale' or as a free pack", () => {
    for (const percent of [0, 4, 91, 100, 50.5, Number.NaN]) {
      expect(() => shownStreamPack(streamPack(5)!, "gbp", percent), String(percent)).toThrow(RangeError);
    }
  });
});
