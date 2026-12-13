"use client";
// The court board's match clock for a sport with one of its own (owner, 2026-12-08). Nothing about a clock is decided here: the facts
// are the stream overlay's (`server/tv/match-clock.ts`), the ticking is the overlay's one timer (`useOverlayClockReading`) and what
// the cell says is the overlay's rule (`playCellOf`).
//
// What IS decided here is the time base. The clock is anchored on the SERVER's time and a hall TV's date is not to be trusted, so the
// screen holds how far the server's clock is ahead of the TV's: an answer's `serverTime` less the moment it arrived. An answer's age
// only ever LOWERS that number, so the largest seen is the closest to true and is the one kept: a slow answer never steps the clock
// back. One lower by more than a read may take (`READ_DEADLINE_MS`: an older read is aborted) is not age but a TV whose clock was
// moved, and is taken.
import { useCallback, useEffect, useRef } from "react";
import { playCellOf } from "@/components/overlay/designs/clock-goal/labels";
import { useOverlayClockReading } from "@/components/overlay/use-overlay-clock";
import type { OverlayMsg } from "@/lib/overlay-model";
import { clockDirectionOf } from "@/lib/sport-clock";
import type { TvClockFacts } from "@/server/tv/match-clock";
import type { TvMatchClock } from "../designs/types";
import { READ_DEADLINE_MS } from "./use-tv-live";

/** The lead to hold, given the one held and the one the newest answer measured. PURE. `readMaxMs` is the longest a read of this screen
 *  may take (a court's 8 s; the channel passes its own, longer one): a lead lower by more than that is a moved clock, not a late answer. */
export function heldLead(held: number | null, measured: number | null, readMaxMs: number = READ_DEADLINE_MS): number | null {
  if (measured === null) return held;
  if (held === null || measured > held || held - measured > readMaxMs) return measured;
  return held;
}

export interface CourtClockInput {
  /** The live match's clock facts; null draws none (no clock started, not live, a sport without one). */
  facts: TvClockFacts | null;
  /** The match the facts are of: a clock is never held from one match to the next. */
  fixtureId: string | null;
  sportKey: string;
  /** The newest answer's server time, and the TV's time when it arrived (`useCourtLive`). */
  serverTime: string | null;
  receivedAt: number;
  msg: OverlayMsg;
}

export function useCourtClock({ facts, fixtureId, sportKey, serverTime, receivedAt, msg }: CourtClockInput): TvMatchClock | null {
  const at = serverTime === null ? Number.NaN : Date.parse(serverTime);
  const measured = Number.isFinite(at) ? at - receivedAt : null;
  const lead = useRef<number | null>(measured);
  useEffect(() => {
    lead.current = heldLead(lead.current, measured);
  }, [measured]);
  const serverOffsetMs = useCallback(() => lead.current, []);
  const { reading, label } = useOverlayClockReading(
    facts?.clock ?? undefined,
    facts === null ? "scheduled" : "in_play",
    0,
    serverOffsetMs,
    clockDirectionOf(sportKey),
    // The first reading is taken at the first answer's own instant, so the server's paint and the TV's first one read the same.
    { holdKey: fixtureId, mountedAt: receivedAt },
  );
  if (facts === null) return null;
  const cell = playCellOf(
    {
      shootout: facts.shootout,
      intermission: facts.intermission,
      periodPlan: facts.periodPlan ?? undefined,
      reading: label,
      phase: facts.clock?.phase ?? reading?.period,
    },
    sportKey,
    msg,
  );
  if (cell === null) return null;
  return cell.kind === "word" ? { reading: cell.word, period: null } : { reading: cell.reading, period: cell.period };
}
