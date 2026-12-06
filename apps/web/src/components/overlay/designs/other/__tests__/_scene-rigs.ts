// Per-sport overlay group 3 H11 - the ledgers the "other" design's MATCH-SCREEN tests fold: chess, carrom and generic, each played to the states a screen draws
// (not started, in play, decided each way, drawn, tie-break, credited, abandoned). Every payload is parsed by the module's own schema and folded under the write path's
// strict gate (`newLedger`), so a screen's frame is one the page could be handed (class 1: the inert seam). A non-test module (leading underscore), so importing it
// registers no suite. INPUTS only: every expected value in a test comes from the ENGINE's own `summary()` / fold of the same ledger, the catalogue or the dictionary.
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { bankBoard, carromRig, summaryThrough, type CarromSide } from "@/server/overlay/__tests__/_carrom-rig";

export { AWAY, HOME };
export type { CarromSide };

/** The catalogue's own first control (never typed): its key is the label a card reads, its stored seconds are what the division configured. */
export const CATALOGUE = SHIP1_TIME_CONTROLS[0]!;
export const RAPID_CFG = { variant: "rapid", clock: { base: CATALOGUE.limitSeconds, increment: CATALOGUE.incrementSeconds } } as const;

/** A started chess ledger (rapid with the catalogue's control) paired on board 3 with White at home. */
export function chessRig(cfg: Record<string, unknown> = RAPID_CFG, board: number | null = 3): LedgerRig {
  const rig = newLedger("boardgame", { cfg });
  if (board !== null) rig.add("boardgame.pairing", { white: HOME, board });
  rig.add("core.start", {});
  return rig;
}
export const chessWon = (winner: typeof HOME | typeof AWAY = HOME, method = "checkmate"): LedgerRig => {
  const rig = chessRig();
  rig.add("boardgame.result", { winner, method });
  return rig;
};
export function chessDrawn(): LedgerRig {
  const rig = chessRig();
  rig.add("boardgame.result", { winner: null, method: "agreement" });
  return rig;
}
/** A drawn game the tie-break decided (a bracket game): the engine's line is still level, the winner is the tie-break's. */
export function chessTiebreakWon(rung: "rapid" | "blitz" = "rapid"): LedgerRig {
  const rig = chessRig({ ...RAPID_CFG, tiebreak: true });
  rig.add("boardgame.result", { winner: null, method: "agreement" });
  rig.add("boardgame.tiebreak", { rung, winner: HOME });
  return rig;
}
/** A credited result: the away side withdrew mid-game - the engine records an award, which is no score anyone played. */
export function chessWithdrawn(): LedgerRig {
  const rig = chessRig();
  rig.add("core.forfeit", { by: AWAY, reason: "withdrew" });
  return rig;
}
export function chessAbandoned(): LedgerRig {
  const rig = chessRig();
  rig.add("core.abandon", { reason: "rain" });
  return rig;
}

/** The engine's own count of FINISHED games. */
const finishedGames = (rig: LedgerRig): number => (summaryThrough(rig, rig.events.length).detail as { games: { winner: string | null }[] }).games.filter((g) => g.winner !== null).length;
const isDecided = (rig: LedgerRig): boolean => rig.fold().outcome !== null;

/** Banks boards for `winner` (the queen to the winner) until the ENGINE says one more game is closed, or the match ends. A game that never closes is a premise failure. */
export function closeGame(rig: LedgerRig, winner: CarromSide, queen = true): void {
  const before = finishedGames(rig);
  for (let i = 0; i < 12; i++) {
    bankBoard(rig, winner, 9, { queenTo: queen ? winner : null });
    if (isDecided(rig) || finishedGames(rig) > before) return;
  }
  throw new Error("premise: the engine never closed the game");
}
/** A best-of-three the winner takes 2-0, every board's queen covered by the winner. */
export function carromWon(winner: CarromSide = HOME): LedgerRig {
  const rig = carromRig();
  closeGame(rig, winner);
  closeGame(rig, winner);
  if (!isDecided(rig)) throw new Error("premise: two games decide a best of three");
  return rig;
}
/** A best-of-three taken 2-1 by `winner`: games 1 and 3 theirs, game 2 the other side's, no queen counted in game 2. */
export function carromThreeGames(winner: CarromSide = HOME): LedgerRig {
  const loser = winner === HOME ? AWAY : HOME;
  const rig = carromRig();
  closeGame(rig, winner);
  closeGame(rig, loser);
  closeGame(rig, winner);
  if (!isDecided(rig)) throw new Error("premise: three games decide a best of three");
  return rig;
}
/** A best-of-three won without a single queen counted (the QUEENS cell has nothing to say). */
export function carromNoQueens(): LedgerRig {
  const rig = carromRig();
  closeGame(rig, HOME, false);
  closeGame(rig, HOME, false);
  return rig;
}
/** The tie-board draw house rule, played 4-4 over the two boards the game is played to: the engine closes the game level and the match drawn. */
export function carromDrawn(): LedgerRig {
  const rig = carromRig({ tieBoard: "draw", maxBoards: 2, bestOf: 1 });
  bankBoard(rig, HOME, 4);
  bankBoard(rig, AWAY, 4);
  return rig;
}
/** A started match one game up: the home side leads 1-0 with the second game open at 9-6. */
export function carromMid(): LedgerRig {
  const rig = carromRig();
  closeGame(rig, HOME);
  bankBoard(rig, HOME, 9);
  bankBoard(rig, AWAY, 6);
  return rig;
}
export function carromAbandoned(): LedgerRig {
  const rig = carromRig();
  bankBoard(rig, HOME, 5);
  rig.add("core.abandon", { reason: "rain" });
  return rig;
}

export type GenericVariant = "win_loss" | "score";
export function genericRig(variant: GenericVariant, cfg?: Record<string, unknown>): LedgerRig {
  const rig = newLedger("generic", cfg === undefined ? { variant } : { cfg });
  rig.add("core.start", {});
  return rig;
}
export const genericWon = (variant: GenericVariant, winner: typeof HOME | typeof AWAY = HOME): LedgerRig => {
  const rig = genericRig(variant);
  rig.add("generic.result", variant === "score" ? { winnerId: winner, p1Score: winner === HOME ? 12 : 9, p2Score: winner === HOME ? 9 : 12 } : { winnerId: winner });
  return rig;
};
/** A level score the rules count as a draw (the DRAW flag beside a 9 - 9). */
export function genericScoreDrawn(): LedgerRig {
  const rig = genericRig("score");
  rig.add("generic.result", { p1Score: 9, p2Score: 9, isDraw: true });
  return rig;
}
/** A level score (5 - 5) the ORGANISER settled for the home side (`core.settle`): the engine's lines stay level, the winner is the organiser's. */
export function genericSettled(): LedgerRig {
  const rig = genericRig("score");
  rig.add("generic.result", { p1Score: 5, p2Score: 5, isDraw: true });
  rig.add("core.settle", { winner: HOME, method: "organiser" });
  return rig;
}
/** A win_loss fixture the organiser allows to be drawn: the engine's lines are letters, no figure at all. */
export function genericWinLossDrawn(): LedgerRig {
  const rig = genericRig("win_loss", { resultMode: "win_loss", allowDraws: true });
  rig.add("generic.result", { isDraw: true });
  return rig;
}
export function genericAbandoned(): LedgerRig {
  const rig = genericRig("score");
  rig.add("generic.score", { by: HOME, points: 3 });
  rig.add("core.abandon", { reason: "rain" });
  return rig;
}
