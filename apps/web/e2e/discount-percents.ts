// The sale percents the discount-switch specs use, and the one property one of them must have. Kept free of `helpers.ts` (a database
// client) and of Playwright so `e2e-price-kit-parity.test.ts` can import it and COUNT what the percents hit; `discount-kit.ts`
// re-exports it for the specs.
//
// NOTHING HERE IS A MONEY LITERAL: a percent is chosen from the band the product itself declares (`discount-products.ts`) and from the
// pack prices the catalogue carries (`stream-credit-packs.ts`).
import { DISCOUNT_PERCENT_MAX, DISCOUNT_PERCENT_MIN } from "../src/lib/discount-products";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "../src/lib/stream-credit-packs";

/**
 * A price sits on a HALF at `percent` when the sale takes off an exact x.5 of a minor unit: `full * percent / 100` has a fractional
 * part of exactly .5, i.e. `full * percent` leaves 50 over 100. That is the ONLY place the price a buyer is SHOWN and the price Stripe
 * CHARGES can part (Stripe rounds the discount half-up, and so does `salePayMinor`), so a sale percent that can never land on one
 * cannot witness the rounding at all. It needs `percent` to carry exactly ONE factor of two when the price is odd: 48, 24 and 72 carry
 * four, three and three, so 0 of 200,000 prices hit a half at any of them; 50 carries one.
 */
export const isHalfCase = (fullMinor: number, percent: number): boolean => (fullMinor * percent) % 100 === 50;

/** The Seazn pack prices in USD, the currency every e2e spec runs in (Playwright's default locale; `price-kit.ts` defaults to it). */
export const USD_PACK_PRICES: readonly number[] = STREAM_CREDIT_PACKS.flatMap((pack) => {
  const amount = streamPackAmountMinor(pack, "usd");
  return amount === undefined ? [] : [amount];
});

// Three DIFFERENT percents, one per product, so a surface that read another product's switch draws the wrong number and a text match
// fails (one shared percent could not tell the pass's switch from Pro's). All three sit inside the declared band.
/** The Event Pass's: the middle of the band (rounded), so it is neither edge and not a round half. */
export const PASS_PERCENT = Math.round((DISCOUNT_PERCENT_MIN + DISCOUNT_PERCENT_MAX) / 2);
/** Pro's: half the pass's, rounded. */
export const PRO_PERCENT = Math.round(PASS_PERCENT / 2);
/**
 * The Seazn credit packs': the lowest in-band percent, other than the two above, at which at least one pack price lands on a HALF
 * (`isHalfCase`), so the walkthrough that buys every pack checks Stripe's rounding where it can differ from the shown price.
 */
export const PACK_PERCENT: number = (() => {
  for (let percent = DISCOUNT_PERCENT_MIN; percent <= DISCOUNT_PERCENT_MAX; percent++) {
    if (percent === PASS_PERCENT || percent === PRO_PERCENT) continue;
    if (USD_PACK_PRICES.some((full) => isHalfCase(full, percent))) return percent;
  }
  throw new Error(
    `discount-percents: no percent in ${DISCOUNT_PERCENT_MIN}-${DISCOUNT_PERCENT_MAX} puts any of the USD pack prices (${USD_PACK_PRICES.join(", ")}) on a half; the pack sale would never witness Stripe's rounding`,
  );
})();

// A guard, not a comment: if a band re-cut collapsed two of these into one, or pushed one out of the band, the specs would stop
// distinguishing the products, so the module refuses to load.
{
  const all = [PASS_PERCENT, PRO_PERCENT, PACK_PERCENT];
  if (new Set(all).size !== all.length || all.some((p) => p < DISCOUNT_PERCENT_MIN || p > DISCOUNT_PERCENT_MAX)) {
    throw new Error(`discount-percents: the sale percents must be distinct and inside ${DISCOUNT_PERCENT_MIN}-${DISCOUNT_PERCENT_MAX}: ${all.join(", ")}`);
  }
}
