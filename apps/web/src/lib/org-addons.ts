import "server-only";
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { HttpError } from "@/lib/errors";
import type { Currency } from "@/lib/currency";
import type { BillingCadence } from "@/lib/subscription-items";
import stripePlans from "@/config/stripe-plans.json";

// Extra-organisation recurring add-on (v17 gap #293, design/v17-pricing-
// entitlements SPEC-2 §3/§7). Structurally like lib/seat-addons.ts — a
// RECURRING line item that rides the billing group's EXISTING subscription as
// an extra subscription item (one invoice, one cycle, Stripe-native proration,
// never a second subscription) — but the catalog is an array keyed BY PLAN,
// where extra_seat has a single flat rate.
//
// THE CATALOG HOLDS ONE PLAN TODAY, ON TWO CADENCES: `pro` monthly
// (`seazn_extra_org_pro_monthly`) and `pro` yearly (`seazn_extra_org_pro_annual`)
// in config/stripe-plans.json `org_addons`. The rider bills on the SAME cycle as
// the plan it rides — a yearly bill's extra place is a
// yearly charge at the plan's annual tier-2, never a monthly one — so every
// lookup here takes the bill's cadence (`itemCadence` of its plan item).
// Entitlements v18 (V393) retired `pro_plus`, so there is no second plan rate.
// The other live plans have no rider for their own reasons: `community` because
// passing the free organisation is an upgrade rather than a purchase, and
// `enterprise` because V393 made its `orgs.max_owned` unlimited (NULL) — there
// is no ceiling to lift, so there is nothing to sell. The per-plan SHAPE is kept
// because a second tier may legitimately price differently if one is ever added
// back, not because two plan rates exist now.
//
// Rates live in config/stripe-plans.json and are deliberately not restated in
// prose here — the "$9 / $19" this comment used to quote was stale on both the
// tier list and the number.
//
// Whatever the entries, every one of them lifts the SAME feature by the SAME
// amount — only the PRICE may differ — so featureKey/deltaEach are pinned ONCE
// below (ORG_ADDON_FEATURE_KEY/ORG_ADDON_DELTA_EACH), exactly like SEAT_ADDON
// pins them for its one entry; only the lookup_key varies.

/** One plan's extra-org SKU. The live Stripe price id is NOT here — it is
 *  resolved by lookup_key at request time (no `plans` row, exactly like a seat
 *  or a credit pack). `featureKey`/`deltaEach` are OUR fields: which cap the
 *  webhook lifts and by how much per unit; never sent to Stripe. */
export interface OrgAddonCatalogEntry {
  planKey: string;
  /** The cycle this SKU bills on — the cycle of the plan it may ride. */
  interval: BillingCadence;
  featureKey: string;
  deltaEach: number;
  lookupKey: string;
}

const orgAddonSeed = stripePlans.org_addons ?? [];

/** The seed's `price.interval` as a cadence. Fails closed at import: a rider
 *  that is not monthly or yearly could never be matched to a bill's plan item,
 *  so it would silently never be sold — or, worse, be priced by a fallback. */
function seedCadence(lookupKey: string, interval: string | undefined): BillingCadence {
  if (interval === "month" || interval === "year") return interval;
  throw new Error(
    `config/stripe-plans.json org_addons ${lookupKey}: interval must be "month" or "year" ` +
      `(the rider bills on its plan's cycle), got ${String(interval)}.`,
  );
}

/** Derived from config/stripe-plans.json's `org_addons` array — the same file
 *  stripe-sync.ts seeds Stripe from, so the catalog and the live prices can
 *  never drift out of key-naming step. */
export const ORG_ADDONS: OrgAddonCatalogEntry[] = orgAddonSeed.map((e) => ({
  planKey: e.plan_key,
  interval: seedCadence(e.price.lookup_key, e.price.interval),
  featureKey: e.feature_key,
  deltaEach: e.delta_each,
  lookupKey: e.price.lookup_key,
}));

/** Every tier lifts the SAME cap by the SAME amount — only price differs by
 *  plan. Pinned once here, not trusted per-item, exactly like SEAT_ADDON, so
 *  the webhook can pin feature/delta without knowing which tier an item was
 *  bought at. The literal fallbacks only apply to an EMPTY seed (extra orgs
 *  simply cannot be sold then — ORG_ADDONS is empty, planHasOrgAddon is false
 *  and the purchase route refuses), which is a degradation, not a
 *  wrong lift. A seed that disagrees WITH ITSELF is the dangerous case — a
 *  silently wrong feature_key would be a stuck cap lift no reconcile could
 *  find — so that one fails closed at import time. */
export const ORG_ADDON_FEATURE_KEY: string = orgAddonSeed[0]?.feature_key ?? "orgs.max_owned";
export const ORG_ADDON_DELTA_EACH: number = orgAddonSeed[0]?.delta_each ?? 1;
if (
  ORG_ADDONS.some(
    (e) => e.featureKey !== ORG_ADDON_FEATURE_KEY || e.deltaEach !== ORG_ADDON_DELTA_EACH,
  )
) {
  throw new Error(
    "config/stripe-plans.json org_addons: every tier must lift the SAME feature_key by the SAME " +
      "delta_each — only the price may differ by plan.",
  );
}

