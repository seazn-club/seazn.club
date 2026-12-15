import { describe, it, expect } from "vitest";
import {
  ALL_PLAN_KEYS,
  LEGACY_PLAN_KEYS,
  PASS_KEYS,
  RETIRED_PASS_KEYS,
  SUPPORTED_CURRENCIES,
  creditPackOptions,
  formatMinor,
  passPrice,
  proPrice,
  type Currency,
} from "@/lib/currency";
import { ORG_ADDONS, orgAddonPriceMinor } from "@/lib/org-addons";
import { shownPrice } from "@/lib/discount-price";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";
import { ORG_ADDON_PLAN_KEYS } from "@/lib/org-addon-plans";
import {
  CREDIT_PACK_KEYS,
  LEGACY_PLANS,
  ORG_ADDON_RIDER_PLANS,
  PASS_RUNGS,
  RETIRED_PASS_RUNGS,
  creditPackLabel,
  creditPackMinor,
  money,
  orgAddonLabel,
  orgAddonMinor,
  passMinor,
  proMinor,
  passLabel,
  proAnnualPerMonthLabel,
  salePayMinor,
} from "../../../e2e/price-kit";
import { PACK_PERCENT, PASS_PERCENT, PRO_PERCENT, USD_PACK_PRICES, isHalfCase } from "../../../e2e/discount-percents";
import { DISCOUNT_PERCENT_MAX, DISCOUNT_PERCENT_MIN } from "@/lib/discount-products";

/**
 * The e2e suite cannot import `@/lib/currency` at RUNTIME.
 *
 * Playwright runs `apps/web` as ESM (`"type": "module"`), and `currency.ts`
 * pulls the seed in as a bare `import stripePlans from "@/config/…json"`. The
 * `@/` alias resolves fine under Playwright's transform; Node's ESM loader then
 * refuses the JSON itself — `needs an import attribute of "type: json"` — so a
 * spec that imports `formatMinor` collects ZERO tests and the whole file
 * disappears from the run. (Verified: `playwright test --list` on a scratch
 * spec importing `formatMinor` prints "No tests found".) That is why
 * `e2e/price-kit.ts` reads the seed itself, with the attribute, and restates
 * the format rule.
 *
 * A restated rule is a second authority, and a second authority drifts. This
 * file is the thing that stops it: every function in the kit is compared to the
 * production one it mirrors, over every currency and every SKU the seed
 * carries, so a change to `formatMinor` or to a price point moves the e2e
 * expectations with it — or reds here, naming what to fix — instead of surfacing
 * as an e2e failure on `main` after a merge.
 *
 * Reference-only, no DB, so it runs everywhere.
 */
