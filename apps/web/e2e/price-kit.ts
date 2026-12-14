// The prices the e2e suite asserts, read from the SAME seed the product renders
// from and Stripe is synced from — `src/config/stripe-plans.json`.
//
// ── Why this file exists instead of an import ───────────────────────────────
// `src/lib/currency.ts` is the one authority for these numbers, and importing
// `formatMinor`/`passPrice`/`proPrice` here would be the obvious move. It does
// not work: `apps/web` is `"type": "module"`, so Playwright loads the app's TS
// through Node's ESM loader, and `currency.ts` pulls the seed in as a bare
// `import stripePlans from "@/config/stripe-plans.json"`. The alias resolves;
// Node then refuses the JSON — `needs an import attribute of "type: json"` —
// and the importing spec collects NO tests at all. A whole file silently
// leaving the run is a worse failure than a stale literal, so the seed is read
// here directly, with the attribute, and the format rule is restated.
//
// A restated rule is a second authority, so it is guarded rather than trusted:
// `src/lib/__tests__/e2e-price-kit-parity.test.ts` compares every function
// below to the production one it mirrors, across every supported currency and
// every SKU in the seed. Change `formatMinor` or a price point and that test
// reds, naming what drifted — the e2e expectations move with the seed instead
// of rotting until a merge to `main` turns them red for everyone (e2e.yml
// triggers on push to `main`, never on a pull request, so nothing catches a
// stale price before it lands).
//
// The rule for callers: NEVER write a money literal in a spec. Every expected
// amount, rendered or charged, comes from here.
import seed from "../src/config/stripe-plans.json" with { type: "json" };
// The dictionary, read rather than imported for the same reason as the note
// above: a bare JSON import needs an import attribute and a missing one makes
// the importing spec collect nothing at all.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const UI_EN = JSON.parse(
  readFileSync(fileURLToPath(new URL("../src/dictionaries/en/ui.json", import.meta.url)), "utf8"),
) as Record<string, string>;
// Type-only, so nothing from the app reaches the Playwright runtime — the same
// import event-pass.spec.ts and helpers.ts already make. Keyed off the real
// unions so a third rung or a fifth currency is a compile error here rather
// than a price this kit quietly cannot quote.
import type { Currency, LegacyPlanKey, PassKey, RetiredPassKey } from "../src/lib/currency";

/** The currency the suite runs in: Playwright's default locale is en-US, and
 *  `currencyFromAcceptLanguage` maps that to usd. Pinned in the parity test. */
const DEFAULT_CURRENCY: Currency = "usd";

interface PriceSpec {
  unit_amount: number;
  currency_options?: Record<string, number>;
}

/** Mirrors `amountFor` in lib/currency: usd is the seed's base `unit_amount`,
 *  every other currency is a SET point, never an FX conversion. */
function amountFor(spec: PriceSpec, currency: Currency): number {
  if (currency === DEFAULT_CURRENCY) return spec.unit_amount;
  return (spec.currency_options as Record<string, number> | undefined)?.[currency] ?? spec.unit_amount;
}

/** Mirrors `formatMinor` in lib/currency: whole amounts drop the decimals
 *  ("$19"), fractional ones keep them ("$11.99"). Since the 2026-09-04 reprice
 *  every headline price is a charm `.99`, so the fractional branch is the live
 *  one — which is exactly why the whole branch still has to be right here, or
 *  the kit agrees with the pages only by accident. */
export function money(
  amountMinor: number,
  currency: Currency = DEFAULT_CURRENCY,
  locale = "en",
): string {
  const amount = amountMinor / 100;
  const whole = Number.isInteger(amount);
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(amount);
}

/**
 * WHICH RUNGS ARE SOLD, and which are retired — restated for the same reason every price in this file is, and guarded the same way.
 *
 * `PASS_KEYS` and `RETIRED_PASS_KEYS` in `src/lib/currency.ts` are the authority. A VALUE import of them from a spec drags
 * `stripe-plans.json` in through the app's own bare JSON import, Node's ESM loader refuses it, and the importing spec collects ZERO
 * TESTS — the exact failure this file's header describes.
 *
 * `satisfies` makes a rung that is not a rung a compile error; `e2e-price-kit-parity.test.ts` compares both lists to the production
 * ones, member for member and in order, so a rung going on or off sale reds there rather than leaving the e2e suite asserting last
 * month's shop.
 */
