// W6 app PR B, Task 5 (X-DE-11, owner rulings 293 + 298; design §4.2): the double-elimination grand-final reset's STORED forms,
// read from the stored row alone - never from the grand final (GF1), never from which seat is home (RB6-D6). ONE spelling of the
// four forms, so the writer (`settleReset`, server/engine-db/competition/reset-row.ts), the guards and every reader agree on what
// a stored reset row means. Client-safe: no server import.
//
// The invariant these forms spell: **a reset row is seated if and only if it is owed** (design §4.2, RB6-G6).
//
//   if_needed  scheduled, no outcome, both seats empty - GF1 is unsettled; the row may hold a slot (RB6-G8).
//   owed       both finalists seated and no result yet - scheduled, in play, or held level (needs_decision).
//   not_owed   PR A's stored-void line (`isStoredVoidLine`): abandoned, no outcome, both seats empty. GF1 is settled and
//              did not earn a reset; the slot it held is released.
//   played     any settled result (decided, finalized, a walkover). Whatever play or the title rules made it.
//
// Anything else - a cancelled reset, an abandon that carries a result or seats, one seat held (a legacy staging row) - is a
// shape the product never writes. `resetRowForm` throws on it BY NAME (a guard, not a comment); `resetRowFormOrNull` is the
// reader a public page calls: it answers null (and the caller logs once), never a 500 over one bad row.
import { isStoredVoidLine } from "./bye-line";

/** The reset row's `ext_key` (`generateDoubleElim`: `gf` is GF1, `gf-reset` the rematch). The durable fact the row is told by:
 *  a row written before the `conditional` column held `conditional = false`, so the KEY is what identifies it. */
export const RESET_EXT_KEY = "gf-reset";
/** The ext_key of the FIRST grand final (GF1) - the line the reset is fed by (the engine's `generateDoubleElim` id for it). */
export const GRAND_FINAL_EXT_KEY = "gf";

export type ResetRowForm = "if_needed" | "owed" | "not_owed" | "played";

/** The columns the forms are read from. */
export interface ResetRowShape {
  status: string;
  outcome: unknown;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
}

/** A reset row whose stored shape is none of the four forms. */
export class ResetRowShapeError extends Error {
  constructor(readonly row: ResetRowShape) {
    super(
      `a reset row is seated if and only if it is owed: status "${row.status}", ` +
        `outcome ${row.outcome == null ? "none" : "present"}, seats ${[row.home_entrant_id, row.away_entrant_id].filter((s) => s !== null).length} of 2 is none of if_needed, owed, not_owed, played`,
    );
    this.name = "ResetRowShapeError";
  }
}

/** The statuses a reset can hold once it has a result (a decision, a walkover, a locked result). */
const PLAYED_STATUSES: ReadonlySet<string> = new Set(["decided", "finalized", "forfeited"]);
/** The statuses an unsettled reset holds: not played yet (`needs_decision`: held level, nobody seated by it). */
const OPEN_STATUSES: ReadonlySet<string> = new Set(["scheduled", "in_play", "needs_decision"]);

/** The form of a stored reset row, or null when the row is none of the four. Never throws. */
export function resetRowFormOrNull(row: ResetRowShape): ResetRowForm | null {
  if (PLAYED_STATUSES.has(row.status)) return "played";
  if (isStoredVoidLine(row)) return "not_owed";
  const seated = (row.home_entrant_id !== null ? 1 : 0) + (row.away_entrant_id !== null ? 1 : 0);
  if (!OPEN_STATUSES.has(row.status)) return null; // abandoned with an outcome or seats, cancelled, or a status this file does not know
  if (seated === 2) return "owed";
  // Nobody seated: only the plain "if needed" row (scheduled, no outcome) - a held or begun line always holds both finalists.
  if (seated === 0 && row.status === "scheduled" && row.outcome == null) return "if_needed";
  return null;
}

/** The form of a stored reset row; a shape outside the four forms throws `ResetRowShapeError`. For the writer, the guards and tests. */
export function resetRowForm(row: ResetRowShape): ResetRowForm {
  const form = resetRowFormOrNull(row);
  if (form === null) throw new ResetRowShapeError(row);
  return form;
}
