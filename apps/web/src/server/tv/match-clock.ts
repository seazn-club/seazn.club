import "server-only";
// The hall TV court board's match clock (owner, 2026-12-08), for a sport with a clock of its own (football, hockey, ice hockey):
// the facts the stream overlay's clock cell is decided from, read by the SAME code (`foldOverlay`, `clockOf`), so the two can never
// disagree. Numbers and engine labels only: a shoot-out is a count and who kicks next, never who kicked.
import type { OverlayIntermission, OverlayLiveData } from "@/components/public-site/live-score-data";
import { sql } from "@/lib/db";
import { CLOCK_SPORT_KEYS } from "@/lib/sport-clock";
import { loadFoldInputs, type FoldInputs } from "@/server/engine-db/fold";
import { log } from "@/server/logger";
import { foldOverlay } from "@/server/overlay/load";
import { clockOf, clockTypeOf } from "@/server/overlay/project";

export interface TvClockFacts {
  /** The anchor the screen ticks from, or null in a phase with no clock (a break, a shoot-out, the end). */
  clock: NonNullable<OverlayLiveData["clock"]> | null;
  intermission: Pick<OverlayIntermission, "kind" | "closedPhase"> | null;
  shootout: { taken: number; next: "home" | "away" | null } | null;
  periodPlan: string[] | null;
}

/** The facts of a ledger up to `lastSeq`, or null while no clock stands started (never started, or the start taken back). */
export function tvClockFactsOf(fixtureId: string, loaded: FoldInputs, lastSeq: number): TvClockFacts | null {
  const { folded, group1, intermission } = foldOverlay(fixtureId, loaded, lastSeq);
  if (folded === null || clockTypeOf(folded.active) === undefined) return null;
  const shootout = group1.shootout ?? null;
  return {
    clock: clockOf(folded.state, folded.active) ?? null,
    intermission: intermission == null ? null : { kind: intermission.kind, closedPhase: intermission.closedPhase },
    shootout: shootout === null ? null : { taken: shootout.kicks.length, next: shootout.next },
    periodPlan: group1.periodPlan ?? null,
  };
}

/** The clock of a match in play, bounded at the score the board shows (`match_states.last_seq`). Null for a sport with no clock of
 *  its own, for a match nothing has been recorded in, and for a ledger that cannot be folded (logged by id alone: the board then
 *  shows no clock, never a failed screen). */
export async function tvClockOf(fixtureId: string, sportKey: string, lastSeq: number | null): Promise<TvClockFacts | null> {
  if (!CLOCK_SPORT_KEYS.has(sportKey) || lastSeq === null) return null;
  try {
    return (await sql.begin(async (tx) => {
      const loaded = await loadFoldInputs(tx, fixtureId);
      return loaded === null ? null : tvClockFactsOf(fixtureId, loaded, lastSeq);
    })) as TvClockFacts | null;
  } catch (err) {
    log.warn({ err, fixtureId }, "tv court view: clock fold failed; the clock is left off");
    return null;
  }
}
