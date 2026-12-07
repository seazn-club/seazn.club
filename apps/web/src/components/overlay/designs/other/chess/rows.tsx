// Per-sport overlay group 3 H8 - the chess box's ROWS (mock g3m06d1, MC1-MC7): per side the COLOUR TILE (a white tile for the side playing White, a black one for Black),
// the label and ONE cell - the ENGINE'S OWN LINE, read off the model (`model.sides[i].big`, the kernel's `perSide` line: empty before a result, then "1", "0" or "½") and drawn
// exactly as given (C12). The design derives NO figure of its own. A chess board has no score to read in play, so the cell is the honest dash until the engine states a line.
//
//   the tile    : from `detail.colorOfHome` (`chessFactsOf`), the engine's own: the home side's colour, the away side's the other. Colours off in the cfg: no tile (the mark column
//                 stays, so the two rows keep one grid). The tile stays on a decided game: the colour is a fact of the game, not of its state.
//   the cell    : the winner's in lime (`result`), every other plain (`line`); a game not yet decided - or one that states no figure - draws the dash, dim.
//   the name    : the decided winner's lime, the loser's of a DECISIVE result dim, a draw neutral (nobody lost). The label is `bugLabelsOf` (the owner's 12: the whole name up to
//                 `NAME_MAX_CHARS` characters, else its code). Chess is singles only - the module takes one person a side - so there is no pair label to draw.
//
// "Winner" is the model's (`model.decided && s.led`: the wire's outcome row, an award or a tie-break's winner included), never a guess from the figures: a tie-break winner's line is
// still "½" and a withdrawal's award is not a score.
import { chessFactsOf } from "@/lib/overlay-board-facts";
import type { OtherCell, OtherMark, OtherRow } from "../box-shell";
import { bugLabelsOf } from "../../shared/names";
import type { OverlayFrame } from "../../types";

/** The cell's glyph for "the engine states no figure": an en dash, the mocks'. The em dash is the model's own for a double walkover; both read as no figure. */
export const NO_FIGURE = "–";
const MODEL_DASH = "—";

export function chessRowsOf(frame: OverlayFrame): [OtherRow, OtherRow] {
  const { model, live, tick } = frame;
  const facts = chessFactsOf(live.summary, live.outcome);
  const labels = bugLabelsOf(model.sides);
  // A decisive result has a loser; a draw (or a tie-break's level board) has none to dim.
  const decisive = model.decided && live.outcome?.kind === "win";
  const rowOf = (side: 0 | 1): OtherRow => {
    const s = model.sides[side];
    const line = s.sub === undefined ? s.big : `${s.big} ${s.sub}`;
    const figure = line === "" || line === MODEL_DASH ? null : line;
    const winner = model.decided && s.led;
    const cell: OtherCell = winner && figure !== null
      ? { kind: "result", value: figure }
      : { kind: "line", value: figure ?? NO_FIGURE, tone: figure === null ? "lost" : "level" };
    // The home side's colour is the engine's; the away side's is the other one.
    const colour = facts.colourOfHome === null ? null : (side === 0) === (facts.colourOfHome === "W") ? "white" : "black";
    const mark: OtherMark | null = colour === null ? null : { kind: "tile", colour };
    return { side, label: labels[side], mark, kit: null, winner, loser: decisive && !winner, cells: [cell], pop: tick[side] };
  };
  return [rowOf(0), rowOf(1)];
}
