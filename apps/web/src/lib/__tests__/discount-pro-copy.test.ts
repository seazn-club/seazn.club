// proFirstPaymentLine / proPriceLabel: the Pro first-payment sentences every Pro price surface prints (discount switch, Task 4).
//
// The figures are the ones STRIPE measured (Task 0: first paid invoice, half-up on the list price) applied to the seed's Pro prices, worked
// out by hand here and pasted as literals: never the output of `shownPrice`. Pure functions over a dictionary; no database. Sport: n/a.
import { describe, expect, it } from "vitest";
import { proFirstPaymentLine, proPriceLabel } from "@/lib/discount-pro-copy";
import { SUPPORTED_CURRENCIES, formatMinor, proPrice } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import { proDiscountEligible, proSalePercent } from "@/lib/discount-eligibility";
import { PRO_FIRST_PAYMENT_AT_50 } from "@/lib/__tests__/_pro-sale-literals";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";

const en = enUi as Dict;

const AT_50 = PRO_FIRST_PAYMENT_AT_50;

describe("proFirstPaymentLine", () => {
  it.each(AT_50)("%s %s at 50 percent reads: %s", (currency, interval, sentence) => {
    expect(proFirstPaymentLine({ dict: en, interval, currency, percent: 50 })).toBe(sentence);
  });

  it("covers every supported currency x both intervals (anti-vacuity: the table is the registry, not a sample)", () => {
    expect(AT_50.length).toBe(SUPPORTED_CURRENCIES.length * 2);
    expect(new Set(AT_50.map(([c]) => c))).toEqual(new Set(SUPPORTED_CURRENCIES));
  });

  it("the percent moves the first figure and never the 'then' figure (a 30 percent sale, usd monthly: 1499 takes 450 off, 1049 paid)", () => {
    expect(proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: 30 })).toBe("$10.49 for your first month, then $14.99/mo");
  });

  it("is written in the reader's language: all four locales, no raw key and no unfilled placeholder, four different sentences", () => {
    const seen = new Set<string>();
    for (const [name, dict] of Object.entries({ en: enUi, es: esUi, fr: frUi, nl: nlUi })) {
      for (const interval of ["monthly", "annual"] as const) {
        const line = proFirstPaymentLine({ dict: dict as Dict, interval, currency: "usd", percent: 50 });
        expect(line, `${name} ${interval}`).not.toMatch(/discount\.|[{}]/);
        expect(line, `${name} ${interval}`).toContain(interval === "monthly" ? "7.49" : "64.49");
        seen.add(`${name}:${interval}:${line}`);
      }
    }
    expect(seen.size).toBe(8);
    const sentences = new Set([...seen].map((s) => s.split(":").slice(2).join(":")));
    expect(sentences.size, "8 locale x interval sentences are all distinct").toBe(8);
  });

  it("refuses a percent that is not a stored one rather than print a guessed price", () => {
    for (const bad of [0, 4, 91, 100, 50.5]) {
      expect(() => proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: bad }), String(bad)).toThrow(RangeError);
    }
  });
});

describe("proPriceLabel (the one-line label the upgrade gates use)", () => {
  it("no sale: exactly today's label, '<monthly price>/mo', for every currency", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      expect(proPriceLabel({ dict: en, currency, percent: null })).toBe(`${formatMinor(proPrice("monthly", currency), currency)}/mo`);
      checked++;
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length);
  });

  it("on sale: the first-month sentence", () => {
    expect(proPriceLabel({ dict: en, currency: "usd", percent: 50 })).toBe("$7.49 for your first month, then $14.99/mo");
    expect(proPriceLabel({ dict: en, currency: "gbp", percent: 50 })).toBe("£5.49 for your first month, then £10.99/mo");
  });
});

describe("proSalePercent: the sale a viewer is SHOWN is the sale the checkout would carry", () => {
  const SALE = { percent: 50 };
  const GROUPS: [string, { trial_used_at: string | null; stripe_subscription_id: string | null } | null, number | null][] = [
    ["never had Pro", { trial_used_at: null, stripe_subscription_id: null }, 50],
    ["no group row", null, 50],
    ["trialled", { trial_used_at: "2026-11-01T00:00:00Z", stripe_subscription_id: null }, null],
    ["lapsed (subscription id only)", { trial_used_at: null, stripe_subscription_id: "sub_old" }, null],
    ["trialled and subscribed", { trial_used_at: "2026-11-01T00:00:00Z", stripe_subscription_id: "sub_old" }, null],
  ];

  it.each(GROUPS)("sale on, %s: %j shows %j", (_name, group, shown) => {
    expect(proSalePercent(SALE, group)).toBe(shown);
  });

  it("no sale (off, absent, or an unreadable setting): nothing is shown to anyone, eligible or not", () => {
    for (const sale of [null, undefined]) {
      for (const [, group] of GROUPS) expect(proSalePercent(sale, group)).toBeNull();
    }
  });

  it("agrees with the checkout's predicate for every group shape: a sale is shown exactly when proDiscountEligible says the checkout carries it", () => {
    let checked = 0;
    for (const [name, group] of GROUPS) {
      expect(proSalePercent(SALE, group) !== null, name).toBe(proDiscountEligible(group));
      checked++;
    }
    expect(checked).toBe(GROUPS.length);
    // and what is shown is the shown-price function's input, so the figure printed is the one shownPrice computes
    expect(shownPrice(1499, proSalePercent(SALE, GROUPS[0]![1])).payMinor).toBe(749);
  });
});
