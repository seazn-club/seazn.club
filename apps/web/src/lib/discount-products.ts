// The sale switch's closed product list and percent rule (discount switch spec 2026-12-13).
//
// Deliberately its own module with ZERO imports, like lib/platform-fee.ts: the admin card (client code) and the
// server writer decide "which products" and "which percents" from this one file, and the card must not pull the
// database, Redis or Stripe clients into its bundle.

/**
 * The three things staff can put on sale. Each is one key in `platform_settings`: `discount.<product>`.
 *
 * Seazn credit packs (the match-credit packs), the Pro subscription and the Event Pass. The AI credit packs are NOT
 * here: they keep their promotion-code box at checkout and have no switch.
 */
export const DISCOUNT_PRODUCTS = ["stream_credit_packs", "pro", "event_pass"] as const;

export type DiscountProduct = (typeof DISCOUNT_PRODUCTS)[number];

/** The lowest percent a sale may take off. Below this a banner is noise. */
export const DISCOUNT_PERCENT_MIN = 5;

/** The highest. Never 100: a free product is not a sale, and Stripe would accept it. */
export const DISCOUNT_PERCENT_MAX = 90;

/**
 * A percent the switch will store and charge: a whole number from 5 to 90.
 *
 * A type guard on `unknown` because its callers are a zod-parsed body AND a jsonb row someone may have edited by hand,
 * and neither may be trusted to be a number. `Number()` is not the test (`Number("")` and `Number(null)` are a finite
 * 0): only a JSON number qualifies, and a numeric string is refused for the same reason `decodeFeePercent` refuses one.
 */
export function isDiscountPercent(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= DISCOUNT_PERCENT_MIN && x <= DISCOUNT_PERCENT_MAX;
}

/** The shortest Pro sale: one month, which is also what a sale stored before `months` existed is read as. */
export const DISCOUNT_MONTHS_MIN = 1;

/** The longest. A year: past that a "sale" is a permanent price, and the buyer copy only words the first year. */
export const DISCOUNT_MONTHS_MAX = 12;

/** What a Pro sale lasts when staff do not say, and what a legacy `discount.pro` row (no `months`) reads as. */
export const DISCOUNT_MONTHS_DEFAULT = 1;

/**
 * A length the Pro sale will store and mint a coupon for: a whole number of months from 1 to 12. Pro only: the packs and
 * the pass are single payments and carry no months. A type guard on `unknown` for the same reason as `isDiscountPercent`:
 * only a JSON number qualifies, never a numeric string, `null` or `""`.
 */
export function isDiscountMonths(x: unknown): x is number {
  return typeof x === "number" && Number.isInteger(x) && x >= DISCOUNT_MONTHS_MIN && x <= DISCOUNT_MONTHS_MAX;
}

/** Staff-facing English (the admin stays English): what the card and the Stripe coupon name call each product. */
export const DISCOUNT_PRODUCT_LABEL: Record<DiscountProduct, string> = {
  stream_credit_packs: "Seazn credit packs",
  pro: "Pro subscription",
  event_pass: "Event Pass",
};
