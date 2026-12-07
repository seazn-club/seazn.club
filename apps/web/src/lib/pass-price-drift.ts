// lib/pass-price-drift.ts — how a LIVE Stripe price for an Event Pass rung differs from what config/stripe-plans.json quotes.
//
// The pricing pages, the upgrade page and the buy buttons all quote the table (`passPrice`), while the checkout charges whatever the
// live price in `plans.stripe_price_id_onetime` says. `npm run stripe:sync` keeps the two equal, and runs AFTER a deploy, so for the
// minutes between the new app and the sync (and after a hand edit in the Stripe dashboard) they can differ. The pass checkout asks this
// before it opens a session and refuses on any difference, so nobody is charged an amount the page did not quote.
//
// It mirrors `streamPackPriceDrift` (lib/stream-credit-packs.ts) for the Seazn-credit packs, and is PURE (no I/O, no `server-only`) so a
// test can drive it with plain objects.
import stripePlans from "@/config/stripe-plans.json";
import type { PassKey } from "@/lib/currency";

/** One way a live price differs from the table. `at` is the currency whose amount differs (or "base currency"); `live` and `want` are
 *  the two values, null where one side has no amount at all. */
export interface PassPriceDrift {
  at: string;
  live: number | string | null;
  want: number | string | null;
}

/** The table's seed for a rung. A rung `PASS_KEYS` names but the table lacks is a deploy fault, so it throws and the checkout fails
 *  closed; it is never an empty quote that every price then "differs" from or, worse, matches. */
function seedOf(passKey: PassKey) {
  const seed = stripePlans.passes?.find((p) => p.key === passKey);
  if (!seed) throw new Error(`stripe-plans.json is missing the ${passKey}`);
  return seed.price;
}

/** The rung's Stripe lookup key: what `stripe:sync` and the checkout's price both resolve by. */
export function passLookupKey(passKey: PassKey): string {
  return seedOf(passKey).lookup_key;
}

/** THE amounts a rung's live price must carry: the base currency at `unit_amount`, plus one amount per other currency, all minor units. */
export function passPriceAmounts(passKey: PassKey): {
  currency: string;
  unit_amount: number;
  currency_options: Record<string, number>;
} {
  const seed = seedOf(passKey);
  return { currency: stripePlans.currency, unit_amount: seed.unit_amount, currency_options: { ...seed.currency_options } };
}

/**
 * How a live Stripe price differs from `passPriceAmounts(passKey)`; empty when it charges exactly the table's amounts.
 *
 * Compared per currency: the price's own currency at `unit_amount`, plus every `currency_options` entry (Stripe echoes the base currency
 * there once expanded, and the base amount wins). A currency the table declares and the price lacks, a null (non-flat) amount and a
 * base currency other than the table's are all drift. `currency_options` absent reads as every option MISSING, never as a match: the
 * caller must retrieve the price with `expand: ["currency_options"]`.
 *
 * A live option the table does NOT declare is not drift. A checkout is only ever opened in one of the currencies the table declares
 * (`SUPPORTED_CURRENCIES`), so such an option can never be charged, and `stripe:sync` leaves it alone too: refusing for it would be a
 * refusal the sync cannot repair.
 */
export function passPriceDrift(
  passKey: PassKey,
  live: {
    currency: string;
    unit_amount: number | null;
    currency_options?: Record<string, { unit_amount: number | null }> | null;
  },
): PassPriceDrift[] {
  const want = passPriceAmounts(passKey);
  const wantBy = new Map<string, number>([[want.currency, want.unit_amount], ...Object.entries(want.currency_options)]);
  const liveBy = new Map<string, number | null>([[live.currency, live.unit_amount]]);
  for (const [c, o] of Object.entries(live.currency_options ?? {})) if (!liveBy.has(c)) liveBy.set(c, o.unit_amount);
  const drift: PassPriceDrift[] = [];
  if (live.currency !== want.currency) drift.push({ at: "base currency", live: live.currency, want: want.currency });
  for (const [c, w] of wantBy) {
    const l = liveBy.has(c) ? liveBy.get(c)! : null;
    if (l !== w) drift.push({ at: c, live: l, want: w });
  }
  return drift;
}