export const PASS_RUNGS = ["event_pass"] as const satisfies readonly PassKey[];
export const RETIRED_PASS_RUNGS = ["event_pass_l"] as const satisfies readonly RetiredPassKey[];
/** The `plans` rows the product no longer has, kept until the contract migration deletes them: `LEGACY_PLAN_KEYS` in `src/lib/currency.ts`, mirrored
 *  for the same import reason and pinned by the same parity test. A spec that sweeps `plans` or `plan_entitlements` leaves them out BY NAME. */
export const LEGACY_PLANS = ["enterprise"] as const satisfies readonly LegacyPlanKey[];

/**
 * The HELD marker a buyer reads once a pass is active — "Event Pass active".
 *
 * Composed here rather than imported from `lib/pass-ladder`, for this file's whole reason for existing: importing `@/lib/*` into a
 * Playwright spec makes it collect ZERO tests, which reports as a silently missing file rather than a failure.
 *
 * The rule it mirrors (`heldRungNeedsNaming`): a held rung is named UNLESS it is exactly the one rung on offer. With one rung sold the
 * held pass drops its size, because the buy button says "Buy the pass" and a size appearing only after payment names something the
 * buyer was never shown. Stripe's own product name for that rung is "Seazn Club Event Pass", so this is also what the receipt says.
 *
 * Both halves READ the dictionary, so a reword moves the assertion with it; only the RULE is restated, and `pass-rung-naming.test.ts`
 * pins that against literal sets.
 */
export function passActiveMarker(passKey: PassKey): string {
  const named = !(PASS_RUNGS.length === 1 && PASS_RUNGS[0] === passKey);
  const rung = named ? UI_EN["upgrade.rung.m"] : UI_EN["upgrade.rung.plain"];
  if (!rung) throw new Error(`price-kit: en/ui.json has no rung name for ${passKey}`);
  const template = UI_EN["pass.entry.active"];
  if (!template) throw new Error("price-kit: en/ui.json has no pass.entry.active");
  return template.replace("{rung}", rung);
}

/** What an Event Pass rung costs, in MINOR units — the figure Stripe charges,
 *  so this is what `pi.amount`, `invoice.total` and `refund.amount` are
 *  asserted against. */
export function passMinor(passKey: PassKey, currency: Currency = DEFAULT_CURRENCY): number {
  const pass = seed.passes.find((p) => p.key === passKey);
  if (!pass) throw new Error(`stripe-plans.json is missing the ${passKey} rung`);
  return amountFor(pass.price, currency);
}

/** The rendered price of an Event Pass rung — what a CTA, ticket or receipt row
 *  reads on screen. */
export function passLabel(passKey: PassKey, currency: Currency = DEFAULT_CURRENCY): string {
  return money(passMinor(passKey, currency), currency);
}

/** Pro's price in minor units for an interval. */
export function proMinor(
  interval: "monthly" | "annual",
  currency: Currency = DEFAULT_CURRENCY,
): number {
  const pro = seed.plans.find((p) => p.key === "pro");
  if (!pro) throw new Error("stripe-plans.json is missing the pro plan");
  return amountFor(pro.prices[interval], currency);
}

/** The pricing page's annual framing, `round(annual / 12)` formatted — the
 *  derivation ProPriceCard is handed (marketing/pricing/page.tsx). Rounding is
 *  part of the assertion: gbp's annual point does not divide by twelve. */
export function proAnnualPerMonthLabel(currency: Currency = DEFAULT_CURRENCY): string {
  return money(Math.round(proMinor("annual", currency) / 12), currency);
}

/**
 * What ONE extra-organisation rider costs per billing period on `planKey` and
 * `interval`, in minor units — the `org_addons` SKU Stripe actually bills,
 * mirroring `orgAddonPriceMinor` (src/lib/org-addons.ts). The rider bills on
 * its plan's cycle: `month` is the monthly SKU, `year`
 * the yearly one. Defaults to `month`, the figure the Add-ons tab shows today.
 *
 * Here rather than imported for the reason this whole file exists, twice over:
 * `org-addons.ts` opens with `import "server-only"` AND pulls the seed in as a
 * bare `import stripePlans from "@/config/stripe-plans.json"`, so a spec that
 * imports it collects ZERO TESTS.
 *
 * `null` — never 0 — when the plan has no rider SKU on that interval
 * (community). The
 * difference is the whole point: 0 would render as a free add-on, while null
 * means the surface must not offer one at all. `e2e-price-kit-parity.test.ts`
 * compares this to `orgAddonPriceMinor` for every plan in the seed AND for a
 * plan that is not, so the null branch is guarded too.
 *
 * Each SKU equals the plan's graduated `up_to: "inf"` tier on the SAME interval
 * (`org-addon-catalog-parity.test.ts`), so the interval is what separates a
 * monthly figure from a yearly one.
 */
