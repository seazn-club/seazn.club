// Per-sport overlay group 3 H6 - the carrom box's ROWS (K2): per side the coin that marks the breaker (white on the board's breaker, black on the other - Law 43), the
// side's label, the FINISHED games as columns (the side's points in each, bright where it won the game, dim where it lost it, plain for a level game) and the live
// cell in lime (the game in play's points). A decided match: the winner's tick in the coin's place, the columns kept, no live cell.
//
// EVERY FACT IS THE ENGINE'S, read through ONE helper (`carromFactsOf`, `lib/overlay-board-facts.ts`) off the wire the page already holds - the games and their
// points from `summary.detail.games` (a game's winner is an entrant id the helper turns into a side), who breaks the board in play from `detail.breaker` (live only: a
// decided match names none, so no coin is left on it). The label is `bugLabelsOf` (`shared/names.ts`, the owner's 12): the side's whole displayed name when it is at
// most `NAME_MAX_CHARS` characters, else its code; a pair is `O/P`.
//
// A match that stopped (abandoned, forfeited) keeps the games it finished and draws no live cell: the game in play has no figure the box could stand behind.
import { carromFactsOf } from "@/lib/overlay-board-facts";
import type { OtherCell, OtherMark, OtherRow } from "../box-shell";
import { bugLabelsOf } from "../../shared/names";
import type { OverlayFrame } from "../../types";

const IDLE = "0";

export function carromRowsOf(frame: OverlayFrame): [OtherRow, OtherRow] {
  const { model, live, tick } = frame;
  const facts = carromFactsOf(live.summary, live);
  const labels = bugLabelsOf(model.sides);
  // Before the start and in play the live cell shows; an ended match shows its columns only.
  const ended = !model.live && live.status !== "scheduled";
  const rowOf = (side: 0 | 1): OtherRow => {
    const cells: OtherCell[] = facts.games.map((g) => ({
      kind: "game",
      value: String(side === 0 ? g.home : g.away),
      tone: g.winner === side ? "won" : g.winner === "draw" || g.winner === null ? "level" : "lost",
    }));
    if (!ended) cells.push({ kind: "live", value: facts.live === null ? IDLE : String(side === 0 ? facts.live.home : facts.live.away) });
    const winner = model.decided && model.sides[side].led;
    let mark: OtherMark | null = null;
    if (winner) mark = { kind: "tick" };
    else if (!ended && !model.decided && facts.breaker !== null) mark = { kind: "coin", colour: facts.breaker === side ? "white" : "black" };
    return { side, label: labels[side], mark, kit: null, winner, cells, pop: tick[side] };
  };
  return [rowOf(0), rowOf(1)];
}
