// What a Seazn credit-pack tile SHOWS while the `stream_credit_packs` sale is on (discount switch spec 2026-12-13, Task 3b).
//
// Pure and client-safe, like lib/discount-price.ts and lib/stream-credit-packs.ts, because both places that draw the tiles are
// client components: the Settings → Credits buy sheet (components/buy-stream-credits.tsx) and the fixture page's Phone tab
// (components/v2/fixture-stream-panel/credits.tsx). They draw the SAME three figures, so they take them from here and nowhere else:
// two tiles disagreeing on what a pack costs after the sale is the defect this module exists to prevent.
//
// The list price is the checkout's own line (`streamPackAmountMinor`, the table `stripe:sync` creates the Stripe price from); the
// sale price is `shownPrice` of it, the same half-up arithmetic Stripe applies. The per-match line is the PRICE THE BUYER PAYS over
// the pack's credits, rounded to the minor unit exactly as `streamPackPerMatchMinor` rounds the list one: a tile that said "£3.74"
// and then "£1.50 per match" (the list figure) would be quoting two different packs. With no sale the two per-match figures are the
// same number, which the test beside this file holds.
//
// `lib/stream-credit-packs.ts` is not edited for this: it is the catalogue and its drift guards, and a sale is not a price.
import { shownPrice } from "@/lib/discount-price";
import { streamPackAmountMinor, type StreamCreditPack } from "@/lib/stream-credit-packs";

export interface ShownStreamPack {
  /** The pack's list price in the checkout's currency, minor units. */
  fullMinor: number;
  /** What the buyer pays: the list price with no sale, else the list price less the sale. */
  payMinor: number;
  /** `payMinor` over the pack's credits, rounded to the minor unit. */
  perMatchMinor: number;
  /** The sale percent, or null when the pack is not on sale. */
  percent: number | null;
}

/**
 * The figures a tile draws for `pack` in `currency`, or `undefined` when the pack's Stripe price carries no amount in that
 * currency (the tile then quotes NO price, never a GBP one: the checkout would refuse the session).
 *
 * `percent` is the sale percent or null. A percent that is neither null nor a stored percent (a whole number from 5 to 90) throws,
 * as `shownPrice` does: a guessed price on a buy sheet is worse than an error, and the only source of a percent is the stored setting.
 */
export function shownStreamPack(pack: StreamCreditPack, currency: string, percent: number | null): ShownStreamPack | undefined {
  const fullMinor = streamPackAmountMinor(pack, currency); // price-site: sale the list amount goes straight into shownPrice below
  if (fullMinor === undefined) return undefined;
  const shown = shownPrice(fullMinor, percent);
  return { fullMinor, payMinor: shown.payMinor, perMatchMinor: Math.round(shown.payMinor / pack.credits), percent: shown.percent };
}