describe("e2e/price-kit mirrors lib/currency", () => {
  it("formats every amount the way the pages do", () => {
    // The seed's own amounts, plus the shapes that separate the two branches of
    // formatMinor's whole/fractional rule: a whole amount drops the decimals, a
    // fractional one keeps them. A kit that only ever saw charm prices would
    // pass with the rule inverted.
    const probes = new Set<number>([0, 1, 99, 100, 999, 1199, 1499, 4499, 8899, 100_00, 499900]);
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const key of PASS_KEYS) probes.add(passPrice(currency, key));
      for (const interval of ["monthly", "annual"] as const) {
        probes.add(proPrice(interval, currency));
        probes.add(Math.round(proPrice(interval, currency) / 12));
      }
    }
    expect(probes.size).toBeGreaterThan(20);
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const minor of probes) {
        expect(money(minor, currency), `${minor} ${currency}`).toBe(formatMinor(minor, currency));
      }
    }
  });

  it("reads the same price points out of the same seed", () => {
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const key of PASS_KEYS) {
        expect(passMinor(key, currency), `${key} ${currency}`).toBe(passPrice(currency, key));
        expect(passLabel(key, currency)).toBe(formatMinor(passPrice(currency, key), currency));
      }
      for (const interval of ["monthly", "annual"] as const) {
        expect(proMinor(interval, currency), `pro ${interval} ${currency}`).toBe(
          proPrice(interval, currency),
        );
      }
      // The pricing page's annual framing is `round(annual / 12)`, formatted —
      // pricing-v3.spec.ts asserts the rendered string, so the kit has to agree
      // on the rounding as well as on the price.
      expect(proAnnualPerMonthLabel(currency), `annual/12 ${currency}`).toBe(
        formatMinor(Math.round(proPrice("annual", currency) / 12), currency),
      );
    }
  });

  it("defaults to the currency the e2e suite actually runs in", () => {
    // Playwright's default locale is en-US, so `currencyFromAcceptLanguage`
    // lands the specs on usd and every bare call in them omits the currency.
    // If that default ever moved, the specs would assert a price nothing
    // renders.
    const usd: Currency = "usd";
    expect(passMinor("event_pass")).toBe(passPrice(usd, "event_pass"));
    expect(passLabel("event_pass")).toBe(formatMinor(passPrice(usd, "event_pass"), usd));
    expect(money(1199)).toBe(formatMinor(1199, usd));
  });

  it("is not blind to a rung the seed grows", () => {
    // Anti-vacuity for the loops above: PASS_KEYS is the union the kit is typed
    // against, and every member has to be a seed row it can price.
    expect(PASS_KEYS.length).toBeGreaterThanOrEqual(1);
    expect(ALL_PLAN_KEYS).toContain("pro");
    for (const key of PASS_KEYS) expect(passMinor(key, "usd")).toBeGreaterThan(0);
  });

  // WHICH RUNGS ARE SOLD, restated in the kit for the same reason every price is: a VALUE import of `PASS_KEYS` from a spec drags
  // the app's bare `stripe-plans.json` import into Playwright's ESM loader, the loader refuses the JSON, and the importing spec
  // collects ZERO TESTS. That is a whole file silently leaving the run, which is worse than a stale literal — so the lists are
  // mirrored, and mirrored means guarded here.
  //
  // ORDER matters as well as membership: the e2e ladder assertion compares the rendered control set to `PASS_RUNGS` element for
  // element, and a reordered mirror would make that comparison fail against a correct page.
  it("mirrors the sold and retired rung lists exactly, in order", () => {
    expect([...PASS_RUNGS]).toEqual([...PASS_KEYS]);
    expect([...RETIRED_PASS_RUNGS]).toEqual([...RETIRED_PASS_KEYS]);
    expect([...LEGACY_PLANS]).toEqual([...LEGACY_PLAN_KEYS]);
    expect(LEGACY_PLANS.length, "anti-vacuity: a legacy plan row is declared").toBeGreaterThan(0);
    // Anti-vacuity: something really is sold, and something really is retired, or both assertions above are about empty arrays.
    expect(PASS_RUNGS.length).toBeGreaterThan(0);
    expect(RETIRED_PASS_RUNGS.length).toBeGreaterThan(0);
    // A rung cannot be both: a retired key that is also sold would be refused at the API and offered on the page.
    for (const retired of RETIRED_PASS_RUNGS) expect(PASS_RUNGS as readonly string[]).not.toContain(retired);
  });

  // The extra-organisation rider (v17 gap #293). Mirrored here for TWO reasons
  // at once — `lib/org-addons.ts` opens with `import "server-only"` and pulls
  // the seed in as a bare JSON import — so an e2e spec could not quote the
  // price without this kit. (The Add-ons tab stopped quoting it when extra
  // organisation places became staff-only; the
  // staff path still prices its audit row and email with `orgAddonPriceMinor`.)
  it("prices the extra-organisation rider exactly as the server does", () => {
    // Every (plan, interval) SKU — the monthly and the yearly rider — so the kit cannot quote one cadence's price for the
    // other.
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      for (const entry of ORG_ADDONS) {
        const tag = `${entry.planKey} ${entry.interval} ${currency}`;
        expect(orgAddonMinor(entry.planKey, currency, entry.interval), tag).toBe(
          orgAddonPriceMinor(entry.planKey, currency, entry.interval),
        );
        // The RENDERED string, because the stepper asserts prose, not a number.
        expect(orgAddonLabel(entry.planKey, currency, entry.interval), tag).toBe(
          formatMinor(orgAddonPriceMinor(entry.planKey, currency, entry.interval)!, currency),
        );
        checked++;
      }
      // The null branch, guarded rather than assumed. `orgAddonPriceMinor`
      // returns null — not 0 — for a plan with no rider SKU, and 0 would read
      // to a customer as a free add-on. Community is the live case: it sells
      // no rider, and the full-bill sentence tells it to upgrade rather than
      // to contact us, on the strength of exactly this answer.
      expect(orgAddonMinor("community", currency)).toBeNull();
      expect(orgAddonPriceMinor("community", currency, "month")).toBeNull();
      expect(orgAddonMinor("community", currency, "year")).toBeNull();
      expect(orgAddonPriceMinor("community", currency, "year")).toBeNull();
    }
    expect(checked).toBe(SUPPORTED_CURRENCIES.length * ORG_ADDONS.length);
    // Both cadences really are in the loop.
    expect(new Set(ORG_ADDONS.map((e) => e.interval))).toEqual(new Set(["month", "year"]));
    // Anti-vacuity for the loop above: the seed really does sell a rider
    // somewhere, or every assertion in it is about an empty list.
    expect(ORG_ADDONS.length).toBeGreaterThan(0);
    expect(ORG_ADDON_RIDER_PLANS).toEqual([...ORG_ADDON_PLAN_KEYS]);
    expect(ORG_ADDON_RIDER_PLANS).not.toContain("community");
  });

  // The credit-pack ladder (SPEC-6 §A4). `creditPackOptions` lives in
  // `lib/currency.ts` behind the same bare JSON import, so
  // `settings-billing-panels.spec.ts` cannot ask it how many rungs the Buy
  // credits modal renders, nor what its Pay button quotes.
  it("prices the credit-pack ladder exactly as the Buy credits modal does", () => {
    for (const currency of SUPPORTED_CURRENCIES) {
      const options = creditPackOptions(currency);
      // ORDER, not just membership: the modal renders one radio per rung in
      // this exact sequence, and the spec picks a rung by index.
      expect(
        CREDIT_PACK_KEYS,
        `pack keys/order drifted from creditPackOptions (${currency})`,
      ).toEqual(options.map((o) => o.key));
      for (const option of options) {
        expect(creditPackMinor(option.key, currency), `${option.key} ${currency}`).toBe(
          option.amountMinor,
        );
        // The RENDERED string, because the modal asserts prose ("Pay $10"),
        // not a number.
        expect(creditPackLabel(option.key, currency)).toBe(
          formatMinor(option.amountMinor, currency),
        );
      }
    }
    // Anti-vacuity: the seed really does sell packs, or every assertion above
    // is about an empty list — and the modal itself renders NOTHING at all
    // when it is (`buy-credits.tsx`: `if (packs.length === 0) return null`),
    // so an empty ladder would silently delete the affordance under test.
    expect(CREDIT_PACK_KEYS.length).toBeGreaterThan(0);
    // The miss branch throws rather than returning 0 — a 0 here would render
    // to a buyer as a free pack, the same failure `orgAddonMinor`'s null
    // branch above exists to prevent.
    expect(() => creditPackMinor("credits_not_a_pack")).toThrow(/credit pack/);
  });

  // The sale price (discount switch, Task 8). The kit's `salePayMinor` is a second spelling of the shown-price rule, written with
  // `Math.round` where production does integer arithmetic, so each guards the other. Two halves: literal rows from the rulebook
  // (Stripe's own rounding, measured against the sandbox in Task 0 and recorded in the plan's Task 3), which neither function
  // computes, and a sweep of every price a surface can show against production.
  it("prices a sale exactly as the shown-price function does, half cases included", () => {
    const rulebook: [full: number, percent: number, pay: number][] = [
      [1499, 50, 749], // 749.5 is a half: Stripe takes 750 off
      [12899, 50, 6449],
      [179, 50, 89], // 89.5 again, on a small figure
      [59900, 15, 50915], // INR
      [1099, 33, 736], // an odd minor amount, no half
      [2999, 90, 300],
      [2999, 5, 2849],
    ];
    for (const [full, percent, pay] of rulebook) {
      expect(salePayMinor(full, percent), `${full} at ${percent}%`).toBe(pay);
      expect(shownPrice(full, percent).payMinor, `production, ${full} at ${percent}%`).toBe(pay);
    }
    // The sweep: the pass, both Pro intervals and every Seazn pack, in every currency that prices them, at the band's edges and
    // two interior points. A pack with no price in a currency (`streamPackAmountMinor` undefined) is skipped, never zeroed.
    // 50 is in the list on purpose: it is the percent with a SINGLE factor of two, so an odd price lands on an exact half there (the
    // only place the shown price and Stripe's charge can part). 5, 33 and 90 are the band's edges and an interior point.
    const percents = [5, 33, 50, 90];
    let checked = 0;
    let halves = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      const prices: number[] = [
        ...PASS_KEYS.map((k) => passPrice(currency, k)),
        proPrice("monthly", currency),
        proPrice("annual", currency),
        ...STREAM_CREDIT_PACKS.flatMap((p) => {
          const amount = streamPackAmountMinor(p, currency);
          return amount === undefined ? [] : [amount];
        }),
      ];
      for (const full of prices) {
        for (const percent of percents) {
          expect(salePayMinor(full, percent), `${full} ${currency} at ${percent}%`).toBe(shownPrice(full, percent).payMinor);
          checked++;
          if (isHalfCase(full, percent)) {
            halves++;
            // On a half, the discount rounds UP (Stripe's rule), so the buyer pays the LOWER of the two candidates: the pair that tells
            // half-up from half-down, which agree everywhere else.
            expect(salePayMinor(full, percent), `${full} ${currency} at ${percent}%: a half rounds the discount up`).toBe(
              full - (Math.floor((full * percent) / 100) + 1),
            );
          }
        }
      }
    }
    // Anti-vacuity: the sweep really walked prices (zero checked is a failure), and a COUNT of the (price, percent) pairs that sat on a
    // half, from the sweep itself and not from the hand-typed rulebook above; zero halves is a failure, because a sweep that never
    // reaches one cannot tell this kit's rounding from a floor.
    expect(checked).toBeGreaterThan(percents.length * SUPPORTED_CURRENCIES.length);
    expect(halves, `of ${checked} (price, percent) pairs, how many sat on an exact half`).toBeGreaterThan(0);
    expect(rulebook.some(([full, percent]) => isHalfCase(full, percent))).toBe(true);
  });

  // The percents the specs actually USE. 48, 24 and 72 (the first three picked) carry four, three and three factors of two, so no price
  // at all lands on a half at any of them (0 of 200,000 measured): a walkthrough that compared Stripe to the shown price at those could
  // never see the two part. The pack percent is therefore DERIVED to hit one, and this counts what it hits on the real pack prices.
  it("uses a pack sale percent that lands on a half on at least one real pack price, and every sale percent is in the band", () => {
    expect(USD_PACK_PRICES.length, "anti-vacuity: the catalogue prices at least one pack in USD").toBeGreaterThan(0);
    const halves = USD_PACK_PRICES.filter((full) => isHalfCase(full, PACK_PERCENT));
    expect(halves.length, `of ${USD_PACK_PRICES.length} USD pack prices, how many sit on a half at ${PACK_PERCENT}%`).toBeGreaterThan(0);
    for (const full of halves) {
      expect(salePayMinor(full, PACK_PERCENT), `pack ${full} at ${PACK_PERCENT}%`).toBe(shownPrice(full, PACK_PERCENT).payMinor);
      // The differential: half-down would charge one minor unit MORE, so this price is one where a wrong rounding is visible.
      expect(salePayMinor(full, PACK_PERCENT)).toBe(full - Math.floor((full * PACK_PERCENT) / 100) - 1);
    }
    // The percent the helper refuses to rely on: one with two or more factors of two cannot hit a half on ANY integer price.
    const fourFactorsOfTwo = 48;
    expect(
      Array.from({ length: 2_000 }, (_, i) => i + 1).filter((full) => isHalfCase(full, fourFactorsOfTwo)),
      "the original pass percent can never be a half",
    ).toEqual([]);
    for (const percent of [PASS_PERCENT, PRO_PERCENT, PACK_PERCENT]) {
      expect(percent >= DISCOUNT_PERCENT_MIN && percent <= DISCOUNT_PERCENT_MAX, `${percent} is in the band`).toBe(true);
    }
    expect(new Set([PASS_PERCENT, PRO_PERCENT, PACK_PERCENT]).size, "one percent per product").toBe(3);
  });
});
