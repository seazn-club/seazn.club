// proFirstPaymentLine / proPriceLabel: the Pro first-payment sentences every Pro price surface prints (discount switch, Task 4).
//
// The figures are the ones STRIPE measured (Task 0: first paid invoice, half-up on the list price) applied to the seed's Pro prices, worked
// out by hand here and pasted as literals: never the output of `shownPrice`. Pure functions over a dictionary; no database. Sport: n/a.
import { describe, expect, it } from "vitest";
import { proAfterTrialLine, proFirstPaymentLine, proPriceLabel } from "@/lib/discount-pro-copy";
import { SUPPORTED_CURRENCIES, formatMinor, proPrice } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import { proDiscountEligible, proSalePercent } from "@/lib/discount-eligibility";
import { DISCOUNT_MONTHS_MAX, DISCOUNT_MONTHS_MIN } from "@/lib/discount-products";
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
    expect(proFirstPaymentLine({ dict: en, interval, currency, percent: 50, months: 1 })).toBe(sentence);
  });

  it("covers every supported currency x both intervals (anti-vacuity: the table is the registry, not a sample)", () => {
    expect(AT_50.length).toBe(SUPPORTED_CURRENCIES.length * 2);
    expect(new Set(AT_50.map(([c]) => c))).toEqual(new Set(SUPPORTED_CURRENCIES));
  });

  it("the percent moves the first figure and never the 'then' figure (a 30 percent sale, usd monthly: 1499 takes 450 off, 1049 paid)", () => {
    expect(proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: 30, months: 1 })).toBe("$10.49 for your first month, then $14.99/mo");
  });

  it("is written in the reader's language: all four locales, no raw key and no unfilled placeholder, four different sentences", () => {
    const seen = new Set<string>();
    for (const [name, dict] of Object.entries({ en: enUi, es: esUi, fr: frUi, nl: nlUi })) {
      for (const interval of ["monthly", "annual"] as const) {
        const line = proFirstPaymentLine({ dict: dict as Dict, interval, currency: "usd", percent: 50, months: 1 });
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
      expect(() => proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: bad, months: 1 }), String(bad)).toThrow(RangeError);
    }
  });
});

