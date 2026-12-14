// The words a buyer reads about the Pro sale (discount switch spec 2026-12-13, Task 4): "$7.49 for your first month, then $14.99/mo".
//
// Pure and client-safe, like lib/discount-price.ts (it calls it): every Pro price surface (the pricing card, the billing page, the
// upgrade page, the paywall gates) builds its first-payment sentence here, so the figure printed is `shownPrice`'s and no surface
// does its own arithmetic. The sentences are dictionary keys (`discount.proFirstMonth` / `discount.proFirstYear`, four locales) with
// the two amounts as placeholders, so a language can put them where its grammar wants them.
//
// Both amounts are for ONE seat, like the list price every surface already quotes (`proPrice`). A group of several organisations
// pays the discount on the line total at checkout (Task 0 m6); the surfaces say the single-seat figure, as they do for the list price.
import { formatMinor, proPrice, type Currency } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";

export type ProInterval = "monthly" | "annual";

/**
 * "{first} for your first month, then {then}/mo" (monthly) or "{first} for your first year, then {then}/yr" (annual), in the
 * dictionary's language. `first` is the list price less the half-up discount, `then` is the list price.
 *
 * `percent` must be a stored percent (a whole number from 5 to 90): anything else throws `RangeError` out of `shownPrice`, because a
 * guessed price on a buy button is worse than an error. A surface with no sale does not call this.
 */
export function proFirstPaymentLine(args: { dict: Dict; interval: ProInterval; currency: Currency; percent: number; locale?: string }): string {
  const { dict, interval, currency, percent, locale } = args;
  const shown = shownPrice(proPrice(interval, currency), percent);
  return t(dict, interval === "monthly" ? "discount.proFirstMonth" : "discount.proFirstYear", {
    first: formatMinor(shown.payMinor, currency, locale),
    then: formatMinor(shown.fullMinor, currency, locale),
  });
}

/**
 * The one-line monthly Pro price the upgrade gates quote: today's "<price>/mo" with no sale (byte for byte what they printed before the
 * switch existed), the first-month sentence with one.
 */
export function proPriceLabel(args: { dict: Dict; currency: Currency; percent: number | null; locale?: string }): string {
  const { dict, currency, percent, locale } = args;
  if (percent === null) return `${formatMinor(proPrice("monthly", currency), currency, locale)}/mo`; // price-site: list the no-sale branch, so list is what is charged
  return proFirstPaymentLine({ dict, interval: "monthly", currency, percent, locale });
}