export function orgAddonMinor(
  planKey: string,
  currency: Currency = DEFAULT_CURRENCY,
  interval: "month" | "year" = "month",
): number | null {
  const entry = (seed.org_addons ?? []).find(
    (e) => e.plan_key === planKey && e.price.interval === interval,
  );
  if (!entry) return null;
  return amountFor(entry.price, currency);
}

/** The rendered price of one rider — what the Add-ons stepper reads on screen. */
export function orgAddonLabel(
  planKey: string,
  currency: Currency = DEFAULT_CURRENCY,
  interval: "month" | "year" = "month",
): string {
  const minor = orgAddonMinor(planKey, currency, interval);
  if (minor === null) {
    throw new Error(`stripe-plans.json sells no ${interval}ly extra-org rider on ${planKey}`);
  }
  return money(minor, currency);
}

/** Plan keys the seed sells a rider on, in catalog order, ONCE each (the seed
 *  holds one entry per plan AND interval) — mirrors `ORG_ADDON_PLAN_KEYS`
 *  (src/lib/org-addon-plans.ts), which a spec cannot import for the same
 *  bare-JSON reason. Guarded in the parity test. */
export const ORG_ADDON_RIDER_PLANS: readonly string[] = [
  ...new Set((seed.org_addons ?? []).map((e) => e.plan_key)),
];

/**
 * The credit-pack ladder's keys, IN SEED ORDER (SPEC-6 §A4).
 *
 * Mirrors `creditPackOptions` (src/lib/currency.ts), which maps the seed's
 * `packs` array straight through — so the Buy credits modal renders one radio
 * per entry here, in this order. Order matters to a caller, not just
 * membership: the modal's rungs are picked by index, and the parity test
 * compares the whole sequence rather than a set.
 */
export const CREDIT_PACK_KEYS: readonly string[] = (seed.packs ?? []).map((p) => p.key);

/**
 * One credit pack's price in minor units — `creditPackOptions`'s `amountMinor`.
 *
 * THROWS on an unknown key rather than returning 0: a 0 would render to a buyer
 * as a free pack, which is the same failure `orgAddonMinor`'s null branch above
 * exists to prevent, and a spec asking for a rung the seed does not sell has a
 * stale expectation that must be loud.
 */
export function creditPackMinor(key: string, currency: Currency = DEFAULT_CURRENCY): number {
  const pack = (seed.packs ?? []).find((p) => p.key === key);
  if (!pack) throw new Error(`stripe-plans.json sells no credit pack "${key}"`);
  return amountFor(pack.price, currency);
}

/** The rendered price of one pack — what the modal's radio row shows and what
 *  its `Pay {price}` button quotes for the selected rung. */
export function creditPackLabel(key: string, currency: Currency = DEFAULT_CURRENCY): string {
  return money(creditPackMinor(key, currency), currency);
}

/**
 * What a buyer PAYS for `fullMinor` while a `percent` sale is on, in minor units: the list price less the discount, where the
 * discount is `fullMinor × percent / 100` rounded HALF UP (1499 at 50% takes 750 off, because 749.5 is a half, so the buyer pays
 * 749). That is Stripe's own rounding for a `percent_off` coupon, measured against the sandbox in the discount switch's Task 0.
 *
 * Restated here, not imported, for this file's whole reason to exist (`lib/discount-price.ts` is the production function and a
 * value import of it from a spec is an `@/` alias the e2e loader may refuse), and written WITH A DIFFERENT FORMULATION on
 * purpose: production does integer arithmetic (`floor((full × percent × 2 + 100) / 200)`); this uses `Math.round`, which rounds a
 * `.5` up for a positive number, and a quotient with a denominator of 100 is either exactly `k + 0.5` (representable) or at least
 * 0.01 from it. Two spellings of one rule is what lets `e2e-price-kit-parity.test.ts` catch a drift in either.
 */
export function salePayMinor(fullMinor: number, percent: number): number {
  return fullMinor - Math.round((fullMinor * percent) / 100);
}
