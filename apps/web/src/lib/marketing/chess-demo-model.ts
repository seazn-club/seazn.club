/**
 * The chess page's working demo: one board's journey in Online Chess, as a small pure model, NOT the engine. Four beats, in
 * order: check-in (the +5 min extension, three at most), the game played on Seazn's board, the moves validated on Lichess,
 * and the result landing in the standings with nobody typing it. Immutable; every function hands the same state back when
 * it changes nothing.
 *
 * The rules are PARAMETERS or client-safe declarations, never engine imports: the points arrive as an argument (the
 * engine's, read on the server in chess-rules.ts, where only the TYPE is borrowed), the extension step and cap are
 * `checkin-extend.ts`'s, which the real panels read too, and the game is a plain value built on the server
 * (chess-demo-game.ts, type only here). This file ships to the browser and neither the engine nor chess.js may.
 */
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import type { DemoGame } from "./chess-demo-game";
import type { ChessRules } from "./chess-rules";

export const SIDES = ["white", "black"] as const;
export type Side = (typeof SIDES)[number];
export type Outcome = Side | "draw";

export const STEPS = [1, 2, 3, 4] as const;
export type Step = (typeof STEPS)[number];

/** The demo follows one board. */
export const BOARD = 1;

/** How the demo's game ends. It must be one the engine has on the decisive side (the test pins it), so the result card
 *  cannot name a method the pad does not know. The game ends in mate: the last mover wins. */
export const RESULT_METHOD = "checkmate" as const;

/** 18:05, a static opening value so the demo and its tests are deterministic. */
const OPENING_CLOSES_AT = 18 * 60 + 5;

export type Demo = {
  step: Step;
  /** Who has checked in. The demo opens with White already in and Black not here yet. */
  here: Record<Side, boolean>;
  /** The check-in deadline, in minutes after midnight. */
  closesAt: number;
  /** Extensions still available. */
  left: number;
  /** The panel's answer to the last extension that happened, or null before the first. */
  answer: { minutes: number } | null;
  /** The position shown on the board: 0 is the start, `total` is after the last move. */
  ply: number;
};

export type Action =
  | { type: "checkIn"; side: Side }
  | { type: "extend" }
  | { type: "next" }
  | { type: "jump"; step: Step }
  | { type: "seek"; ply: number }
  | { type: "replay" };

export function openingDemo(): Demo {
  return { step: 1, here: { white: true, black: false }, closesAt: OPENING_CLOSES_AT, left: CHECKIN_EXTEND_MAX, answer: null, ply: 0 };
}

export const bothIn = (s: Demo): boolean => s.here.white && s.here.black;

/** Whether the primary button moves on. Check-in is the only beat with a gate: a game cannot start with a player missing.
 *  The last beat has nothing after it. */
export const canNext = (s: Demo): boolean => (s.step === 1 ? bothIn(s) : s.step < STEPS[STEPS.length - 1]);

/** Whether +5 min is on offer: at check-in, with a player still missing and an extension left. Once both are in there is
 *  nobody left to wait for. */
export const canExtend = (s: Demo): boolean => s.step === 1 && !bothIn(s) && s.left > 0;

/** `total` is the number of plies in the game: the board's range is 0..total. */
export function reduce(s: Demo, a: Action, total: number): Demo {
  switch (a.type) {
    case "checkIn":
      return s.step !== 1 || s.here[a.side] ? s : { ...s, here: { ...s.here, [a.side]: true } };
    case "extend":
      return canExtend(s)
        ? { ...s, closesAt: s.closesAt + CHECKIN_EXTEND_STEP_MINUTES, left: s.left - 1, answer: { minutes: CHECKIN_EXTEND_STEP_MINUTES } }
        : s;
    case "next":
      return canNext(s) ? { ...s, step: (s.step + 1) as Step } : s;
    // Back to a beat already seen, never ahead: forward is the primary button's, one beat at a time.
    case "jump":
      return a.step < s.step ? { ...s, step: a.step } : s;
    case "seek": {
      if (s.step !== 2) return s;
      const ply = Math.min(Math.max(Math.trunc(a.ply), 0), total);
      return ply === s.ply ? s : { ...s, ply };
    }
    case "replay":
      return openingDemo();
  }
}

/** The result belongs to the last beat alone: before it, nothing has been recorded. */
export const resultShown = (s: Demo): boolean => s.step === STEPS[STEPS.length - 1];

/** The side that made the last of `total` plies: White moves on the odd ones. A game that ends in mate is won by it. */
export const lastMover = (total: number): Side => (total % 2 === 1 ? "white" : "black");

