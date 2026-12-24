// The pure half of the time zone note (`components/org-time-zone-note.tsx`): which zone the browser may offer, and what one real
// match reads before and after the organisation's zone is set. Isomorphic and DOM-free, so both halves are testable in node.
import { intlLocaleFor } from "@/lib/public-date-locale";
import { isValidIana } from "@/lib/tz";

/** The zones that mean "UTC" - the clock every time is already read on, so offering one as an answer would change nothing. */
const UTC_NAMES: ReadonlySet<string> = new Set([
  "UTC",
  "Etc/UTC",
  "Etc/UCT",
  "UCT",
  "Etc/GMT",
  "GMT",
  "Etc/Universal",
  "Universal",
  "Etc/Zulu",
  "Zulu",
]);

/** The browser's zone as the note may offer it: a real zone that is not UTC. Null for UTC and for a browser that does not know its
 *  own, in which case the note offers the chooser alone. `reported` is what `Intl` said, or undefined. */
export function offerableBrowserZone(reported: string | null | undefined): string | null {
  if (!reported || !isValidIana(reported) || UTC_NAMES.has(reported)) return null;
  return reported;
}

/** One moment as a person reads it on a clock: "Sat 16 Jan, 09:00", in `locale`, on `tz`. */
export function momentOnClock(iso: string, tz: string, locale: string): string {
  return new Date(iso).toLocaleString(intlLocaleFor(locale), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: tz,
  });
}

/** What the note's example match reads today (in UTC, as every page shows it) and what it will read once the organisation is on `tz`. */
export function exampleShift(iso: string, tz: string, locale: string): { before: string; after: string } {
  return { before: momentOnClock(iso, "UTC", locale), after: momentOnClock(iso, tz, locale) };
}
