// The shown-price function of the discount switch (spec 2026-12-13): what a buyer is SHOWN for a product that is on sale.
//
// Pure and client-safe, like lib/discount-products.ts: no `server-only`, no database, no Stripe. Every buyer surface (the pricing
// page, the home ticket, the console's credit tiles and upgrade gates, the Pro card) computes its sale price here and nowhere
// else, so the figure on the screen and the figure Stripe charges cannot be two calculations.
//
// The rule, from the global constraints and measured against Stripe's own Checkout in Task 0 (48 currency x product x percent
// rows, 0 differ): the discount is `price x percent / 100` ROUNDED HALF UP in the currency's minor unit, and the buyer pays
// `price - discount`. 1499 at 50% takes 750 off (749.5 is a half), so the buyer is shown, and charged, 749.
//
// Two things this function deliberately does not do:
//  - It never reads a Checkout Session's `amount_discount`. A trial Pro session reports 0 there while the sale still applies at
//    the first paid invoice, so the session cannot say what a buyer will pay; the list price and the percent can.
//  - It prices ONE unit. A line with a quantity above 1 is discounted as a line total by Stripe (3 x 1499 at 50% is 2249 off, half
//    up of 2248.5, not 3 x 750), so a caller showing a multi-unit total passes the line total as `fullMinor`.
import { isDiscountPercent } from "@/lib/discount-products";

/**
 * The amount a `percent` sale takes OFF `fullMinor`, in minor units, rounded half up.
 *
 * Integer arithmetic only: `floor((full x percent x 2 + 100) / 200)` is `floor(full x percent / 100 + 1/2)` without a float in
 * sight, so there is no drift to argue about (0.1 + 0.2 style) and no dependence on how `Math.round` treats a negative.
 *
 * Throws `RangeError` when `percent` is not a stored percent (a whole number from 5 to 90: `isDiscountPercent`), or when
 * `fullMinor` is not a positive whole number of minor units whose arithmetic stays in the safe-integer range. A caller that
 * reaches either has a bug (a typed-string percent, a missing price read as 0), and a guessed price on a buy sheet is worse
 * than an error.
 */
export function discountMinor(fullMinor: number, percent: number): number {
  if (!isDiscountPercent(percent)) {
    throw new RangeError(`discountMinor: ${String(percent)} is not a discount percent (a whole number from 5 to 90)`);
  }
  if (!Number.isInteger(fullMinor) || fullMinor <= 0 || !Number.isSafeInteger(fullMinor * percent * 2 + 100)) {
    throw new RangeError(`discountMinor: ${String(fullMinor)} is not a positive whole amount of minor units`);
  }
  return Math.floor((fullMinor * percent * 2 + 100) / 200);
}

export interface ShownPrice {
  /** The list price, untouched. */
  fullMinor: number;
  /** What the buyer pays: the list price when there is no sale, else the list price less the half-up discount. */
  payMinor: number;
  /** The sale percent that produced `payMinor`, or null when the product is not on sale. */
  percent: number | null;
}

/**
 * What a buyer is shown: `percent` null (no sale) is the list price unchanged, anything else is `discountMinor` taken off.
 * A percent that is neither null nor a stored percent throws (see `discountMinor`); it is never read as "no sale".
 */
export function shownPrice(fullMinor: number, percent: number | null): ShownPrice {
  if (percent === null) return { fullMinor, payMinor: fullMinor, percent: null };
  return { fullMinor, payMinor: fullMinor - discountMinor(fullMinor, percent), percent };
}
