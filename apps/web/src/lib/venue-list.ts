// The Directory's list of venues: what each row says, and which rows a search keeps. Pure and client-safe.
import type { CourtHoursRange, CourtWithCalendar, VenueWithCourts } from "@/server/usecases/venues";
import { venueDates, weekEnd } from "@/lib/venue-dates";
import { courtsWithoutHours, sharedWeek } from "@/lib/venue-hours";
import { openOn, openTogether, type OpenRange } from "@/lib/venue-opening";

/** A court and a venue as the screens hold them. */
export type Court = Omit<CourtWithCalendar, "org_id">;
export type Venue = Omit<VenueWithCourts, "org_id" | "courts"> & { courts: Court[] };

export interface VenueListRow {
  id: string;
  name: string;
  address: string | null;
  archived: boolean;
  courts: { name: string; archived: boolean }[];
  /** When at least one court is open today. */
  openToday: OpenRange[];
  /** The week its courts share. Empty when none has hours. */
  hours: CourtHoursRange[];
  /** How many courts have another week. */
  ownHours: number;
  /** The courts with no hours, which the scheduler has open all day. */
  noHours: string[];
  closuresThisWeek: number;
}

/** `today` is the organisation's (YYYY-MM-DD on `tz`'s clock). */
export function venueListRows(venues: readonly Venue[], today: string, tz: string): VenueListRow[] {
  return venues.map((v) => {
    const active = v.courts.filter((c) => !c.archived_at);
    const week = sharedWeek(active);
    return {
      id: v.id,
      name: v.name,
      address: v.address,
      archived: v.archived_at !== null,
      courts: v.courts.map((c) => ({ name: c.name, archived: c.archived_at !== null })),
      openToday: openTogether(active.map((c) => openOn(c, today, tz))),
      hours: week.hours,
      ownHours: week.exceptions.length,
      noHours: courtsWithoutHours(active).map((c) => c.name),
      closuresThisWeek: venueDates(active).filter((d) => d.closed && d.to >= today && d.from <= weekEnd(today)).length,
    };
  });
}

/** The rows whose name, or the name of a court on show, has `query` in it. Archived ones only when asked for, and last. */
export function visibleVenues<Row extends Pick<VenueListRow, "name" | "archived" | "courts">>(
  rows: readonly Row[],
  query: string,
  archived: boolean,
): Row[] {
  const q = query.trim().toLowerCase();
  const hits = (name: string) => name.toLowerCase().includes(q);
  return rows
    .filter((v) => (archived || !v.archived) && (hits(v.name) || v.courts.some((c) => (archived || !c.archived) && hits(c.name))))
    .sort((a, b) => Number(a.archived) - Number(b.archived));
}

/**
 * Move a court one place among its venue's active courts. Every court is numbered by its new place, because courts start with the
 * same number: changing two of them would leave the rest where the names put them. Returns the ones whose number changes.
 */
export function moveCourt(courts: readonly Pick<Court, "id" | "sort">[], id: string, by: -1 | 1): { id: string; sort: number }[] {
  const from = courts.findIndex((c) => c.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= courts.length) return [];
  const order = [...courts];
  order.splice(to, 0, ...order.splice(from, 1));
  return order.flatMap((c, sort) => (c.sort === sort ? [] : [{ id: c.id, sort }]));
}

/** Every tag in use on the organisation's courts, archived ones too: most used first, then by name. */
export function rankTagsByCount(venues: readonly { courts: readonly { tags: readonly string[] }[] }[]): string[] {
  const counts = new Map<string, number>();
  for (const tag of venues.flatMap((v) => v.courts.flatMap((c) => c.tags))) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag);
}
