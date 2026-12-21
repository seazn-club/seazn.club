// The day the schedule board opens on (batch Task 14, #94). It used to open on the first day that holds a match, which
// on the day of the event is yesterday's, with today's matches one tab away. Now: today when today has a match, else
// the first match day, else the division's start, else the competition's start, else today.
//
// This decides the FIRST choice only. What happens once the board is open (a tab that falls out of the day list, the
// arrows that step onto empty days) stays where it was, in schedule-board.tsx.
import { useSyncExternalStore } from "react";
import { dayKey } from "@/lib/schedule-board";

export interface OpeningDayInput {
  /** Every day (YYYY-MM-DD) that holds a scheduled match, in any order. */
  matchDays: readonly string[];
  /** The division's start day, or null when it has none. */
  divisionStart: string | null;
  /** The competition's start day, or null when it has none. */
  competitionStart: string | null;
  /** Today, on the organisation's clock — the zone the board draws its days in. */
  today: string;
}

export function openingDay(i: OpeningDayInput): string {
  if (i.matchDays.includes(i.today)) return i.today;
  const first = [...i.matchDays].sort()[0];
  return first ?? i.divisionStart ?? i.competitionStart ?? i.today;
}

/** A start as a day key. A plain date (`2026-12-20`, how a competition's own days arrive) already is one: reading it as
 *  an instant makes it UTC midnight and names the day before, anywhere west of Greenwich. An instant is read on the
 *  organisation's clock `tz`, as every other day on the board is (`dayKey`). */
export function startDayOf(value: string | null | undefined, tz: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : dayKey(value, tz);
}

const noSubscription = () => () => {};

/** Today on the organisation's clock `tz`, or `null` on the server and while the page hydrates. `new Date()` in a render would
 *  differ between the server's render and the browser's (a second either side of midnight), and a hydration mismatch is what
 *  that costs. A caller opens on the day it can decide without today and moves to the opening day on the render after
 *  hydration, once. The snapshot is a string, so the same day is the same value on every read and the store stays quiet. */
export function useToday(tz: string): string | null {
  return useSyncExternalStore(noSubscription, () => dayKey(new Date(), tz), () => null);
}
