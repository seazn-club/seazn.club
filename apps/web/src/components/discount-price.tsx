import type { ReactNode } from "react";
import { formatMinor, type Currency } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";

// Option A of the discount switch (spec 2026-12-13): the list price struck through, the sale price beside it, and a small lime
// "N% off" chip. Every buyer surface draws a sale through this one component, so the figures come from `shownPrice` (the same
// half-up arithmetic Stripe applies at checkout) and the words come from the `ui` dictionary's `discount.*` keys.
//
// Deliberately HOOK-FREE and without "use client": it renders unchanged in a server page (the marketing pricing page and home
// ticket) and inside a client island (the console's credit tiles and upgrade gates). It takes the dictionary as a prop, like
// the other price components do, instead of reading a provider: a marketing page has no `DictProvider`, and one would ship the
// whole `ui` catalogue to a page that needs two keys. A console island passes `useDict()`.
//
// With no sale (`percent` null) it returns EXACTLY what the surface printed before the switch existed: the plain `formatMinor`
// text followed by the caller's `suffix`. No wrapper, no attribute. That is what keeps every page byte-identical while every
// switch is off, and it is pinned by the tests beside this file and by the page tests.

/** Which surface the price sits on. Only the struck price changes colour; the chip is lime on night everywhere. */
export type DiscountTone = "light" | "dark";

const WAS_TONE: Record<DiscountTone, string> = {
  // Both clear WCAG 1.4.3's 4.5 on the surface they are for: #bdb4e2 on the night ticket, slate-500 on white.
  dark: "text-[#bdb4e2]",
  light: "text-slate-500",
};

/** How large the struck list price is drawn. `md` is the 17px every marketing surface has always had; `sm` is for a host whose own
 *  body text is smaller than that (a console credit tile's `text-sm` price), where a 17px strike would out-shout the price it sits
 *  beside. Only the strike changes size: the sale price inherits the host's, and the chip is the same everywhere. */
export type DiscountSize = "md" | "sm";

const WAS_SIZE: Record<DiscountSize, string> = { md: "text-[17px]", sm: "text-xs" };

export interface DiscountedPriceProps {
  /** The list price in `currency`'s minor unit. For a line with a quantity above 1, the LINE total (see lib/discount-price.ts). */
  fullMinor: number;
  /** The sale percent, or null when the product is not on sale. */
  percent: number | null;
  currency: Currency;
  /** Passed to `formatMinor`. Left out, it is the English spelling, which is what every marketing price prints today. */
  locale?: string;
  /** The `ui` dictionary the chip and the screen-reader line are read from. Not read when there is no sale. */
  dict: Dict;
  tone?: DiscountTone;
  /** The struck price's size; the medium default is what every surface printed before this prop existed. */
  size?: DiscountSize;
  /** The qualifier that follows the price ("/ event", "/ month"). It sits right after the sale price and may wrap below it
   *  when the box is narrow; the figure itself never splits. */
  suffix?: ReactNode;
}

export function DiscountedPrice({
  fullMinor,
  percent,
  currency,
  locale,
  dict,
  tone = "light",
  size = "md",
  suffix,
}: DiscountedPriceProps) {
  const shown = shownPrice(fullMinor, percent);
  if (shown.percent === null) {
    return (
      <>
        {formatMinor(fullMinor, currency, locale)}
        {suffix}
      </>
    );
  }
  const was = formatMinor(shown.fullMinor, currency, locale);
  return (
    // `whitespace-normal` because the host paragraph is often `whitespace-nowrap` (the ticket's price): this group has to wrap
    // at 320 px, where the struck price, the sale price and the chip do not fit on one line. Only the figures themselves stay
    // whole (`price-now` is nowrap): the qualifier after the sale price ("en une fois", "/ événement") may drop to the next line
    // rather than push the stub or the `overflow-hidden` ticket wider than its box.
    <span className="inline-flex flex-wrap items-baseline gap-x-2.5 gap-y-1 whitespace-normal">
      <s data-testid="price-was" aria-hidden="true" className={`${WAS_SIZE[size]} font-medium decoration-[1.5px] ${WAS_TONE[tone]}`}>
        {was}
      </s>
      <span className="sr-only">{t(dict, "discount.was", { price: was })}</span>
      <span>
        <span data-testid="price-now" className="whitespace-nowrap">
          {formatMinor(shown.payMinor, currency, locale)}
        </span>
        {suffix}
      </span>
      <span
        data-testid="discount-chip"
        className="inline-flex items-center whitespace-nowrap rounded-full bg-lime-400 px-2 py-1 text-[11px] font-bold leading-none tracking-normal normal-case text-night"
      >
        {t(dict, "discount.chip", { percent: shown.percent })}
      </span>
    </span>
  );
}
