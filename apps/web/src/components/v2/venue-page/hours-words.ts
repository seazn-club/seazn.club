// Hours and opening states in the reader's language. Takes the translator, so the server's pages and the browser's islands say the same.
import type { MessageKey } from "@/lib/messages";
import type { CourtHoursRange } from "@/server/usecases/venues";
import { hoursInWords, timesInWords, type HoursLabels } from "@/lib/venue-hours";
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