const LOOKUP_KEYS = new Set(ORG_ADDONS.map((e) => e.lookupKey));

/**
 * Is this subscription item one of the recurring extra-org SKUs (any tier)?
 * Matched on the price `lookup_key` (the durable identity, stable across price
 * replacements via transfer_lookup_key), falling back to the item metadata
 * marker the usecase stamps for the case a payload arrives without the price
 * expanded. Used by the webhook (usecases/billing-events/) to pick org-addon items
 * out of a subscription that may also carry the plan item and seat items.
 *
 * The metadata fallback is checked only when the lookup_key does NOT identify a
 * different SKU: a seat item carries `feature_key: members.max`, so the two can
 * never be confused, but an item whose price IS known and is NOT an org addon
 * must never be claimed on metadata alone.
 */
export function isOrgAddonItem(item: Stripe.SubscriptionItem): boolean {
  if (item.price?.lookup_key) return LOOKUP_KEYS.has(item.price.lookup_key);
  return item.metadata?.feature_key === ORG_ADDON_FEATURE_KEY;
}

/** The catalog entry for a plan on a cadence, or undefined when that plan has
 *  no add-on on it — today every plan but `pro`. Community, because passing the
 *  free organisation is an upgrade rather than a purchase; enterprise, because
 *  its `orgs.max_owned` is unlimited (V393) and there is no ceiling to lift.
 *  `interval` is the bill's own cadence (`itemCadence` of its plan item): the
 *  rider never bills on a different cycle from the plan it rides. */
export function orgAddonForPlan(
  planKey: string,
  interval: BillingCadence,
): OrgAddonCatalogEntry | undefined {
  return ORG_ADDONS.find((e) => e.planKey === planKey && e.interval === interval);
}

/** Does this plan sell the rider at all, on ANY cadence? The question every
 *  "may this group buy extra places" gate asks before it knows (or needs) the
 *  bill's interval. */
export function planHasOrgAddon(planKey: string): boolean {
  return ORG_ADDONS.some((e) => e.planKey === planKey);
}

/**
 * What ONE extra-organisation rider costs per billing period on this plan and
 * cadence, in the currency's minor units — read from the `org_addons` SKU that
 * Stripe actually bills (v17 gap #293).
 *
 * Each SKU is the plan's own graduated `up_to: "inf"` tier on the SAME interval
 * (`org-addon-catalog-parity.test.ts` pins them equal), so a monthly bill is
 * quoted the monthly tier-2 per month and a yearly bill the annual tier-2 per
 * year. The cadence is a parameter because the two are different prices on
 * different cycles: quoting the monthly figure to a yearly bill would state a
 * charge that never arrives, and any surface rendering this number must SAY
 * which period it covers.
 *
 * Keyed on the group's CURRENT `plan_key`, never on what the customer last
 * paid. `staffSetExtraOrgPlaces` swaps the item onto the current plan's lookup_key either
 * way — so if a second priced tier is ever added back the rate follows the
 * plan, and the old rate is not what they will be billed.
 *
 * Returns null when the plan has no rider SKU on that cadence — today that is
 * every plan except `pro` (community, enterprise and both event passes), so the
 * caller has nothing to sell and must not render a price at all.
 */
export function orgAddonPriceMinor(
  planKey: string,
  currency: Currency,
  interval: BillingCadence,
): number | null {
  const seed = orgAddonSeed.find(
    (e) => e.plan_key === planKey && e.price.interval === interval,
  );
  if (!seed) return null;
  if (currency === "usd") return seed.price.unit_amount;
  // Same fallback shape as lib/currency.ts's `amountFor`: a currency absent
  // from currency_options bills at the usd amount, because that is what Stripe
  // does with a price whose currency_options omit it.
  return (
    (seed.price.currency_options as Record<string, number> | undefined)?.[currency] ??
    seed.price.unit_amount
  );
}

/**
 * The live Stripe price id for a plan's org-addon SKU on a cadence, resolved by
 * `lookup_key` at request time (mirrors resolveSeatPriceId) — there is no
 * `plans` row to cache it on. `interval` is the bill's own cadence: a yearly
 * bill resolves the yearly rider. 503s (matching every
 * other checkout route) when `stripe:sync` has not yet been run against this
 * Stripe account; 400s when the plan simply has no add-on on that cadence
 * (today: anything but `pro`).
 */
export async function resolveOrgAddonPriceId(
  planKey: string,
  interval: BillingCadence,
): Promise<string> {
  const entry = orgAddonForPlan(planKey, interval);
  if (!entry) {
    throw new HttpError(400, `Extra organisations are not available on the ${planKey} plan.`);
  }
  const found = await getStripe().prices.list({ lookup_keys: [entry.lookupKey], limit: 1 });
  const price = found.data[0];
  if (!price) {
    throw new HttpError(503, "Billing is not yet configured. Please contact support.");
  }
  return price.id;
}