// The Pro sale's length (plan-billing-redesign PR 6, Task 3): staff set `months` (1 to 12) and every buyer surface says it.
// Monthly with N = 1 is today's sentence byte for byte; monthly with N > 1 names the count; annual is "your first year" whatever N is
// (a yearly invoice is one payment, and the coupon covers the first twelve months). The FIGURES come from `shownPrice` of the seed price
// (the independent authority: a discount of half-up price x percent / 100), the WORDS from the dictionary template, so neither is typed
// from the output of the function under test; one usd literal is pasted by hand as the cross-check.
describe("proFirstPaymentLine with the sale's months", () => {
  const WORDS = {
    monthly: "discount.proFirstMonth",
    monthlyMany: "discount.proFirstMonths",
    annual: "discount.proFirstYear",
  } as const;
  const fill = (dict: Dict, key: string, vars: Record<string, string>) =>
    Object.entries(vars).reduce((text, [k, v]) => text.replaceAll(`{${k}}`, v), dict[key] as string);
  const figures = (interval: "monthly" | "annual", currency: (typeof SUPPORTED_CURRENCIES)[number]) => {
    const shown = shownPrice(proPrice(interval, currency), 50);
    return { first: formatMinor(shown.payMinor, currency), then: formatMinor(shown.fullMinor, currency) };
  };

  it("months 1 and months 3, monthly and annual, in every currency, read the dictionary's template over the measured figures", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const months of [1, 3]) {
        const monthly = figures("monthly", currency);
        expect(proFirstPaymentLine({ dict: en, interval: "monthly", currency, percent: 50, months }), `${currency} monthly x${months}`).toBe(
          months === 1 ? fill(en, WORDS.monthly, monthly) : fill(en, WORDS.monthlyMany, { ...monthly, n: String(months) }),
        );
        // annual is the first year for ANY N: the same sentence at 1 and at 3
        expect(proFirstPaymentLine({ dict: en, interval: "annual", currency, percent: 50, months }), `${currency} annual x${months}`).toBe(
          fill(en, WORDS.annual, figures("annual", currency)),
        );
        checked += 2;
      }
    }
    expect(checked, "currency x months x interval cells checked").toBe(SUPPORTED_CURRENCIES.length * 2 * 2);
  });

  it("the plural sentence, pasted by hand: usd at 50 percent for three months", () => {
    expect(proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: 50, months: 3 })).toBe(
      "$7.49 for your first 3 monthly payments, then $14.99/mo",
    );
    expect(proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: 50, months: 12 })).toBe(
      "$7.49 for your first 12 monthly payments, then $14.99/mo",
    );
  });

  it("every first-payment sentence in all four locales keeps {then}: the return to the list price is stated at N=1, N>1 and yearly (F3)", () => {
    let checked = 0;
    for (const [name, dict] of Object.entries({ en: enUi, es: esUi, fr: frUi, nl: nlUi })) {
      for (const key of Object.values(WORDS)) {
        const value = (dict as Dict)[key] as string;
        expect(value, `${name} ${key} states the return to the list price`).toContain("{then}");
        expect(value, `${name} ${key} states the first payment`).toContain("{first}");
        checked++;
      }
      // the plural names the count: its placeholder is present, and the singular and yearly sentences have none (they say month / year)
      expect((dict as Dict)[WORDS.monthlyMany], `${name} plural quotes the month count`).toContain("{n}");
      expect((dict as Dict)[WORDS.monthly], `${name} singular has no count`).not.toContain("{n}");
    }
    expect(checked).toBe(4 * 3);
  });

  it("is written in each language: the plural carries the count and both figures, no raw key, no unfilled placeholder, four different sentences", () => {
    const seen = new Set<string>();
    for (const [name, dict] of Object.entries({ en: enUi, es: esUi, fr: frUi, nl: nlUi })) {
      const line = proFirstPaymentLine({ dict: dict as Dict, interval: "monthly", currency: "usd", percent: 50, months: 3 });
      expect(line, name).not.toMatch(/discount\.|[{}]/);
      expect(line, `${name} quotes the month count`).toMatch(/\b3\b/);
      expect(line, `${name} first figure`).toContain("7.49");
      expect(line, `${name} list-price figure`).toContain("14.99");
      seen.add(line);
    }
    expect(seen.size).toBe(4);
  });

  it("the trial line: N=1 keeps its text, N>1 names the yearly and the monthly case with the count (all four languages)", () => {
    let checked = 0;
    for (const [name, dict] of Object.entries({ en: enUi, es: esUi, fr: frUi, nl: nlUi })) {
      expect(proAfterTrialLine({ dict: dict as Dict, months: 1 }), `${name} N=1`).toBe((dict as Dict)["discount.afterTrial"]);
      const many = proAfterTrialLine({ dict: dict as Dict, months: 3 });
      expect(many, `${name} N=3 is the plural line`).toBe(((dict as Dict)["discount.afterTrialMonths"] as string).replace("{n}", "3"));
      expect(many, `${name} N=3 quotes the count`).toMatch(/\b3\b/);
      expect(many, `${name} N=3 has no placeholder left`).not.toMatch(/[{}]/);
      checked++;
    }
    expect(checked).toBe(4);
    expect(proAfterTrialLine({ dict: en, months: 3 })).toBe(
      "The discount applies after your trial: to your first year if you pay yearly, or to your first 3 monthly payments.",
    );
  });

  it("refuses a months that is not a stored one (the sale's length is 1 to 12 whole months) rather than print a guessed count", () => {
    for (const bad of [0, DISCOUNT_MONTHS_MIN - 1, DISCOUNT_MONTHS_MAX + 1, 1.5, Number.NaN]) {
      expect(() => proFirstPaymentLine({ dict: en, interval: "monthly", currency: "usd", percent: 50, months: bad }), String(bad)).toThrow(RangeError);
      expect(() => proAfterTrialLine({ dict: en, months: bad }), `trial line ${bad}`).toThrow(RangeError);
    }
  });
});

describe("proPriceLabel (the one-line label the upgrade gates use)", () => {
  it("no sale: exactly today's label, '<monthly price>/mo', for every currency", () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      expect(proPriceLabel({ dict: en, currency, percent: null, months: 1 })).toBe(`${formatMinor(proPrice("monthly", currency), currency)}/mo`);
      checked++;
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length);
  });

  it("on sale: the first-month sentence", () => {
    expect(proPriceLabel({ dict: en, currency: "usd", percent: 50, months: 1 })).toBe("$7.49 for your first month, then $14.99/mo");
    expect(proPriceLabel({ dict: en, currency: "gbp", percent: 50, months: 1 })).toBe("£5.49 for your first month, then £10.99/mo");
  });

  it("on sale for several months: the plural sentence; with no sale the months change nothing (the list label)", () => {
    expect(proPriceLabel({ dict: en, currency: "usd", percent: 50, months: 3 })).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    expect(proPriceLabel({ dict: en, currency: "usd", percent: null, months: 3 })).toBe("$14.99/mo");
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
