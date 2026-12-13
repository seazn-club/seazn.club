import "server-only";
// The language of a hall TV screen, in ONE place: the page (`tv-page.ts`) and the poll (`view-endpoint.ts`) both resolve it here, so a
// screen's words can never differ between its first paint and its next read (hall TV slideshow plan, Task 7, Review Focus 3).
//
// A hall TV has no visitor cookie and a browser language is whatever the manufacturer shipped, so the language is `?lang=` when it
// names a locale the product ships (the pseudolocale and anything else is not one), else the organisation's default, else English.
import { sql } from "@/lib/db";
import { hasLocale, toLocale, type Locale } from "@/lib/i18n-constants";

/** The locale a visitor asked for with `?lang=`, if it is one the product ships. */
export const askedLocale = (lang: string | undefined): Locale | null => (lang !== undefined && hasLocale(lang) ? lang : null);

/** The organisation's default language: the one read of the organisation these doors make for a language, and only a language leaves it. */
export async function orgLocale(orgId: string): Promise<Locale> {
  const [row] = await sql<{ default_locale: string | null }[]>`select default_locale from organizations where id = ${orgId}`;
  return toLocale(row?.default_locale);
}

/** The language a screen of organisation `orgId` is drawn in: what was asked, else the organisation's own. */
export async function tvLocaleOf(orgId: string, lang: string | undefined): Promise<Locale> {
  return askedLocale(lang) ?? (await orgLocale(orgId));
}
