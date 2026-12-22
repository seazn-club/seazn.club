// Hours and opening states in the reader's language. Takes the translator, so the server's pages and the browser's islands say the same.
import type { MessageKey } from "@/lib/messages";
import type { CourtHoursRange } from "@/server/usecases/venues";
import type { VenueDates } from "@/lib/venue-dates";
import { courtNamesInWords, hoursInWords, timesInWords, type HoursLabels } from "@/lib/venue-hours";
import { isAllDay, type OpenRange } from "@/lib/venue-opening";

export type Say = (key: MessageKey, vars?: Record<string, string | number>) => string;

const WEEKDAY_KEYS = [
  "venues.weekday.sun",
  "venues.weekday.mon",
  "venues.weekday.tue",
  "venues.weekday.wed",
  "venues.weekday.thu",
  "venues.weekday.fri",
  "venues.weekday.sat",
] as const;

/** A weekday's short name, 0 = Sunday. */
export const weekdayName = (weekday: number, say: Say): string => say(WEEKDAY_KEYS[weekday]!);

/** A week, one line per group of days. A court with no hours is open all day, as the scheduler has it. */
export function weekLines(hours: readonly CourtHoursRange[], say: Say, locale: string): string[] {
  if (hours.length === 0) return [say("venues.hours.none")];
  const weekdays = WEEKDAY_KEYS.map((k) => say(k)) as unknown as HoursLabels["weekdays"];
  return hoursInWords(hours, { weekdays, everyDay: say("venues.hours.everyDay") }, locale);
}

export function openTodayWords(open: readonly OpenRange[], say: Say, locale: string): string {
  if (open.length === 0) return say("venues.today.closed");
  if (isAllDay(open)) return say("venues.today.allDay");
  return say("venues.today.open", { times: timesInWords(open, locale) });
}

/** Some of a venue's active courts by name, or "All 6 courts". */
export function courtsInWords(ids: readonly string[], courts: readonly { id: string; name: string }[], say: Say, locale: string): string {
  if (courts.length > 1 && ids.length === courts.length) return say("venues.allCourts", { count: courts.length });
  return courtNamesInWords(courts.filter((c) => ids.includes(c.id)).map((c) => c.name), locale);
}

/** What a closure or a special opening does, and to which courts. */
export function datesInWords(dates: VenueDates, courts: readonly { id: string; name: string }[], say: Say, locale: string): string {
  const named = courtsInWords(dates.courtIds, courts, say, locale);
  if (dates.closed) return say("venues.dates.closed", { courts: named });
  return say("venues.dates.open", { courts: named, times: timesInWords([{ open_min: dates.open_min!, close_min: dates.close_min! }], locale) });
}
