// lib/stream-figures.ts — the streaming figures that pages and screens quote, read from their authorities.
//
//   * how long ONE credit's match may run: `MAX_DURATION_MINUTES` (server/relay/config.ts, the hard cap the relay enforces and
//     the DDL's CHECK ceiling carries), said in hours or minutes with the locale's plural (`streamLength`);
//   * the sizes of the credit packs on sale: `STREAM_CREDIT_PACKS` (lib/stream-credit-packs.ts, the one catalogue the checkout,
//     the webhook and the Phone tab read);
//   * the free-restart rule: `CREDIT_REUSE_HOURS` and `FREE_RESTARTS_PER_WINDOW` (server/relay/config.ts, what admission and
//     the go-live charge judge with), for the Phone tab's rules line and the help pages (`streamRestartRule`).
//
// A page that types "3 hours" or "1 · 5 · 20" is a second authority for either, and the day the cap or a pack changes it keeps
// saying the old number (the streaming page's ticket, its FAQ, the comparison table's note and the home flow's price line all
// did). Both modules this reads are pure data with no server-only import, so a marketing page may import them.
import { CREDIT_REUSE_HOURS, FREE_RESTARTS_PER_WINDOW, MAX_DURATION_MINUTES } from "@/server/relay/config";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural } from "@/lib/i18n-runtime";

/** The two dictionary plural families `streamLength` says a duration in (each has a `.one` and a `.other`). */
export interface LengthKeys {
  hours: string;
  minutes: string;
}
/** Where the marketing pages keep the unit words (`marketing.json`). The default. */
export const MARKETING_LENGTH_KEYS: LengthKeys = { hours: "pricing.streams.matchHours", minutes: "pricing.streams.matchMinutes" };
/** Where the in-product surfaces keep them (`ui.json`): the buy tiles, the Phone tab's ended chip. A component
 *  reads its `ui` dictionary with `useDict()`, which does not hold the marketing keys. Same words, same plural rule. */
export const UI_LENGTH_KEYS: LengthKeys = { hours: "stream.credits.length.hours", minutes: "stream.credits.length.minutes" };

/**
 * The match length a credit covers, as the page's words: "3 hours", "1 hour", "1,5 heure", "100 minutes". The sentences that
 * quote it carry a `{length}` placeholder, so the unit and its plural live here and in the dictionary, never beside the figure.
 *
 * THE RULE: said in HOURS when the cap is at least an hour and exact to one decimal (a multiple of 6 minutes: 60, 90, 150, 180,
 * 126), and in MINUTES otherwise (45, 100), so a figure is never rounded: 100 minutes reads "100 minutes", not "1.7 hours" (that
 * would be 102). The unit word is a dictionary plural (`pricing.streams.matchHours` / `matchMinutes`, `.one` / `.other`) picked
 * by Intl.PluralRules for the locale, so French takes the singular below 2 ("1,5 heure") and English does not ("1.5 hours"); the
 * number is formatted in the locale's own decimal mark. Throws on a cap that is not a positive whole number of minutes, so a
 * bad constant fails the page build rather than printing "NaN hours".
 */
export function streamLength(dict: Dict, locale: Locale, keys: LengthKeys = MARKETING_LENGTH_KEYS): string {
  const minutes = MAX_DURATION_MINUTES;
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new Error(`stream length: MAX_DURATION_MINUTES is ${minutes}, not a positive whole number of minutes`);
  }
  const inHours = minutes >= 60 && minutes % 6 === 0;
  const value = inHours ? minutes / 60 : minutes;
  const count = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
  // `plural` selects on the NUMBER (so 1,5 is French singular) and interpolates `{count}`; the formatted string overrides it.
  return plural(dict, inHours ? keys.hours : keys.minutes, value, locale, { count });
}

/** The free-restart rule (W23) as words: how long after a credit is used the same match restarts free, said in the locale's
 *  hour words (`keys.hours`, "24 hours"), and how many times. The sentences that quote them carry `{window}` and `{count}`. */
export function streamRestartRule(dict: Dict, locale: Locale, keys: LengthKeys): { window: string; times: number } {
  return { window: plural(dict, keys.hours, CREDIT_REUSE_HOURS, locale), times: FREE_RESTARTS_PER_WINDOW };
}

/** The pack sizes as one line, in catalogue order: "1 · 5 · 20". Throws on an empty catalogue rather than printing a blank. */
export function streamPackLine(): string {
  if (STREAM_CREDIT_PACKS.length === 0) throw new Error("stream packs: no stream credit packs to quote");
  return STREAM_CREDIT_PACKS.map((p) => p.credits).join(" · ");
}
