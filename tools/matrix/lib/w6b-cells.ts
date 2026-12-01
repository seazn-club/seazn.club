// Which (row, sport) cells the W6B_SINGLE_MATCH script is planned on (W6 app PR B, Task 12; T6-a). The double elimination's reset setting has two
// rows in the matrix for every sport: the TEMPLATE row `double_elim|<sport>` (the builder's own bodies - a new stage is stored `bracketReset: true`,
// "reset if needed", RB6-G1, and draws a `gf-reset`), and this VARIANT row, the same row posted with the setting off ("single match": no reset
// line exists, RB6-G6). Derived, never typed per cell: every sport of the registry plays it, less the cells the committed LIFECYCLE drops drop
// (a cell the product refuses) - the setting reads brackets and seats, which no sport field reaches.
//
// The script is OPT-IN, as W2a's ... W5A's are: --set w1-driving plans it only when --scenario names it (w1-driving-set.ts), so no committed plan
// holds a cell of its own and the frozen plans and the row count are untouched. (A new RowKey was the other way to give the variant a row: it would
// change both, and 21 rows is a multiple of 7, which re-triggers pairs.ts's lap shift.)
import { SPORT_KEYS, type RowKey, type StagePostBody } from "./catalogue.ts";
import type { W6bScenarioKey } from "./scenarios/types.ts";

/** The one row the single-match script plays: the catalogue's double elimination. */
export const W6B_ROW: RowKey = "double_elim";

/** The field the script seeds: eight entrants, a full frame - the smallest one whose losers' bracket reverses a drop round (RB6-X2, c = 0), so a
 *  wrong drop order is something this run can witness. */
export const w6bField = (): number => 8;

export interface W6bCell { readonly row: RowKey; readonly sport: string }

/** The scenario's cells, in the registry's sport order, less the cells `isDropped` drops (the committed LIFECYCLE drops). */
export function w6bCells(key: W6bScenarioKey, isDropped: (row: RowKey, sport: string) => boolean = () => false): W6bCell[] {
  switch (key) {
    case "W6B_SINGLE_MATCH":
      return SPORT_KEYS.filter((sport) => !isDropped(W6B_ROW, sport)).map((sport) => ({ row: W6B_ROW, sport }));
  }
}

/** The row's bodies with every double elimination posted "single match" (`bracketReset: false`, which the product stores as sent). Every other body is
 *  posted as the row has it, and the input is not touched. A row with no double elimination is refused by name: a script pointed at the wrong row is a
 *  script to extend, never a silent no-op that would post the template's setting and call it the variant. */
export function singleMatchBodies(bodies: readonly StagePostBody[]): StagePostBody[] {
  if (!bodies.some((b) => b.kind === "double_elim")) throw new Error(`W6B: the row has no double elimination stage to post single match (${bodies.map((b) => b.kind).join(", ") || "no stages"})`);
  return bodies.map((b) => (b.kind === "double_elim" ? ({ ...b, config: { ...b.config, bracketReset: false } }) : b));
}
