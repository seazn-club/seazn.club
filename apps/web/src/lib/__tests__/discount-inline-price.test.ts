// The plain-text price of a product on sale (discount switch spec 2026-12-13, Task 3c): "$14.99 (50% off)", for the slots that hold a
// string and cannot hold the struck-through component (a card-menu label, a button label, a sentence like "Event Pass - from {price}").
//
// With no sale it is `formatMinor`'s text, character for character, so every one of those slots reads exactly as it did before the
// switch existed. With a sale it is the buyer's price (Stripe's half-up rule, via `shownPrice`) and the dictionary's own "N% off".
// Every expected figure is a literal worked by hand in `_pass-sale-literals.ts`, never computed here.
import { describe, expect, it } from "vitest";
import { inlineSalePrice } from "@/lib/discount-inline-price";
import { PASS_FLOOR_SALE } from "@/lib/__tests__/_pass-sale-literals";
import { lowestPassRung } from "@/lib/pass-ladder";
import { SUPPORTED_CURRENCIES, type Currency } from "@/lib/currency";
import type { Dict } from "@/lib/i18n-constants";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

const EN = uiEn as unknown as Dict;
const floorMinor = (currency: Currency) => lowestPassRung(currency).amountMinor;

describe("inlineSalePrice", () => {
  it("with no sale it is the list price's own text, in every currency (the empty case)", () => {
    const expected: Record<Currency, string> = { usd: "$29.99", eur: "€27.99", gbp: "£24.99", inr: "₹1,499" };
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      expect(inlineSalePrice({ fullMinor: floorMinor(currency), percent: null, currency, dict: EN }), currency).toBe(expected[currency]);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("with a sale it is the buyer's price and the dictionary's 'N% off', for every worked row (7 rows, each currency and the band's ends)", () => {
    let checked = 0;
    for (const row of PASS_FLOOR_SALE) {
      const text = inlineSalePrice({ fullMinor: floorMinor(row.currency), percent: row.percent, currency: row.currency, dict: EN });
      expect(text, `${row.currency} ${row.percent}%: ${row.why}`).toBe(`${row.pay} (${row.percent}% off)`);
      // The struck price is not in a plain-text slot: only the buyer's figure and the chip's words.
      expect(text, `${row.currency} ${row.percent}%: no list price`).not.toContain(row.list);
      checked++;
    }
    expect(checked).toBe(PASS_FLOOR_SALE.length);
    expect(checked).toBe(7);
  });

  it("the words are the language's own chip text, in each of the four dictionaries (four distinct lines)", () => {
    const seen = new Set<string>();
    for (const [lang, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      const chip = (dict as Record<string, string>)["discount.chip"]!.replace("{percent}", "50");
      const text = inlineSalePrice({ fullMinor: 2999, percent: 50, currency: "usd", dict: dict as unknown as Dict });
      expect(text, lang).toBe(`$14.99 (${chip})`);
      expect(text, `${lang}: no raw key or placeholder`).not.toMatch(/discount\.|\{percent\}/);
      seen.add(text);
    }
    expect(seen.size).toBe(4);
  });

  it("a percent that is not a stored percent throws rather than guessing a price (it is never read as 'no sale')", () => {
    for (const percent of [0, 4, 91, 100, 50.5, Number.NaN]) {
      expect(() => inlineSalePrice({ fullMinor: 2999, percent, currency: "usd", dict: EN }), String(percent)).toThrow(RangeError);
    }
  });

  it("the locale argument reaches the amount, the way formatMinor takes it", () => {
    expect(inlineSalePrice({ fullMinor: 2999, percent: 50, currency: "eur", dict: EN, locale: "fr" })).toContain("14,99");
    expect(inlineSalePrice({ fullMinor: 2999, percent: null, currency: "eur", dict: EN, locale: "fr" })).toContain("29,99");
  });
});
