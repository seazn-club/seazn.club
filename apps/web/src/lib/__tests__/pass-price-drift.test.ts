// The pass checkout's price comparator (`lib/pass-price-drift.ts`): how a LIVE Stripe price for an Event Pass rung differs from the
// amounts `config/stripe-plans.json` quotes. Pure, no database. The route that uses it (refuse 502, no session, one page a day) is
// `pass-checkout-price-guard.test.ts`.
//
// Expected amounts come from the table read directly (`_pass-price-fixture.ts`) and from `passPrice`, the reader every page quotes
// from; never from the comparator's own reader. Every sweep prints what it checked and a count of zero fails.
// Sport: not applicable (a Stripe price).
import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { PASS_KEYS, SUPPORTED_CURRENCIES, passPrice } from "@/lib/currency";
import { passLookupKey, passPriceAmounts, passPriceDrift } from "../pass-price-drift";
import { priceHasDrifted, type PriceSpec } from "../../../../../scripts/stripe-sync.ts";
import stripePlans from "@/config/stripe-plans.json";
import { passAmounts, passSeed, tablePassPrice, type LivePassPrice } from "./_pass-price-fixture";

describe("the table the comparator reads", () => {
  it("quotes, for every rung and every supported currency, exactly what the pages quote (passPrice)", () => {
    let checked = 0;
    for (const key of PASS_KEYS) {
      const want = passPriceAmounts(key);
      for (const c of SUPPORTED_CURRENCIES) {
        const amount = c === want.currency ? want.unit_amount : want.currency_options[c];
        expect([key, c, amount], `${key} in ${c}`).toEqual([key, c, passPrice(c, key)]);
        checked++;
      }
    }
    console.info(`pass price table: ${checked} rung x currency amounts agree with passPrice`);
    expect(checked).toBe(PASS_KEYS.length * SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("carries the lookup key the sync and the table name, per rung", () => {
    for (const key of PASS_KEYS) expect(passLookupKey(key), key).toBe(passSeed(key).lookup_key);
    expect(PASS_KEYS.length).toBeGreaterThan(0);
  });

  it("refuses a rung the table does not have, never a quiet empty quote", () => {
    expect(() => passPriceAmounts("event_pass_xl" as never)).toThrow(/event_pass_xl/);
  });
});

describe("passPriceDrift", () => {
  it("a price the sync left equal to the table has no drift, for every rung", () => {
    let checked = 0;
    for (const key of PASS_KEYS) {
      expect(passPriceDrift(key, tablePassPrice(key, "price_ok")), key).toEqual([]);
      checked++;
    }
    expect(checked).toBe(PASS_KEYS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("an amount that differs in ANY one currency is reported at that currency, with both numbers", () => {
    let checked = 0;
    for (const key of PASS_KEYS) {
      for (const [currency, amount] of Object.entries(passAmounts(key))) {
        const drift = passPriceDrift(key, tablePassPrice(key, "price_drift", { [currency]: amount + 1 }));
        expect([key, currency, drift], `${key} ${currency}`).toEqual([key, currency, [{ at: currency, live: amount + 1, want: amount }]]);
        checked++;
      }
    }
    console.info(`pass price drift: ${checked} rung x currency single-amount drifts reported`);
    expect(checked).toBe(PASS_KEYS.length * SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("an amount short in one currency AND long in another reports both", () => {
    for (const key of PASS_KEYS) {
      const [first, second] = Object.keys(passAmounts(key));
      const drift = passPriceDrift(key, tablePassPrice(key, "price_two", { [first!]: 1, [second!]: 2 }));
      expect(drift.map((d) => d.at).sort(), key).toEqual([first!, second!].sort());
    }
  });

  it("a currency the live price has no option for is drift with `live: null`, never a match", () => {
    let checked = 0;
    for (const key of PASS_KEYS) {
      for (const currency of Object.keys(passSeed(key).currency_options)) {
        const live = tablePassPrice(key, "price_missing");
        delete live.currency_options[currency];
        expect(passPriceDrift(key, live), `${key} without ${currency}`).toEqual([
          { at: currency, live: null, want: passSeed(key).currency_options[currency] },
        ]);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("a price whose options were not expanded reads as every option missing", () => {
    for (const key of PASS_KEYS) {
      const live = { ...tablePassPrice(key, "price_unexpanded"), currency_options: undefined };
      const missing = passPriceDrift(key, live)
        .filter((d) => d.live === null)
        .map((d) => d.at)
        .sort();
      expect(missing, key).toEqual(Object.keys(passSeed(key).currency_options).sort());
    }
  });

  it("a flat amount that is null (a tiered or custom price) is drift, in the base currency and in an option", () => {
    for (const key of PASS_KEYS) {
      const base = passPriceDrift(key, { ...tablePassPrice(key, "price_null"), unit_amount: null });
      expect(base.map((d) => d.at), `${key} base`).toContain(passPriceAmounts(key).currency);
      const option = Object.keys(passSeed(key).currency_options)[0]!;
      const opt = passPriceDrift(key, tablePassPrice(key, "price_null_opt", { [option]: null }));
      expect(opt, `${key} ${option}`).toEqual([{ at: option, live: null, want: passSeed(key).currency_options[option] }]);
    }
  });

  it("a price whose own currency is not the table's base currency is drift", () => {
    for (const key of PASS_KEYS) {
      const drift = passPriceDrift(key, { ...tablePassPrice(key, "price_gbp"), currency: "gbp" });
      expect(drift.some((d) => d.at === "base currency" && d.live === "gbp" && d.want === passPriceAmounts(key).currency), key).toBe(true);
    }
  });

  it("another real one-off price never passes for the pass's: every currency where the amounts differ is reported", () => {
    // The guard compares a live price with ITS rung's amounts, so a price id that names a different product must read as drift. With one
    // rung sold the "other price" is another real one-off price of the table, a credit pack, read straight from the table (never through the
    // comparator's reader); the expected currencies are those where its amount differs from the pass's, worked out here from the same table.
    const key = PASS_KEYS[0]!;
    const passAmts = passAmounts(key);
    let checked = 0;
    for (const pack of stripePlans.packs) {
      const packAmts: Record<string, number> = { [stripePlans.currency]: pack.price.unit_amount, ...pack.price.currency_options };
      const swapped: LivePassPrice = {
        id: `price_${pack.key}_for_pass`,
        currency: stripePlans.currency,
        unit_amount: pack.price.unit_amount,
        currency_options: Object.fromEntries(Object.entries(packAmts).map(([c, a]) => [c, { unit_amount: a }])),
      };
      const want = Object.keys(passAmts)
        .filter((c) => packAmts[c] !== passAmts[c])
        .sort();
      expect(want.length, `premise: the ${pack.key} pack differs from the pass in at least one currency`).toBeGreaterThan(0);
      expect(
        passPriceDrift(key, swapped)
          .map((d) => d.at)
          .sort(),
        pack.key,
      ).toEqual(want);
      checked++;
    }
    console.info(`other-price swap: ${checked} credit-pack prices read as drift against ${key}`);
    expect(checked).toBe(stripePlans.packs.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a live option the table does not declare is not drift: no checkout is ever quoted in it", () => {
    // The sync leaves such an option alone (it re-mints only on a difference in what the table declares) and a checkout is only ever
    // opened in one of SUPPORTED_CURRENCIES, so refusing here would be a refusal the sync cannot repair.
    for (const key of PASS_KEYS) {
      const live = tablePassPrice(key, "price_extra");
      live.currency_options.jpy = { unit_amount: 123 };
      expect(passPriceDrift(key, live), key).toEqual([]);
    }
  });
});

describe("the guard refuses exactly what the sync would re-mint", () => {
  // `scripts/stripe-sync.ts` `priceHasDrifted` decides whether the sync replaces a live price. The guard is the checkout's half of the
  // same question; where they disagree a price is either refused forever with nothing to repair it, or charged without being quoted.
  const asStripe = (p: ReturnType<typeof tablePassPrice>): Stripe.Price => ({ ...p, object: "price", billing_scheme: "per_unit" }) as unknown as Stripe.Price;
  const specOf = (key: (typeof PASS_KEYS)[number]): PriceSpec => passSeed(key) as PriceSpec;

  it("agrees on equal, a base amount off, an option off, an option missing and an undeclared extra option, for every rung", () => {
    let checked = 0;
    for (const key of PASS_KEYS) {
      const option = Object.keys(passSeed(key).currency_options)[0]!;
      const cases: [string, ReturnType<typeof tablePassPrice>][] = [
        ["equal", tablePassPrice(key, "p")],
        ["base amount off", tablePassPrice(key, "p", { [passPriceAmounts(key).currency]: 1 })],
        ["option off", tablePassPrice(key, "p", { [option]: 1 })],
        [
          "option missing",
          (() => {
            const p = tablePassPrice(key, "p");
            delete p.currency_options[option];
            return p;
          })(),
        ],
        [
          "undeclared extra option",
          (() => {
            const p = tablePassPrice(key, "p");
            p.currency_options.jpy = { unit_amount: 1 };
            return p;
          })(),
        ],
      ];
      for (const [name, price] of cases) {
        expect(passPriceDrift(key, price).length > 0, `${key}: ${name}`).toBe(priceHasDrifted(asStripe(price), specOf(key)));
        checked++;
      }
    }
    console.info(`guard vs sync: ${checked} cases agree`);
    expect(checked).toBe(PASS_KEYS.length * 5);
    expect(checked).toBeGreaterThan(0);
  });
});
