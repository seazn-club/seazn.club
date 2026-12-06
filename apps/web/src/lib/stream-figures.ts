// lib/stream-figures.ts — the two streaming figures the marketing pages quote, read from their authorities.
//
//   * how long ONE credit's match may run: `MAX_DURATION_MINUTES` (server/relay/config.ts, the hard cap the relay enforces and
//     the DDL's CHECK ceiling carries), shown in hours;
//   * the sizes of the credit packs on sale: `STREAM_CREDIT_PACKS` (lib/stream-credit-packs.ts, the one catalogue the checkout,
//     the webhook and the Phone tab read).
//
// A page that types "3 hours" or "1 · 5 · 20" is a second authority for either, and the day the cap or a pack changes it keeps
// saying the old number (the streaming page's ticket, its FAQ, the comparison table's note and the home flow's price line all
// did). Both modules this reads are pure data with no server-only import, so a marketing page may import them.
import { MAX_DURATION_MINUTES } from "@/server/relay/config";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";

/** The match length a credit covers, in hours, formatted for the page's locale (180 minutes -> "3", 150 -> "2.5" / "2,5").
 *  The dictionary supplies the unit ("up to {hours} hours"). Throws on a duration that is not a positive finite number, so a
 *  bad constant fails the page build rather than printing "NaN hours". */
export function streamLengthHours(locale?: string): string {
  if (!Number.isFinite(MAX_DURATION_MINUTES) || MAX_DURATION_MINUTES <= 0) {
    throw new Error(`stream length: MAX_DURATION_MINUTES is ${MAX_DURATION_MINUTES}, not a positive number of minutes`);
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(MAX_DURATION_MINUTES / 60);
}

/** The pack sizes as one line, in catalogue order: "1 · 5 · 20". Throws on an empty catalogue rather than printing a blank. */
export function streamPackLine(): string {
  if (STREAM_CREDIT_PACKS.length === 0) throw new Error("stream packs: no stream credit packs to quote");
  return STREAM_CREDIT_PACKS.map((p) => p.credits).join(" · ");
}