/** The full-move number a ply belongs to: plies 1 and 2 are move 1. */
export const moveNumber = (ply: number): number => Math.ceil(ply / 2);

/** A move as a score sheet writes it: `9. Bg5` for White's, `9... Bg5` for Black's. */
export const moveText = (ply: number, san: string): string => `${moveNumber(ply)}.${ply % 2 === 1 ? "" : ".."} ${san}`;

/** The moves two to a row, as the move list prints them: 1. e4 e5. A game that ends on White's move leaves its last row
 *  with no Black move. */
export function movePairs(game: Pick<DemoGame, "plies">): { n: number; white: { ply: number; san: string }; black: { ply: number; san: string } | null }[] {
  const out: ReturnType<typeof movePairs> = [];
  for (let i = 0; i < game.plies.length; i += 2) {
    const w = game.plies[i]!;
    const b = game.plies[i + 1];
    out.push({ n: i / 2 + 1, white: { ply: i + 1, san: w.san }, black: b ? { ply: i + 2, san: b.san } : null });
  }
  return out;
}

/** What each side scores for an outcome, in the engine's own points (half-points: see chess-rules.ts). */
export function scored(outcome: Outcome, p: ChessRules["points"]): { white: number; black: number } {
  if (outcome === "draw") return { white: p.draw, black: p.draw };
  return outcome === "white" ? { white: p.win, black: p.loss } : { white: p.loss, black: p.win };
}

export type DemoPlayers = { white: string; black: string; /** The other board's two: it finished before the demo's game. */ others: readonly [string, string] };

export type StandingRow = {
  name: string;
  /** The engine's half-points. */
  points: number;
  rank: number;
  /** The rank before this board's result was in. */
  from: number;
};

/** Competition ranking (1, 2, 2, 4): one more than the number of rows with strictly more points. Rows keep their order. */
const ranked = (points: number[]): number[] => points.map((p) => 1 + points.filter((q) => q > p).length);

/**
 * The small standings the result drops into. Four players, two boards in round 1: the other board finished first and was
 * drawn; this board's result is the one that arrives. Before it, this board's players have no points. After it, they have
 * the engine's points for the outcome, and the table re-ranks (rows sorted by points, ties in seed order).
 * `from` is each row's rank before the result, so the table can show who moved.
 */
export function standings(outcome: Outcome, p: ChessRules["points"], players: DemoPlayers): StandingRow[] {
  const seeds = [
    { name: players.others[0], before: p.draw, after: p.draw },
    { name: players.others[1], before: p.draw, after: p.draw },
    { name: players.white, before: 0, after: scored(outcome, p).white },
    { name: players.black, before: 0, after: scored(outcome, p).black },
  ];
  const before = ranked(seeds.map((x) => x.before));
  const after = ranked(seeds.map((x) => x.after));
  return seeds
    .map((x, i) => ({ name: x.name, points: x.after, rank: after[i]!, from: before[i]! }))
    .sort((a, b) => a.rank - b.rank);
}

export type Piece = "k" | "q" | "r" | "b" | "n" | "p";
export type Cell = { square: string; /** FEN letter: upper case is White's. */ piece: string | null; dark: boolean };

/** The 64 squares of a piece placement in drawing order, a8 first, White at the bottom. */
export function cells(placement: string): Cell[] {
  const out: Cell[] = [];
  const ranks = placement.split("/");
  if (ranks.length !== 8) throw new Error(`chess demo: "${placement}" is not 8 ranks`);
  for (const [r, rank] of ranks.entries()) {
    let c = 0;
    for (const ch of rank) {
      const gap = /[1-8]/.test(ch) ? Number(ch) : 0;
      const n = gap || 1;
      for (let k = 0; k < n; k++, c++) {
        out.push({ square: `${"abcdefgh"[c]}${8 - r}`, piece: gap ? null : ch, dark: (r + c) % 2 === 1 });
      }
    }
    if (c !== 8) throw new Error(`chess demo: rank ${8 - r} of "${placement}" is not 8 squares`);
  }
  return out;
}

/** The pieces on the board, for the description a screen reader gets. Kings first, then queens, rooks, bishops, knights,
 *  pawns; within a kind, by square. */
export function piecesOf(placement: string): { side: Side; piece: Piece; square: string }[] {
  const order = "kqrbnp";
  return cells(placement)
    .filter((c) => c.piece !== null)
    .map((c) => ({ side: (c.piece === c.piece!.toUpperCase() ? "white" : "black") as Side, piece: c.piece!.toLowerCase() as Piece, square: c.square }))
    .sort((a, b) => order.indexOf(a.piece) - order.indexOf(b.piece) || a.square.localeCompare(b.square));
}
