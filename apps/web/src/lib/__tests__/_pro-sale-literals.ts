// The Pro first-payment sentences at a 50 percent sale, in every supported currency and both intervals, as LITERALS.
//
// Worked out by hand from the seed's Pro prices and the rule Stripe was measured to apply (Task 0: the discount is the half-up of
// price x percent / 100, and the buyer pays price less it; usd monthly 1499 takes 750 off, so 749). Pasted here, never computed by
// the code under test, so a surface that printed a different figure than the checkout charges is a red. Shared by the copy helper's
// test and the pricing, billing and upgrade page tests so the literals live in ONE place.
import type { Currency } from "@/lib/currency";

export type ProSaleInterval = "monthly" | "annual";

export const PRO_FIRST_PAYMENT_AT_50: readonly (readonly [Currency, ProSaleInterval, string])[] = [
  ["usd", "monthly", "$7.49 for your first month, then $14.99/mo"],
  ["usd", "annual", "$64.49 for your first year, then $128.99/yr"],
  ["eur", "monthly", "€6.49 for your first month, then €12.99/mo"],
  ["eur", "annual", "€54.49 for your first year, then €108.99/yr"],
  ["gbp", "monthly", "£5.49 for your first month, then £10.99/mo"],
  ["gbp", "annual", "£44.49 for your first year, then £88.99/yr"],
  ["inr", "monthly", "₹299.50 for your first month, then ₹599/mo"],
  ["inr", "annual", "₹2,499.50 for your first year, then ₹4,999/yr"],
];

/** The struck list price and the sale price a `<DiscountedPrice>` shows for the same rows ([was, now]). */
export const PRO_WAS_NOW_AT_50: Record<Currency, Record<ProSaleInterval, readonly [string, string]>> = {
  usd: { monthly: ["$14.99", "$7.49"], annual: ["$128.99", "$64.49"] },
  eur: { monthly: ["€12.99", "€6.49"], annual: ["€108.99", "€54.49"] },
  gbp: { monthly: ["£10.99", "£5.49"], annual: ["£88.99", "£44.49"] },
  inr: { monthly: ["₹599", "₹299.50"], annual: ["₹4,999", "₹2,499.50"] },
};
