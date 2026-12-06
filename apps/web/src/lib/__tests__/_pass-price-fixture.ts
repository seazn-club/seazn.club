// A live Stripe price for an Event Pass rung, as `npm run stripe:sync` leaves it, and the `prices.retrieve` fake that answers with it.
// NOT a test file.
//
// Built from `config/stripe-plans.json` READ DIRECTLY, never from `lib/pass-price-drift` (the reader the checkout guard compares
// with): a suite that hands the guard a price made by the guard's own reader proves the guard against itself, and a wrong reader
// would then agree with its own fixture. Here the table is read the way `scripts/stripe-sync.ts` reads it.
import stripePlans from "@/config/stripe-plans.json";
import type { PassKey } from "@/lib/currency";

/** The part of a Stripe price the checkout guard reads: the base amount in the base currency, and one `currency_options` entry per currency. */
export interface LivePassPrice {
  id: string;
  currency: string;
  unit_amount: number | null;
  currency_options: Record<string, { unit_amount: number | null }>;
}

/** The table's seed for a rung: its lookup key, base amount (in the table's base currency) and one amount per other currency. */
export function passSeed(passKey: PassKey): { lookup_key: string; unit_amount: number; currency_options: Record<string, number> } {
  const seed = stripePlans.passes?.find((p) => p.key === passKey);
  if (!seed) throw new Error(`stripe-plans.json has no ${passKey}`);
  return seed.price;
}

/** What the table says a rung charges, per currency (the base currency included), in minor units. */
export function passAmounts(passKey: PassKey): Record<string, number> {
  const seed = passSeed(passKey);
  return { [stripePlans.currency]: seed.unit_amount, ...seed.currency_options };
}

/** The live price a sync leaves for the rung: the base currency at `unit_amount`, and every currency (Stripe echoes the base one too once
 *  `currency_options` is expanded) at the table's amount. `over` replaces whole amounts, by currency, to build a drifted price. */
export function tablePassPrice(passKey: PassKey, id: string, over: Record<string, number | null> = {}): LivePassPrice {
  const amounts = { ...passAmounts(passKey), ...over } as Record<string, number | null>;
  const base = stripePlans.currency;
  return {
    id,
    currency: base,
    unit_amount: amounts[base]!,
    currency_options: Object.fromEntries(Object.entries(amounts).map(([c, a]) => [c, { unit_amount: a }])),
  };
}

/** The stub one-time price ids the pass suites write into `plans` (the literals the sibling suites share), and the rung each one stands for. */
export const STUB_PASS_PRICE_IDS: Readonly<Record<string, PassKey>> = {
  price_test_pass: "event_pass",
  price_test_pass_l: "event_pass_l",
};

/** The default `prices.retrieve` fake: a stub id answers with its rung's in-sync price. Any other id is a test error, loudly. */
export async function retrieveInSyncPassPrice(id: string): Promise<LivePassPrice> {
  const passKey = STUB_PASS_PRICE_IDS[id];
  if (!passKey) throw new Error(`the pass price fake knows no price ${id}`);
  return tablePassPrice(passKey, id);
}
