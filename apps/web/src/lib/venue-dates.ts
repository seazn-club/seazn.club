// Dates on a venue's courts, closures and special openings alike, and the words for them. The database holds one row per court per
// date; an organiser thinks "the hall is shut from Friday to Saturday". Pure and client-safe. Every day here is a calendar day
// (YYYY-MM-DD) on the organisation's clock: "today" comes from the server.
import type { CourtException } from "@/server/usecases/venues";
import { intlLocaleFor } from "@/lib/public-date-locale";
import { addYmdDays } from "@/lib/zoned-datetime";

export interface VenueDates extends Omit<CourtException, "date"> {
  from: string;
  to: string;
  courtIds: string[];
}

/** The active courts' dates, oldest first: one entry for one rule on the same courts over following days. */
export function venueDates(
  courts: readonly { id: string; archived_at?: string | null; exceptions: readonly CourtException[] }[],
): VenueDates[] {
  const byRule = new Map<string, VenueDates>();
  for (const court of courts) {
    if (court.archived_at) continue;
    for (const { date, closed, open_min, close_min } of court.exceptions) {
      const key = `${date} ${closed} ${open_min} ${close_min}`;
      const row = byRule.get(key) ?? { from: date, to: date, courtIds: [], closed, open_min, close_min };
      row.courtIds.push(court.id);
      byRule.set(key, row);
    }
  }
  const out: VenueDates[] = [];
  for (const row of [...byRule.values()].sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : (a.open_min ?? 0) - (b.open_min ?? 0)))) {
    const before = out.find((o) => addYmdDays(o.to, 1) === row.from && sameRule(o, row));
    if (before) before.to = row.to;
    else out.push(row);
  }
  return out;
}

const sameRule = (a: VenueDates, b: VenueDates): boolean =>
  a.closed === b.closed && a.open_min === b.open_min && a.close_min === b.close_min && a.courtIds.join() === b.courtIds.join();

/** The last day of the week `today` is in. A week runs Monday to Sunday. */
export function weekEnd(today: string): string {
  const sunday0 = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addYmdDays(today, (7 - sunday0) % 7);
}

/** What is left of this week's Saturday and Sunday. */
export function thisWeekend(today: string): { from: string; to: string } {
  const to = weekEnd(today);
  const saturday = addYmdDays(to, -1);
  return { from: today > saturday ? today : saturday, to };
}

/** Days from `from` to `to`, both counted. 0 for a range that is unfinished or runs backwards. */
export function daysInRange(from: string, to: string): number {
  if (!from || !to || to < from) return 0;
  return (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
}

/** "Fri 25 Dec", or "Fri 25 Dec – Sat 26 Dec". The year is there only when it is not `today`'s. */
export function dateRangeInWords(from: string, to: string, today: string, locale: string): string {
  const day = (ymd: string) =>
    new Intl.DateTimeFormat(intlLocaleFor(locale), {
      timeZone: "UTC",
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(ymd.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
    }).format(new Date(`${ymd}T00:00:00Z`));
  return from === to ? day(from) : `${day(from)} – ${day(to)}`;
}

/** Several days in words, the ones that follow each other as a range. */
export function daysInWords(days: readonly string[], today: string, locale: string): string {
  const runs: { from: string; to: string }[] = [];
  for (const day of [...days].sort()) {
    const last = runs.at(-1);
    if (last && addYmdDays(last.to, 1) === day) last.to = day;
    else runs.push({ from: day, to: day });
  }
  return new Intl.ListFormat(intlLocaleFor(locale), { style: "long", type: "conjunction" }).format(
    runs.map((r) => dateRangeInWords(r.from, r.to, today, locale)),
  );
}
