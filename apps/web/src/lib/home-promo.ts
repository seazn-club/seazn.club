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
  /** The lime chip and the line beside it, in each language. No line, no pill in that language; no tag, the line alone. */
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

/** What the admin form opens with before anything is saved: the pilot offer, its figure from PILOT_OFFER. Never shown to a visitor unsaved. */
export function homePromoDefault(marketing: Dict): HomePromoText {
  return { tag: t(marketing, "home.promo.tag"), message: t(marketing, "home.promo.message", { months: PILOT_OFFER.proMonths }) };
}

// A base no real link has. A "path" a browser would resolve to another site (`//x`, `/\x`) changes its origin.
const BASE = "https://promo-link.invalid";

/**
 * Is `link` one staff may set: a path on this site, or an https:// address? No whitespace or control characters (a browser drops some of
 * them, so the address it opens is not the one that was read), and no username or password (`https://seaznsports.com@other.example` opens
 * other.example).
 */
export function isPromoLink(link: string): boolean {
  if (link.length > PROMO_LINK_MAX || /[\s\p{Cc}]/u.test(link) || !URL.canParse(link, BASE)) return false;
  const url = new URL(link, BASE);
  return link.startsWith("/") ? url.origin === BASE : link.startsWith("https://") && !url.username && !url.password;
}

/** Where `link` takes a visitor reading in `lang`: a marketing page's path without a language gets theirs, anything else is used as it is. */
export function promoHref(link: string, lang: Locale): string {
  const [path] = link.split(/[?#]/, 1);
  if (!isUnprefixedMarketingPath(path!)) return link;
  return `/${lang}${path === "/" ? link.slice(1) : link}`;
}

/** The pill a visitor reading in `lang` sees at `now`, or null for none. */
export function homePromoPill(promo: HomePromo | null, lang: Locale, now: Date): (HomePromoText & { href: string }) | null {
  if (!promo?.on || (promo.endsAt !== null && now >= new Date(promo.endsAt)) || !promo.message[lang]) return null;
  return { tag: promo.tag[lang], message: promo.message[lang], href: promoHref(promo.link, lang) };
}
