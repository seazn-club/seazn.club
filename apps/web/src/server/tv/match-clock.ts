import "server-only";
// The hall TV court board's match clock (owner, 2026-12-08), for a sport with a clock of its own (football, hockey, ice hockey):
// the facts the stream overlay's clock cell is decided from, read by the SAME code (`foldOverlay`, `clockOf`), so the two can never
// disagree. Numbers and engine labels only: a shoot-out is a count and who kicks next, never who kicked.
import { unstable_cache } from "next/cache";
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

/** One fold: the facts, and whether a part of the fold failed (`foldOverlay`'s own `fellBack`: the replay that finds the breaks). */
function foldTvClock(fixtureId: string, loaded: FoldInputs, lastSeq: number): { facts: TvClockFacts | null; partial: boolean } {
  const { folded, group1, intermission, fellBack } = foldOverlay(fixtureId, loaded, lastSeq);
  const partial = fellBack.length > 0;
  if (folded === null || clockTypeOf(folded.active) === undefined) return { facts: null, partial };
  const shootout = group1.shootout ?? null;
  return {
    facts: {
      clock: clockOf(folded.state, folded.active) ?? null,
      intermission: intermission == null ? null : { kind: intermission.kind, closedPhase: intermission.closedPhase },
      shootout: shootout === null ? null : { taken: shootout.kicks.length, next: shootout.next },
      periodPlan: group1.periodPlan ?? null,
    },
    partial,
  };
}

/** The facts of a ledger up to `lastSeq`, or null while no clock stands started (never started, or the start taken back). */
export const tvClockFactsOf = (fixtureId: string, loaded: FoldInputs, lastSeq: number): TvClockFacts | null =>
  foldTvClock(fixtureId, loaded, lastSeq).facts;

/** What a stored fold is the answer FOR, beside the match. `lastSeq` is the score on the board (`match_states.last_seq`: an event, an
 *  undo and a correction all append, so they move it). A format correction of a started match moves no score and moves
 *  `rulesVersion` (`fixtures.rules_version`, `engine-db/rules-version.ts`); `moduleVersion` is the rules code the division pins. */
export interface TvClockAt {
  lastSeq: number | null;
  rulesVersion: number;
  moduleVersion: string;
}

/** Thrown out of the cached function so that a partial answer is served and never stored. */
class PartialClockFold extends Error {
  constructor(readonly facts: TvClockFacts | null) {
    super("tv clock: partial fold");
  }
}

/**
 * The clock of a match in play, bounded at the score the board shows. A screen with no realtime reads every 5 s, so the ledger is folded
 * once per `at` and the answer stored, as the overlay's endpoint does (`overlay/load.ts` `cachedFold`) - under its OWN key: the
 * overlay's names the score alone, so a format correction would be answered from the old format. Null for a sport with no clock of its
 * own, for a match nothing has been recorded in, and for a ledger that cannot be folded (logged by id alone, never stored: the board
 * then shows no clock, never a failed screen).
 */
export async function tvClockOf(fixtureId: string, sportKey: string, at: TvClockAt): Promise<TvClockFacts | null> {
  const { lastSeq, rulesVersion, moduleVersion } = at;
  if (!CLOCK_SPORT_KEYS.has(sportKey) || lastSeq === null) return null;
  const fold = async (): Promise<TvClockFacts | null> => {
    const { facts, partial } = (await sql.begin(async (tx) => {
      const loaded = await loadFoldInputs(tx, fixtureId);
      return loaded === null ? { facts: null, partial: false } : foldTvClock(fixtureId, loaded, lastSeq);
    })) as ReturnType<typeof foldTvClock>;
    if (partial) throw new PartialClockFold(facts);
    return facts;
  };
  try {
    return await unstable_cache(fold, ["tv-clock-v1", fixtureId, String(lastSeq), String(rulesVersion), moduleVersion], { revalidate: 300 })();
  } catch (err) {
    if (err instanceof PartialClockFold) return err.facts;
    log.warn({ err, fixtureId }, "tv court view: clock fold failed; the clock is left off");
    return null;
  }
}
