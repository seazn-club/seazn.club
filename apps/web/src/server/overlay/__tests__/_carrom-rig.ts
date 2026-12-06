// Per-sport overlay group 3 H3 — the carrom ledgers the H3 tests fold (a non-test module, the `_ledgers.ts` convention: importing a
// `.test.ts` would register its suites in the importer).
//
// Every payload is parsed by the module's own schema and folded under the write path's strict gate (`newLedger`), and every
// expected value a test takes comes from the ENGINE's own fold of the same ledger (`stateThrough` / `detailThrough`), never a table
// typed into a test. The generator ledgers are the engine's own `arbitraryEvent` walked to a decision (`walkToDecision`), so a
// ledger crosses game boundaries and carries umpire adjustments the way a real match does.
import { foldMatch, summaryOf } from "@seazn/engine/core";
import type { CarromState } from "@seazn/engine/sports/carrom";
import { walkToDecision } from "../gallery-snapshots";
import { correctionRootOf, replayDerived } from "../recent";
import { AWAY, HOME, newLedger, type LedgerRig } from "./_ledgers";

export type CarromSide = typeof HOME | typeof AWAY;

/** A started carrom ledger (the toss is optional: the module's `firstBreak` defaults to home). `cfg` is laid over the module's default. */
export function carromRig(cfg: Record<string, unknown> = {}, toss: CarromSide | null = HOME): LedgerRig {
  const rig = newLedger("carrom", { cfg });
  if (toss !== null) rig.add("carrom.toss", { firstBreak: toss });
  rig.add("core.start", {});
  return rig;
}

/** One board banked: `winner` clears with `coinsLeft` opponent coins on the board; `queenTo` is the side that covered the queen. */
export function bankBoard(
  rig: LedgerRig,
  winner: CarromSide,
  coinsLeft: number,
  opts: { queenTo?: CarromSide | null; breaker?: string; queenBy?: string } = {},
) {
  const queenTo = opts.queenTo ?? null;
  return rig.add("carrom.board.summary", {
    winner,
    opponentCoinsLeft: coinsLeft,
    queenTo,
    ...(opts.breaker === undefined ? {} : { breaker: opts.breaker }),
    ...(opts.queenBy === undefined ? {} : { queenBy: opts.queenBy }),
  });
}

/** An umpire adjustment (Laws 51/55). */
export function adjust(
  rig: LedgerRig,
  entrantId: CarromSide,
  delta: number,
  extra: { reason?: string; person?: string; offendingEntrantId?: CarromSide } = {},
) {
  return rig.add("carrom.game.adjust", { entrantId, delta, reason: extra.reason ?? "foul", ...extra });
}

/** The engine's own state after the void-resolved ledger through `seq`. */
export const stateThrough = (rig: LedgerRig, seq: number): CarromState =>
  foldMatch(
    rig.module as never,
    rig.cfg as never,
    rig.lineups,
    rig.fold().active.filter((e) => e.seq <= seq),
  ) as unknown as CarromState;

/** The engine's own `summary()` after the void-resolved ledger through `seq`: what the wire's `summary` carries (entrant ids). */
export const summaryThrough = (rig: LedgerRig, seq: number) =>
  summaryOf(rig.module, { state: stateThrough(rig, seq) as never, settlement: null, levelWithdrawal: null, timeCall: null });

export interface DetailGame {
  score: { home: number; away: number };
  winner: string | null;
  boards: { winner: string; points: number; queenTo: string | null; queenScored: boolean; breaker: string }[];
}
/** The engine's own `summary().detail.games` after the ledger through `seq` (entrant ids, as the wire carries them). */
export const detailThrough = (rig: LedgerRig, seq: number): DetailGame[] =>
  (summaryThrough(rig, seq).detail as { games: DetailGame[] }).games;

/** Seeded generator ledgers walked to a decision, one rig per deciding seed. A seed that never decides is skipped. */
export function generatorRigs(seeds: number, cfg: Record<string, unknown> = {}): LedgerRig[] {
  const probe = newLedger("carrom", { cfg });
  const rigs: LedgerRig[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    let played: { type: string; payload: unknown }[];
    try {
      played = walkToDecision("carrom", probe.module, probe.cfg, probe.lineups, seed);
    } catch {
      continue;
    }
    const rig = newLedger("carrom", { cfg });
    for (const e of played) rig.add(e.type, e.payload);
    rigs.push(rig);
  }
  return rigs;
}

/** The loader's own replay call: `rootOf` over the WHOLE ledger (R56), the void-resolved stream as `active`. */
export const replayOf = (rig: LedgerRig, window?: number) =>
  replayDerived({
    sportKey: rig.key,
    module: rig.module,
    cfg: rig.cfg,
    lineups: rig.lineups,
    active: rig.fold().active,
    rootOf: correctionRootOf(rig.events),
    ...(window === undefined ? {} : { window }),
  });
