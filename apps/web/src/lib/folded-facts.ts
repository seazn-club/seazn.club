// W7a app PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T2): the ONE builder of the facts a fold keeps beside module state.
//
// Engine 12.0.0 made `FoldedOutcomeFacts.timeCall` and `kernelOwnsEvent`'s `folded.timeCalled` REQUIRED. A reader that hand-built
// `{ state, settlement: null, levelWithdrawal }` before then would, with the field merely added as `null`, read a time-called match as
// live: no outcome, the headline mid-play, and a replay loop handing the `core.finalize` after a Time to the module, which refuses it.
// So no site builds these objects itself any more: each passes what it holds (a fold result, or the facts its own replay loop tracks the
// way the fold tracks them) through `foldedFactsOf` / `kernelFactsOf`, whose input type REQUIRES `timeCall` - a caller cannot forget it.
//
// Client-safe (no server import): the pad, the public pages and the server all read it.
import { TIME_CALLED_METHOD, type FoldedOutcomeFacts, type LevelWithdrawal, type MatchOutcome, type Settlement, type TimeCall } from "@seazn/engine/core";

/** What a fold returns beside its state (`foldMatchWithStoppage`'s result fits it), or what a replay loop tracks the same way.
 *  `timeCall` is REQUIRED: the active `core.time_called` and the score played when it was called, or null when there is none. */
export interface FoldFacts<State> {
  readonly state: State;
  readonly settlement: Settlement | null;
  readonly expunged?: boolean;
  readonly levelWithdrawal?: LevelWithdrawal | null;
  readonly timeCall: TimeCall | null;
}

/** The facts `outcomeOf`, `summaryOf`, `deciderPending` and `matchEndFacts` read, from a fold (or a replay loop's own tracking). */
export function foldedFactsOf<State>(fold: FoldFacts<State>): FoldedOutcomeFacts<State> {
  return {
    state: fold.state,
    settlement: fold.settlement,
    expunged: fold.expunged ?? false,
    levelWithdrawal: fold.levelWithdrawal ?? null,
    timeCall: fold.timeCall,
  };
}

/** The facts `kernelOwnsEvent` reads: an active settle (`settled`) and an active Time (`timeCalled`, from the REQUIRED `timeCall`), each
 *  required by the engine. A replay loop that tracks only whether a settle is active passes `settled` as it is. */
export function kernelFactsOf<State>(
  fold: { readonly state: State; readonly settled: boolean; readonly timeCall: TimeCall | null },
): { state: State; settled: boolean; timeCalled: boolean } {
  return { state: fold.state, settled: fold.settled, timeCalled: fold.timeCall !== null };
}

/** A sport module as far as a Time's score goes: its americano points entry (engine `AmericanoDecl.pointsWon`). */
interface TimedModule {
  readonly key?: string;
  readonly americano?: { pointsWon(state: never): { home: number; away: number } };
}

/**
 * The `TimeCall` an active `core.time_called` records, derived the way the kernel derives it (engine core/events.ts, the fold's
 * `core.time_called` branch): the score PLAYED when Time was called, in the sport's americano points unit, from the module's state
 * BEFORE the event (the module never sees a Time), and the fixture's two sides from its lineups. For a replay loop that steps the module
 * itself (the overlay's `replayDerived`, the public timeline) and so has no fold result to read it from.
 *
 * A module with no points entry cannot hold a Time - the fold refuses it on every fold (`time_called_unsupported`) - so a ledger that
 * shows one is refused here as the replay's own degrade path, never folded as a score of nothing.
 */
export function timeCallOf(
  module: TimedModule,
  event: { readonly id: string },
  stateBefore: unknown,
  lineups: { readonly home: { readonly entrantId: string }; readonly away: { readonly entrantId: string } },
): TimeCall {
  if (module.americano === undefined) {
    throw new Error(`timeCallOf: ${module.key ?? "this sport"} has no americano points unit, so a core.time_called cannot stand on it`);
  }
  const points = module.americano.pointsWon(stateBefore as never);
  return { eventId: event.id, home: points.home, away: points.away, entrants: { home: lineups.home.entrantId, away: lineups.away.entrantId } };
}

/**
 * The active Time of a STORED fixture (no fold at hand: `match_states.state` and `fixtures.outcome`), or null when its stored outcome
 * was not decided by a Time. Time is final and the module never sees it, so the stored state is the state Time was called on and its
 * `pointsWon` is the score played; the stored outcome says whether a Time decided it: a time-called win carries `TIME_CALLED_METHOD`,
 * and a time-called draw is the one level outcome the module's own state does not hold (every other kernel decision is a win or an
 * award). `entrants` are the sides as the CALLER reads the state (exchanged when the caller exchanged the state). `eventId` is
 * "stored", as the stored withdrawal's is: no reader of these facts names the Time's event.
 */
export function storedTimeCall(
  module: TimedModule & { outcome(state: never): MatchOutcome | null },
  state: unknown,
  outcome: unknown,
  entrants: { readonly home: string; readonly away: string },
): TimeCall | null {
  if (module.americano === undefined) return null; // no points unit: the fold refuses every Time in this sport
  // No stored state: nothing was ever folded, so no Time was (a Time is an event). An outcome stored without one (a held line written
  // straight to `fixtures`) is no Time, and the module is never asked to read a state that is not there (CI run 48024261858).
  if (state === null || state === undefined) return null;
  const o = outcome as { kind?: unknown; method?: unknown } | null | undefined;
  const byTime = (o?.kind === "win" && o.method === TIME_CALLED_METHOD) || (o?.kind === "draw" && module.outcome(state as never) === null);
  if (!byTime) return null;
  const points = module.americano.pointsWon(state as never);
  return { eventId: "stored", home: points.home, away: points.away, entrants: { home: entrants.home, away: entrants.away } };
}
