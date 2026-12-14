// The plain-text price of a product on sale (discount switch spec 2026-12-13, Task 3c): "$14.99 (50% off)".
//
// Pure and client-safe, like lib/discount-price.ts (it calls it). The struck-through price and the lime chip of option A are a COMPONENT
// (`components/discount-price`), and a component cannot go where a string must: a card-menu label, a button label, a dictionary
// sentence with a `{price}` slot ("Event Pass - from {price} one-time"). Those slots take this instead: the buyer's price from
// `shownPrice`, the same half-up arithmetic Stripe applies at checkout, followed by the dictionary's own "N% off" (`discount.chip`, the
// words the chip prints) in brackets. The struck list price is left out on purpose: a string slot has no strike, and "was $29.99 now
// $14.99" in a button is the longer way to say the same thing.
//
// With no sale (`percent` null) it is `formatMinor`'s text, character for character, so every slot reads exactly as it did before the
// switch existed. A percent that is neither null nor a stored percent throws (see `discountMinor`): it is never read as "no sale".
import { formatMinor, type Currency } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";

export function inlineSalePrice(args: { fullMinor: number; percent: number | null; currency: Currency; dict: Dict; locale?: string }): string {
  const { fullMinor, percent, currency, dict, locale } = args;
  const shown = shownPrice(fullMinor, percent);
  if (shown.percent === null) return formatMinor(fullMinor, currency, locale);
  return `${formatMinor(shown.payMinor, currency, locale)} (${t(dict, "discount.chip", { percent: shown.percent })})`;
}
