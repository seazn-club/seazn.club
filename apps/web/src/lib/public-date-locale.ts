/**
 * The `Intl` locale tag a page writes dates and times in, for a reader or an
 * org whose locale is `locale`. Public pages and staff screens alike (the file
 * name is from when only the public ones used it).
 *
 * English is day-month (owner ruling, 2026-09-16): "1 Sept 2026", never the
 * US "Sep 1, 2026" that bare "en" gives `Intl`. `lib/format.ts` pins en-GB as
 * this repo's display locale for the same reason. Every other org locale is
 * used as given; only bare "en" is ambiguous.
 *
 * ONE rule, in one place. Most callers reach it through a helper that already
 * applies it, and pass the app locale as it is: `lib/day-label.ts` (the board
 * and the run sheet), `ClientTime` (`components/client-time.tsx`), the
 * `fmtPublic*` functions of `lib/format.ts`, and `formatPublicInstant` below.
 * A screen that calls `Intl` itself wraps its locale here. No imports, so a
 * client island can use it.
 */
export function intlLocaleFor(locale: string): string {
  return locale === "en" ? "en-GB" : locale;
}

/**
 * An ISO instant in the org's locale and the VENUE's zone, never the runtime's.
 * An unknown zone falls back to UTC rather than throwing into a render (the
 * `lib/format.ts` rule). Null for a null or unparseable instant. The locale
 * goes through `intlLocaleFor`: an English org reads day-month ("Sat 5 Sept"),
 * never bare en's US order (owner ruling 2026-09-16).
 *
 * Moved here from `components/public-site/player-matches.tsx` (plan P6): that
 * module is "use client", and a server component cannot call a function a
 * client module exports. Still import-free, so an island can use it too.
 */
export function formatPublicInstant(
  locale: string,
  tz: string,
  iso: string | null,
  opts: Intl.DateTimeFormatOptions,
): string | null {
  if (iso === null) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  try {
    return new Intl.DateTimeFormat(intlLocaleFor(locale), { timeZone: tz, ...opts }).format(ms);
  } catch {
    return new Intl.DateTimeFormat(intlLocaleFor(locale), { timeZone: "UTC", ...opts }).format(ms);
  }
}

/** The day of an instant, with its year when that is not this one: "15 Dec", "15 Dec 2025". Null as above. */
export function formatPublicDay(locale: string, tz: string, iso: string | null): string | null {
  const yearOf = (at: string | null) => formatPublicInstant("en", tz, at, { year: "numeric" });
  const thisYear = yearOf(iso) === yearOf(new Date().toISOString());
  return formatPublicInstant(locale, tz, iso, { day: "numeric", month: "short", ...(thisYear ? {} : { year: "numeric" }) });
}
