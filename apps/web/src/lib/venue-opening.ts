// When a court is open on one day, for the screens that show it. Pure and client-safe.
//
// The rule is the scheduler's own (`usableWindows`): a date replaces that day's weekly hours, a court with no hours at all is open all
// day, and one with hours is closed on the days it has none for. This file only turns its instants into minutes on the organisation's
// clock (1440 is the end of the day).
import { usableWindows } from "@seazn/engine/scheduling/court-windows";
import type { CourtException, CourtHoursRange } from "@/server/usecases/venues";
import { zonedDateInput, zonedTimeInput } from "@/lib/zoned-datetime";

export type OpenRange = Pick<CourtHoursRange, "open_min" | "close_min">;

const DAY_END = 24 * 60;

/** Minutes since midnight on `tz`'s clock. */
export function minuteOfDay(at: number, tz: string): number {
  const [hours, minutes] = zonedTimeInput(at, tz).split(":").map(Number);
  return hours! * 60 + minutes!;
}

/** When the court is open on `day` (YYYY-MM-DD), in order. Empty: closed all day. */
export function openOn(
  court: { id: string; hours: readonly CourtHoursRange[]; exceptions: readonly CourtException[] },
  day: string,
  tz: string,
): OpenRange[] {
  const windows = usableWindows(
    {
      courtId: court.id,
      hours: court.hours.map((h) => ({ weekday: h.weekday, openMin: h.open_min, closeMin: h.close_min })),
      exceptions: court.exceptions.map((e) => ({
        date: e.date,
        closed: e.closed,
        openMin: e.open_min ?? undefined,
        closeMin: e.close_min ?? undefined,
      })),
    },
    { from: day, to: day },
    { tz },
  );
  return windows.map((w) => ({
    open_min: minuteOfDay(w.from, tz),
    close_min: zonedDateInput(w.to, tz) === day ? minuteOfDay(w.to, tz) : DAY_END,
  }));
}

/** Every time at least one of the courts is open. */
export function openTogether(courts: readonly (readonly OpenRange[])[]): OpenRange[] {
  const out: OpenRange[] = [];
  for (const range of courts.flat().sort((a, b) => a.open_min - b.open_min)) {
    const last = out.at(-1);
    if (last && range.open_min <= last.close_min) last.close_min = Math.max(last.close_min, range.close_min);
    else out.push({ ...range });
  }
  return out;
}

export const isAllDay = (open: readonly OpenRange[]): boolean =>
  open.length === 1 && open[0]!.open_min === 0 && open[0]!.close_min === DAY_END;

export type CourtState =
  | { kind: "allDay" }
  | { kind: "open"; until: number }
  | { kind: "opens"; at: number }
  /** It was open today and is not again. */
  | { kind: "over" }
  /** Not open at any time today. */
  | { kind: "closed" };

/** What a court open at `open` today is doing at minute `now`. */
export function courtStateAt(open: readonly OpenRange[], now: number): CourtState {
  if (open.length === 0) return { kind: "closed" };
  if (isAllDay(open)) return { kind: "allDay" };
  const current = open.find((r) => r.open_min <= now && now < r.close_min);
  if (current) return { kind: "open", until: current.close_min };
  const next = open.find((r) => r.open_min > now);
  return next ? { kind: "opens", at: next.open_min } : { kind: "over" };
}
