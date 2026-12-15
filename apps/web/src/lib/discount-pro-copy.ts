// The words a buyer reads about the Pro sale (discount switch spec 2026-12-13, Task 4): "$7.49 for your first month, then $14.99/mo", and,
// when staff set a longer sale (plan-billing-redesign PR 6, Task 3), "$7.49 for your first 3 monthly payments, then $14.99/mo".
//
// Pure and client-safe, like lib/discount-price.ts (it calls it): every Pro price surface (the pricing card, the billing page, the
// upgrade page, the paywall gates) builds its first-payment sentence here, so the figure printed is `shownPrice`'s and no surface
// does its own arithmetic. The sentences are dictionary keys (`discount.proFirstMonth` / `discount.proFirstMonths` / `discount.proFirstYear`,
// four locales) with the two amounts as placeholders, so a language can put them where its grammar wants them. Every one of them says the
// return to the list price (`{then}`).
//
// The sale's length (`months`, 1 to 12) is a REQUIRED argument of every function here, so a surface that forgets to carry it fails `tsc`
// instead of quietly saying "first month" over a three-month sale. What each length reads as: monthly with one month is the singular
// sentence; monthly with more names the count; yearly is "your first year" for any length (a yearly invoice is one payment, and the
// coupon covers the first twelve months).
//
// Both amounts are for ONE seat, like the list price every surface already quotes (`proPrice`). A group of several organisations
// pays the discount on the line total at checkout (Task 0 m6); the surfaces say the single-seat figure, as they do for the list price.
import { formatMinor, proPrice, type Currency } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import { isDiscountMonths } from "@/lib/discount-products";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";

export type ProInterval = "monthly" | "annual";

/** A sale length that is not a stored one is refused, never printed: a guessed count on a buy button is worse than an error. */
function assertMonths(months: number): void {
  if (!isDiscountMonths(months)) throw new RangeError(`months must be a whole number from 1 to 12, got ${String(months)}`);
}

/**
 * "{first} for your first month, then {then}/mo" (monthly, one month), "{first} for your first {n} monthly payments, then {then}/mo"
 * (monthly, several) or "{first} for your first year, then {then}/yr" (annual, any length), in the dictionary's language. `first` is the
 * list price less the half-up discount, `then` is the list price.
 *
 * `percent` must be a stored percent (a whole number from 5 to 90) and `months` a stored length (1 to 12): anything else throws
 * `RangeError`, because a guessed price or count on a buy button is worse than an error. A surface with no sale does not call this.
 */
export function proFirstPaymentLine(args: {
  dict: Dict;
  interval: ProInterval;
  currency: Currency;
  percent: number;
  months: number;
  locale?: string;
}): string {
  const { dict, interval, currency, percent, months, locale } = args;
  assertMonths(months);
  const shown = shownPrice(proPrice(interval, currency), percent);
  return proFirstPaymentSentence({
    dict,
    interval,
    months,
    first: formatMinor(shown.payMinor, currency, locale),
    then: formatMinor(shown.fullMinor, currency, locale),
  });
}

/**
 * The same sentence over amounts the caller already holds, as text. `proFirstPaymentLine` builds them from the catalogue price (one seat);
 * a surface that has Stripe's own upcoming invoice (the billing page's summary card, for a group of several organisations) passes THAT
 * invoice's figures instead, and still gets the one place that decides which sentence a sale length reads as: "first month", "first N
 * monthly payments", or "first year". `months` is a stored length (1 to 12): anything else throws, as in `proFirstPaymentLine`.
 */
export function proFirstPaymentSentence(args: { dict: Dict; interval: ProInterval; months: number; first: string; then: string }): string {
  const { dict, interval, months, first, then } = args;
  assertMonths(months);
  const amounts = { first, then };
  if (interval === "annual") return t(dict, "discount.proFirstYear", amounts);
  return months === 1 ? t(dict, "discount.proFirstMonth", amounts) : t(dict, "discount.proFirstMonths", { ...amounts, n: months });
}

/**
 * The line that says WHEN the discount lands on a card that offers the free trial: "The discount applies to your first payment, after your
 * trial." for a one-month sale (today's sentence), and for a longer one the sentence that names both the yearly case and the monthly count.
 */
export function proAfterTrialLine(args: { dict: Dict; months: number }): string {
  const { dict, months } = args;
  assertMonths(months);
  return months === 1 ? t(dict, "discount.afterTrial") : t(dict, "discount.afterTrialMonths", { n: months });
}

/**
 * The one-line monthly Pro price the upgrade gates quote: today's "<price>/mo" with no sale (byte for byte what they printed before the
 * switch existed), the first-payment sentence with one. `months` is required with no sale too, so a caller cannot forget it on the day
 * a sale starts.
 */
export function proPriceLabel(args: { dict: Dict; currency: Currency; percent: number | null; months: number; locale?: string }): string {
  const { dict, currency, percent, months, locale } = args;
  if (percent === null) return `${formatMinor(proPrice("monthly", currency), currency, locale)}/mo`; // price-site: list the no-sale branch, so list is what is charged
  return proFirstPaymentLine({ dict, interval: "monthly", currency, percent, months, locale });
}
