import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";

/**
 * The chess demo island's copy, built on the server and handed down (chess-demo.tsx is a client module). Every key is
 * `sport.chess.demo.<key>`; the four dictionaries carry exactly this list. Placeholders the island fills in the browser:
 * `{n}` (a board number), `{time}` (the check-in deadline), `{minutes}` and `{left}` (the +5 min button, the answer line)
 * and `{board}` (the answer line). The ending labels are `method.<id>` for each id in DEMO_METHODS.
 */
export const CHESS_DEMO_LABEL_KEYS = [
  "modes",
  "modeOnline",
  "modeOtb",
  "round",
  "board",
  "waiting",
  "play",
  "closes",
  "camera",
  "extend",
  "extendNone",
  "answer",
  "white",
  "black",
  "hint",
  "resultWhite",
  "resultDraw",
  "resultBlack",
  "howEnded",
  "method.checkmate",
  "method.resign",
  "method.agreement",
  "undo",
] as const;
export type ChessDemoLabels = Record<(typeof CHESS_DEMO_LABEL_KEYS)[number], string>;

export function chessDemoLabels(dict: Dict): ChessDemoLabels {
  return Object.fromEntries(CHESS_DEMO_LABEL_KEYS.map((k) => [k, t(dict, `sport.chess.demo.${k}` as never)])) as ChessDemoLabels;
}
