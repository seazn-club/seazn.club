// Per-sport overlay group 3 H7 - the generic box's ROWS: per side the kit bar (the side's club colour; none where it has none), the label and ONE cell - the ENGINE'S OWN
// LINE, read off the model (`model.sides[i].big`, the kernel's `perSide` line split at its first space; `sub` is the rest) and drawn exactly as given (C12): the running
// tally while the match is on ("12"; "—" before any press, P6), the engine's result once it is over ("W", "L", "D", "N/R", "W/O" - or the recorded score, "5"). The design
// derives NO figure of its own: a `win_loss` fixture's line is a letter and a `score` fixture's a number, and both are the engine's.
//
// An award's walkover mark is the one line drawn in the organisation's language, not as given (ENGINE_WALKOVER_MARK).
//
// A decided match: the winner's tick in the mark's place, the cell in lime for both rows (the result cell). The label is `bugLabelsOf` (the owner's 12: the whole name up
// to `NAME_MAX_CHARS` characters, else its code; a pair is `O/P`).
import type { OtherRow } from "../box-shell";
import { bugLabelsOf } from "../../shared/names";
import type { OverlayFrame } from "../../types";

/** The engine's own mark for the side an award handed the match (`AWARD_WINNER_MARK`: a walkover, a withdrawal, a bye). It is an English abbreviation in a line this design otherwise draws as given, and
 *  R62 (no English dictionary word on a non-English overlay) says it is drawn in the organisation's language: the dictionary's own walkover tag, upper-cased as the mark is. The engine's other
 *  marks ("W", "L", "D", "N/R") are letters no dictionary word owns and stay as given. */
const ENGINE_WALKOVER_MARK = "W/O";

export function genericRowsOf(frame: OverlayFrame): [OtherRow, OtherRow] {
  const { model, live, tick, msg } = frame;
  const labels = bugLabelsOf(model.sides);
  // Before the start and in play the cell is the live tally (lime, pops on a press); an ended match's cell is the engine's result line.
  const ended = !model.live && live.status !== "scheduled";
  const rowOf = (side: 0 | 1): OtherRow => {
    const s = model.sides[side];
    const line = s.sub === undefined ? s.big : `${s.big} ${s.sub}`;
    const winner = model.decided && s.led;
    return {
      side,
      label: labels[side],
      mark: winner ? { kind: "tick" } : null,
      kit: s.colour ?? null,
      winner,
      cells: [{ kind: ended ? "result" : "live", value: ended && line === ENGINE_WALKOVER_MARK ? msg("forfeit.tag.walkover").toUpperCase() : line }],
      pop: tick[side],
    };
  };
  return [rowOf(0), rowOf(1)];
}
