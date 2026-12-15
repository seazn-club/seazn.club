/**
 * The chess page's working demo: two small models, NOT the engine. Online Chess shows the Match Day check-in extension
 * (a board waiting on its players gets five more minutes, three times at most); over the board shows the result pad
 * (tap the winner or a draw, optionally say how it ended, Take back). Pure and immutable.
 *
 * The rules are PARAMETERS or client-safe declarations, never engine imports: the points arrive as an argument (the
 * engine's, read on the server in chess-rules.ts, where only the TYPE is borrowed), the extension step and cap are
 * `checkin-extend.ts`'s, which the real panels read too. This file ships to the browser and the engine must not.
 */
import { CHECKIN_EXTEND_MAX, CHECKIN_EXTEND_STEP_MINUTES } from "@/lib/checkin-extend";
import type { ChessRules } from "./chess-rules";

export type Board = {
  id: 1 | 2;
  state: "waiting" | "play";
  /** The check-in deadline, in minutes after midnight. */
  closesAt: number;
  /** Extensions still available to this board. */
  left: number;
};

export type Online = {
  boards: Board[];
  /** The panel's answer to the last extension that happened, or null before the first. */
  answer: { boardId: number; minutes: number } | null;
};

export type Result = "white" | "draw" | "black";
export type Otb = { result: Result | null; method: string | null };

/** The ending chips the demo offers. Each id must be one the engine has on that side of the result (the test pins it),
 *  so a chip cannot name a method the pad does not know. Keep to the ids the help page's pad walk-through uses. */
export const DEMO_METHODS = {
  win: ["checkmate", "resign"],
  draw: ["agreement"],
} as const;

/** 18:05, a static opening value so the demo and its tests are deterministic. */
const OPENING_CLOSES_AT = 18 * 60 + 5;

export function openingOnline(): Online {
  return {
    boards: [
      { id: 1, state: "waiting", closesAt: OPENING_CLOSES_AT, left: CHECKIN_EXTEND_MAX },
      { id: 2, state: "play", closesAt: OPENING_CLOSES_AT, left: CHECKIN_EXTEND_MAX },
    ],
    answer: null,
  };
}

/** One press of +5 min on a board. A board that is not waiting, has none left, or does not exist changes nothing: the
 *  same state comes back, answer line included. */
export function extend(s: Online, boardId: number): Online {
  const b = s.boards.find((x) => x.id === boardId);
  if (!b || b.state !== "waiting" || b.left === 0) return s;
  return {
    boards: s.boards.map((x) =>
      x.id === boardId ? { ...x, closesAt: x.closesAt + CHECKIN_EXTEND_STEP_MINUTES, left: x.left - 1 } : x,
    ),
    answer: { boardId, minutes: CHECKIN_EXTEND_STEP_MINUTES },
  };
}

export function openingOtb(): Otb {
  return { result: null, method: null };
}

/** Record a result. A different result drops the ending chosen for the old one (it may not fit the new one); the same
 *  result again changes nothing, so the ending stays. */
export function record(s: Otb, r: Result): Otb {
  return s.result === r ? s : { result: r, method: null };
}

/** How the game ended. Only offered once there is a result, so before one it changes nothing. */
export function setMethod(s: Otb, m: string): Otb {
  return s.result === null ? s : { ...s, method: m };
}

/** Back to the opening state, whatever was recorded. On the opening state itself it hands the same state back. */
export function takeBack(s: Otb): Otb {
  return s.result === null && s.method === null ? s : openingOtb();
}

/** What each side is shown for a result, in the engine's own points (half-points: see chess-rules.ts). */
export function shown(r: Otb["result"], p: ChessRules["points"]): { white: number; black: number } | null {
  if (r === null) return null;
  if (r === "draw") return { white: p.draw, black: p.draw };
  return r === "white" ? { white: p.win, black: p.loss } : { white: p.loss, black: p.win };
}
