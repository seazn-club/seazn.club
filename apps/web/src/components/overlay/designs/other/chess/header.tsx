// Per-sport overlay group 3 H8 - the chess box's HEADER STRIP (R41, R47, R59e): "BOARD {n} - {VARIANT} {control}", the time control a static LABEL ("RAPID 15+10", "CLASSICAL 90 d30").
// It is never a clock, and chess has NO match timer on the strip - an elapsed 41:01 reads as a chess clock - so `timer` is always null, whatever `frame.matchElapsed` holds.
//
//   in play / not started : the board (the pairing card's, omitted without one) and the family with its control (omitted without a configured clock). A game
//                           the engine sent to a tie-break adds the TIE-BREAK chip, and the rung once one is recorded ("TIE-BREAK - RAPID");
//   decided               : "BOARD {n} - FINAL" and nothing else - no control, no chip: the Result card names how it was decided (MC7);
//   stopped (void, held)  : the model's own status word, no board.
//
// Every word is the dictionary's, in the org's language (R62): the board word is the slab's (`overlay.moment.board`), the family, the rung and the tie-break word are the closed tables
// `lib/overlay-board-facts.ts` holds against the engine's own lists. A key the table does not hold (a family or rung the engine grows) draws no word, never an English one.
import { CHESS_RUNG_KEYS, CHESS_TIEBREAK_KEY, CHESS_VARIANT_KEYS, chessFactsOf, timeControlText } from "@/lib/overlay-board-facts";
import type { OtherHead } from "../box-shell";
import type { OverlayFrame } from "../../types";

/** The strip's one separator, as the carrom strip's. */
const SEPARATOR = " · ";

export const joined = (parts: readonly (string | null)[]): string => parts.filter((p): p is string => p !== null && p !== "").join(SEPARATOR);

/** The game's mode as a LABEL (never a clock, R41): the family and its control, "RAPID 15+10"; either alone when the other is missing, null with neither. The strip's second half, and
 *  the match screens' CONTROL (H11). */
export function chessModeOf(frame: OverlayFrame): string | null {
  const { live, msg } = frame;
  const chess = live.chess ?? null;
  const family = chess === null || !Object.hasOwn(CHESS_VARIANT_KEYS, chess.variant) ? null : msg(CHESS_VARIANT_KEYS[chess.variant]!);
  const control = timeControlText(chess, msg);
  return family === null ? control : control === null ? family : `${family} ${control}`;
}

export function chessHeadOf(frame: OverlayFrame): OtherHead | null {
  const { model, live, msg } = frame;
  const facts = chessFactsOf(live.summary, live.outcome);
  const board = facts.board === null ? null : msg("overlay.moment.board", { n: facts.board });
  if (model.decided) return { label: joined([board, msg("overlay.header.final")]), timer: null, chip: null };
  if (!model.live && live.status !== "scheduled") {
    // A void or held match: the model's status word, or the short result of a plain one - no board, no control.
    const word = model.header.context !== "" ? model.header.context : (model.header.period ?? "");
    return word === "" ? null : { label: word, timer: null, chip: null };
  }
  const mode = chessModeOf(frame);
  const rung = facts.tiebreak?.rung ?? null;
  const rungWord = rung !== null && Object.hasOwn(CHESS_RUNG_KEYS, rung) ? msg(CHESS_RUNG_KEYS[rung]!) : null;
  const chip = facts.tiebreak === null ? null : rungWord === null ? msg(CHESS_TIEBREAK_KEY) : `${msg(CHESS_TIEBREAK_KEY)}${SEPARATOR}${rungWord}`;
  const label = joined([board, mode]);
  return label === "" && chip === null ? null : { label, timer: null, chip };
}
