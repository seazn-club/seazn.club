// The home page promotion: one small pill above the hero's headline that staff write on /admin/settings, for the pilot or any other
// promotion. This module is its pure half (the shape, the link rule, what a visitor sees); lib/home-promo-settings.ts stores and reads it.
import type { Dict, Locale } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { isUnprefixedMarketingPath } from "@/lib/marketing-paths";
import { PILOT_OFFER } from "@/lib/pilot";

export interface HomePromo {
  on: boolean;
  /** Passes `isPromoLink`. */
  link: string;
  /** ISO instant from which the pill is no longer shown, or null for no end. */
  endsAt: string | null;
  /** The lime chip and the line beside it, in each language. An empty one is filled from the dictionary (`homePromoDefault`). */
  tag: Record<Locale, string>;
  message: Record<Locale, string>;
}

export interface HomePromoText {
  tag: string;
  message: string;
}

export const PROMO_TAG_MAX = 16;
export const PROMO_MESSAGE_MAX = 90;
const PROMO_LINK_MAX = 300;

/** The link the admin card opens with. */
export const PROMO_DEFAULT_LINK = "/pilot";

/** What one language says when staff wrote nothing for it: the pilot offer, its figure from PILOT_OFFER. */
export function homePromoDefault(marketing: Dict): HomePromoText {
  return { tag: t(marketing, "home.promo.tag"), message: t(marketing, "home.promo.message", { months: PILOT_OFFER.proMonths }) };
}

// A base no real link has. A "path" a browser would resolve to another site (`//x`, `/\x`, a tab after the slash) changes its origin.
const BASE = "https://promo-link.invalid";

/** Is `link` one staff may set: a path on this site, or an https:// address? */
export function isPromoLink(link: string): boolean {
  if (link.length > PROMO_LINK_MAX || !URL.canParse(link, BASE)) return false;
  return link.startsWith("/") ? new URL(link, BASE).origin === BASE : link.startsWith("https://");
}

/** Where `link` takes a visitor reading in `lang`: a marketing page's path without a language gets theirs, anything else is used as it is. */
export function promoHref(link: string, lang: Locale): string {
  const [path] = link.split(/[?#]/, 1);
  if (!isUnprefixedMarketingPath(path!)) return link;
  return `/${lang}${path === "/" ? link.slice(1) : link}`;
}

/** Is the promotion showing at `now`? */
export function isHomePromoLive(promo: HomePromo | null, now: Date): promo is HomePromo {
  return promo !== null && promo.on && (promo.endsAt === null || now < new Date(promo.endsAt));
}

/** The pill a visitor reading in `lang` sees at `now`, or null for none. */
export function homePromoPill(promo: HomePromo | null, lang: Locale, fallback: HomePromoText, now: Date): (HomePromoText & { href: string }) | null {
  if (!isHomePromoLive(promo, now)) return null;
  const message = promo.message[lang] || fallback.message;
  if (!message) return null;
  return { tag: promo.tag[lang] || fallback.tag, message, href: promoHref(promo.link, lang) };
}
