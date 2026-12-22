// A venue's opening hours, read from its courts. Venues store no hours of their own: the "shared week" is the week most of
// its courts have, found by comparing rows, never stored. Pure and client-safe.
import type { CourtHoursRange } from "@/server/usecases/venues";
import { intlLocaleFor } from "@/lib/public-date-locale";

export interface SharedWeek {
  hours: CourtHoursRange[];
  /** Courts whose hours are the shared week. */
  followers: string[];
  /** Courts with hours of their own. A court with none set is in neither list. */
  exceptions: string[];
}

/** The words `hoursInWords` needs, from the caller's dictionary. */
export interface HoursLabels {
  /** Short day names, 0 = Sunday as in `CourtHoursRange.weekday`. */
  weekdays: readonly [string, string, string, string, string, string, string];
  everyDay: string;
}

const byDayAndTime = (a: CourtHoursRange, b: CourtHoursRange): number =>
  a.weekday - b.weekday || a.open_min - b.open_min;

/**
 * The most common non-empty week among a venue's active courts. On a tie, the week of the earliest-created court. No court
 * with hours means no shared week: every list is empty.
 */
export function sharedWeek(
  courts: readonly { id: string; created_at: string; hours: readonly CourtHoursRange[]; archived_at?: string | null }[],
): SharedWeek {
  const weeks = new Map<string, { hours: CourtHoursRange[]; courtIds: string[] }>();
  // Oldest first, so of two equally common weeks the first one met is the earliest court's. `new Date` because the driver
  // hands a timestamptz over as a Date, whatever the row type says; the id settles two courts created in the same instant.
  const oldestFirst = courts
    .filter((c) => !c.archived_at && c.hours.length > 0)
    .sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at) || (a.id < b.id ? -1 : 1));
  for (const court of oldestFirst) {
    const hours = [...court.hours].sort(byDayAndTime);
    const key = hours.map((h) => `${h.weekday}:${h.open_min}-${h.close_min}`).join();
    const week = weeks.get(key) ?? { hours, courtIds: [] };
    week.courtIds.push(court.id);
    weeks.set(key, week);
  }
  let shared: { hours: CourtHoursRange[]; courtIds: string[] } | undefined;
  for (const week of weeks.values()) {
    if (!shared || week.courtIds.length > shared.courtIds.length) shared = week;
  }
  if (!shared) return { hours: [], followers: [], exceptions: [] };
  const followers = shared.courtIds;
  return {
    hours: shared.hours,
    followers,
    exceptions: oldestFirst.map((c) => c.id).filter((id) => !followers.includes(id)),
  };
}

/** Minutes since midnight as HH:MM. The end of the day is 24:00, not 00:00. */
const clock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;

/**
 * Weekly hours as lines, one per run of consecutive days with the same hours, Monday first: "Mon–Fri 09:00–22:00",
 * "Sat 09:00–12:00 and 14:00–18:00". A day with no hours is left out. No hours at all is no lines: that court is open all
 * day, and it is the caller's place to say so.
 */
export function hoursInWords(hours: readonly CourtHoursRange[], labels: HoursLabels, locale: string): string[] {
  const list = new Intl.ListFormat(intlLocaleFor(locale), { style: "long", type: "conjunction" });
  const runs: { first: number; last: number; times: string }[] = [];
  let previous = "";
  for (const day of MONDAY_FIRST) {
    const ranges = hours.filter((h) => h.weekday === day).sort(byDayAndTime);
    const times = list.format(ranges.map((h) => `${clock(h.open_min)}–${clock(h.close_min)}`));
    if (times !== "" && times === previous) runs.at(-1)!.last = day;
    else if (times !== "") runs.push({ first: day, last: day, times });
    previous = times;
  }
  return runs.map(({ first, last, times }) => {
    if (first === MONDAY_FIRST[0] && last === MONDAY_FIRST[6]) return `${labels.everyDay} ${times}`;
    const name = labels.weekdays[first]!;
    return `${first === last ? name : `${name}–${labels.weekdays[last]!}`} ${times}`;
  });
}
