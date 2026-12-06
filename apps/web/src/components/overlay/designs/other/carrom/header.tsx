// Per-sport overlay group 3 H6 (C11) - the carrom box's HEADER STRIP: "GAME {g} - BOARD {b} OF {max}" and, where the page has one, the match timer beside it (R25: time
// since the match started; carrom is untimed, so there is no clock - `frame.matchElapsed` is null before the first Start and once the match is decided). The extra board
// (Law 56b: a level game past the cap plays one more) reads "GAME {g} - EXTRA BOARD"; a decided match reads "FINAL" and nothing else; a match that stopped says the model's
// status word. Every word is the dictionary's, in the org's language (R62) - the strip upper-cases them in CSS, so the words stay the dictionary's own.
//
// The game, the board and the cap are the engine's: `carromFactsOf` reads the open game and the boards it has banked (`detail.games`), the cap is the wire's `carrom.maxBoards`
// (the module's cfg). A page that has no `carrom` block yet (before the first event is folded) names the board without a cap - never a typed 8.
import { carromFactsOf } from "@/lib/overlay-board-facts";
import type { OtherHead } from "../box-shell";
import type { OverlayFrame } from "../../types";

/** The strip's one separator: a middle dot between the game and the board. */
export const HEAD_SEPARATOR = " · ";

export function carromHeadOf(frame: OverlayFrame): OtherHead | null {
  const { model, live, msg } = frame;
  if (model.decided) return { label: msg("overlay.header.final"), timer: null };
  if (!model.live && live.status !== "scheduled") {
    // A void or held match: the model's status word, or the short result of a plain one - no timer (R25).
    const word = model.header.context !== "" ? model.header.context : (model.header.period ?? "");
    return word === "" ? null : { label: word, timer: null };
  }
  const facts = carromFactsOf(live.summary, live);
  const game = msg("overlay.header.game", { n: facts.game });
  // `overlay.moment.board` ("BOARD {n}") is the slab's word; it is the strip's too where the page holds no cap to say "OF {max}".
  const board = facts.extraBoard
    ? msg("overlay.header.extraBoard")
    : live.carrom === undefined || live.carrom === null
      ? msg("overlay.moment.board", { n: facts.board })
      : msg("overlay.header.board", { n: facts.board, of: live.carrom.maxBoards });
  return { label: `${game}${HEAD_SEPARATOR}${board}`, timer: frame.matchElapsed };
}
