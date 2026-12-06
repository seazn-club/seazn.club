// Per-sport overlay group 3 H2/H3 (R18) — the per-event hook: facts the ledger does not record and the replay can state, for the
// board-game sports (chess in H2, carrom in H3).
//
// `replayDerived` (`recent.ts`) already walks the void-resolved stream once, applying each event and summarising the module's
// state after it. The sports that need an annotation of their own plug in HERE, one entry in a strategy table keyed by sport,
// so `recent.ts` gains one call and no `if (sportKey === ...)` chain (the table is earned by present duplication: two sports
// of one shape, and the set-based and period annotations already beside it).
//
// PURE and engine-agnostic: a hook is handed the event, the module state either side of it and the module's own summary after
// it, and answers the `RecentDerived` keys it owns. It imports no I/O and no sport module.
import type { EventEnvelope, ScoreSummary } from "@seazn/engine/core";
import type { RecentDerived } from "@/lib/overlay-recent-types";

/** What the replay hands a sport's hook for ONE window event: the real envelope, the module state before and after applying it,
 *  and `summaryOf` over the state AFTER it (with the withdrawal the replay had admitted by then — the event's own view of the
 *  result, never a later one). */
export interface DerivedHookInput {
  ev: EventEnvelope;
  before: unknown;
  after: unknown;
  summary: ScoreSummary;
}
export type DerivedHook = (a: DerivedHookInput) => Partial<RecentDerived>;

/**
 * Chess: a `boardgame.result` leaves the engine's own score text ("1 — 0", "½ — ½") — `summary().headline` after THIS event,
 * so the slab that announces a result reads the result's own line, not a page-global headline that a later withdrawal over a
 * held draw has since rewritten (review m13). Any other chess event derives nothing.
 */
export function chessDerivedAt(a: DerivedHookInput): Pick<RecentDerived, "resultHeadline"> {
  if (a.ev.type !== "boardgame.result") return {};
  return { resultHeadline: a.summary.headline };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The slice of carrom's folded state this hook reads (`CarromState`'s declared fields): each game's boards and score and its
 *  winner, and the match's outcome. A state that is not that shape reads as null — the hook answers `{}`, never a throw. */
interface CarromRead {
  games: { boards: { winner: "home" | "away"; points: number; queenScored: boolean }[]; score: { home: number; away: number }; winner: "home" | "away" | "draw" | null }[];
  outcome: unknown;
}

function carromRead(state: unknown): CarromRead | null {
  if (!isRecord(state) || !Array.isArray(state.games) || !("outcome" in state)) return null;
  const games: CarromRead["games"] = [];
  for (const g of state.games) {
    if (!isRecord(g) || !Array.isArray(g.boards) || !isRecord(g.score)) return null;
    const { home, away } = g.score;
    if (typeof home !== "number" || typeof away !== "number") return null;
    if (g.winner !== null && g.winner !== "home" && g.winner !== "away" && g.winner !== "draw") return null;
    const boards: CarromRead["games"][number]["boards"] = [];
    for (const b of g.boards) {
      if (!isRecord(b) || (b.winner !== "home" && b.winner !== "away") || typeof b.points !== "number" || typeof b.queenScored !== "boolean") return null;
      boards.push({ winner: b.winner, points: b.points, queenScored: b.queenScored });
    }
    games.push({ boards, score: { home, away }, winner: g.winner });
  }
  return { games, outcome: state.outcome };
}

const sideIndex = (side: "home" | "away"): 0 | 1 => (side === "home" ? 0 : 1);

/**
 * Carrom (R18, R52, P26, C13): the board an event banked and the game it closed, from the module's states either side of it —
 * the declared fields only, never the event's type, so a toss, a start or an adjustment that banks nothing derives nothing.
 *
 * `carromBoard.game` is the game whose boards GREW, found by comparing the two states game by game: `bankGame` has already opened
 * the next game by the time a closing board is folded, so `games.length` would name a game nobody has played a board in. `board`
 * is that game's `boards.length` after the event (its number in the game; a new game restarts at 1, so only the PAIR is unique).
 * `carromGame` is the first game whose winner went from open to decided (a won or a drawn game, a board or an umpire adjustment
 * that settled it); `games` counts the wins per side after it, so a drawn game moves neither; `matchOver` is the state's own
 * outcome after the event (the close that decided the match).
 */
export function carromDerivedAt(a: DerivedHookInput): Pick<RecentDerived, "carromBoard" | "carromGame"> {
  const before = carromRead(a.before);
  const after = carromRead(a.after);
  if (before === null || after === null) return {};
  const out: Pick<RecentDerived, "carromBoard" | "carromGame"> = {};
  const grown = after.games.findIndex((g, i) => g.boards.length > (before.games[i]?.boards.length ?? 0));
  if (grown >= 0) {
    const game = after.games[grown]!;
    const board = game.boards[game.boards.length - 1]!;
    out.carromBoard = { game: grown + 1, board: game.boards.length, side: sideIndex(board.winner), points: board.points, queenScored: board.queenScored };
  }
  const closed = after.games.findIndex((g, i) => g.winner !== null && (before.games[i]?.winner ?? null) === null);
  if (closed >= 0) {
    const game = after.games[closed]!;
    out.carromGame = {
      game: closed + 1,
      result: game.winner === "draw" ? "draw" : sideIndex(game.winner as "home" | "away"),
      score: [game.score.home, game.score.away],
      games: [after.games.filter((g) => g.winner === "home").length, after.games.filter((g) => g.winner === "away").length],
      matchOver: after.outcome !== null,
    };
  }
  return out;
}

/** The hook per sport, looked up by OWN property (a plain index would answer `Object.prototype`'s members). */
export const DERIVED_BY_SPORT: Readonly<Record<string, DerivedHook>> = {
  boardgame: chessDerivedAt,
  carrom: carromDerivedAt,
};

/** The hook for `sportKey`, or undefined for a sport with none. */
export function derivedHookOf(sportKey: string): DerivedHook | undefined {
  return Object.hasOwn(DERIVED_BY_SPORT, sportKey) ? DERIVED_BY_SPORT[sportKey] : undefined;
}
