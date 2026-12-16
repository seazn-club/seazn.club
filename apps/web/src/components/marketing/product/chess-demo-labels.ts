import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";

/**
 * The chess demo island's copy, built on the server and handed down (chess-demo.tsx is a client module). Every key is
 * `sport.chess.demo.<key>`; the four dictionaries carry exactly this list (plus the band's own `title` and `note`).
 * Placeholders the island fills in the browser: `{n}` (a board number, a step number, a move number, a number of places),
 * `{time}` (the check-in deadline), `{minutes}`, `{left}` and `{board}` (the +5 min button and its answer line), `{name}`
 * (a step's name, or the winner), `{move}` and `{state}` and `{white}` and `{black}` (the board's description), `{count}`
 * (the moves checked) and `{method}` (how the game ended). The four step names are `step1` to `step4`, the piece names
 * `piece.<k|q|r|b|n|p>` and the one ending the demo shows `method.checkmate`.
 */
export const CHESS_DEMO_LABEL_KEYS = [
  "steps",
  "step1",
  "step2",
  "step3",
  "step4",
  "stepStatus",
  "board",
  "white",
  "black",
  "here",
  "missing",
  "checkIn",
  "closes",
  "camera",
  "extend",
  "extendNone",
  "answer",
  "gate",
  "next",
  "replay",
  "played",
  "validatedChip",
  "start",
  "after",
  "boardLabel",
  "piece.k",
  "piece.q",
  "piece.r",
  "piece.b",
  "piece.n",
  "piece.p",
  "moves",
  "moveBack",
  "moveForward",
  "seek",
  "movesChecked",
  "validatedLine",
  "illustration",
  "won",
  "method.checkmate",
  "ending",
  "standings",
  "rank",
  "player",
  "points",
  "movedUp",
  "nobody",
  "contrast",
] as const;
export type ChessDemoLabels = Record<(typeof CHESS_DEMO_LABEL_KEYS)[number], string>;

export function chessDemoLabels(dict: Dict): ChessDemoLabels {
  return Object.fromEntries(CHESS_DEMO_LABEL_KEYS.map((k) => [k, t(dict, `sport.chess.demo.${k}` as never)])) as ChessDemoLabels;
}
