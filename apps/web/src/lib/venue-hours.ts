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

/** Active courts that have the same weekly hours. */
export interface HourGroup {
  hours: CourtHoursRange[];
  courtIds: string[];
}

/** The weeks a venue's active courts have, most common first; on a tie, the week of the earliest-created court. */
function weeksOf(
  courts: readonly { id: string; created_at: string; hours: readonly CourtHoursRange[]; archived_at?: string | null }[],
): HourGroup[] {
  const weeks = new Map<string, HourGroup>();
  // Oldest first, so of two equally common weeks the first one met is the earliest court's. `new Date` because the driver
  // hands a timestamptz over as a Date, whatever the row type says; the id settles two courts created in the same instant.
  const oldestFirst = courts
    .filter((c) => !c.archived_at && c.hours.length > 0)
    .sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at) || (a.id < b.id ? -1 : 1));
  for (const court of oldestFirst) {
    const hours = [...court.hours].sort(byDayAndTime);
    const key = weekKey(hours);
    const week = weeks.get(key) ?? { hours, courtIds: [] };
    week.courtIds.push(court.id);
    weeks.set(key, week);
  }
  return [...weeks.values()].sort((a, b) => b.courtIds.length - a.courtIds.length);
}

/** Two weeks are the same when their keys are, whatever order their rows come in. */
export const weekKey = (hours: readonly CourtHoursRange[]): string =>
  [...hours].sort(byDayAndTime).map((h) => `${h.weekday}:${h.open_min}-${h.close_min}`).join();

/**
 * The most common non-empty week among a venue's active courts. On a tie, the week of the earliest-created court. No court
 * with hours means no shared week: every list is empty.
 */
export function sharedWeek(courts: Parameters<typeof weeksOf>[0]): SharedWeek {
  const [shared, ...others] = weeksOf(courts);
  if (!shared) return { hours: [], followers: [], exceptions: [] };
  const own = new Set(others.flatMap((w) => w.courtIds));
  return {
    hours: shared.hours,
    followers: shared.courtIds,
    exceptions: courts.filter((c) => own.has(c.id)).map((c) => c.id),
  };
}

/** The active courts with none set, which the scheduler has open all day. */
export const courtsWithoutHours = <C extends { archived_at?: string | null; hours: readonly unknown[] }>(courts: readonly C[]): C[] =>
  courts.filter((c) => !c.archived_at && c.hours.length === 0);

/** A venue's active courts by weekly hours: the shared week, the other weeks, then the courts with none set. */
export function hourGroups(courts: Parameters<typeof weeksOf>[0]): HourGroup[] {
  const inOrder = (ids: readonly string[]) => courts.filter((c) => ids.includes(c.id)).map((c) => c.id);
  const none = courtsWithoutHours(courts).map((c) => c.id);
  return [
    ...weeksOf(courts).map((w) => ({ hours: w.hours, courtIds: inOrder(w.courtIds) })),
    ...(none.length > 0 ? [{ hours: [], courtIds: none }] : []),
  ];
}

/** Minutes since midnight as HH:MM. The end of the day is 24:00, not 00:00. */
export const clock = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** The days of a week as an organiser reads it, in `CourtHoursRange.weekday` numbers. */
export const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0] as const;

/** One day's opening times: "09:00–12:00 and 14:00–18:00". */
export function timesInWords(ranges: readonly Pick<CourtHoursRange, "open_min" | "close_min">[], locale: string): string {
  return new Intl.ListFormat(intlLocaleFor(locale), { style: "long", type: "conjunction" }).format(
    ranges.map((r) => `${clock(r.open_min)}–${clock(r.close_min)}`),
  );
}

/** Court names as a list, a run of three or more numbered ones shortened: "Court 1–4 and Show Court". */
export function courtNamesInWords(names: readonly string[], locale: string): string {
  const runs: { first: string; prefix: string; to: number; names: string[] }[] = [];
  for (const name of names) {
    // A leading zero is part of the name, so "Court 01" is not number 1.
    const [, prefix = name, digits = ""] = /^(.*\s)([1-9]\d*)$/.exec(name) ?? [];
    const n = digits === "" ? NaN : Number(digits);
    const last = runs.at(-1);
    if (last && last.prefix === prefix && last.to + 1 === n) {
      last.to = n;
      last.names.push(name);
    } else runs.push({ first: name, prefix, to: n, names: [name] });
  }
  return new Intl.ListFormat(intlLocaleFor(locale), { style: "long", type: "conjunction" }).format(
    runs.flatMap((r) => (r.names.length > 2 ? [`${r.first}–${r.to}`] : r.names)),
  );
}

/**
 * Weekly hours as lines, one per run of consecutive days with the same hours, Monday first: "Mon–Fri 09:00–22:00",
 * "Sat 09:00–12:00 and 14:00–18:00". A day with no hours is left out. No hours at all is no lines: that court is open all
 * day, and it is the caller's place to say so.
 */
export function hoursInWords(hours: readonly CourtHoursRange[], labels: HoursLabels, locale: string): string[] {
  const runs: { first: number; last: number; times: string }[] = [];
  let previous = "";
  for (const day of MONDAY_FIRST) {
    const ranges = hours.filter((h) => h.weekday === day).sort(byDayAndTime);
    const times = timesInWords(ranges, locale);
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
