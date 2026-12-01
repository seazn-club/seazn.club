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
  /** Absent reads as none (a wire shape that omits the column, like `isStoredVoidLine`'s own parameter). */
  outcome?: unknown;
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

/**
 * The form of a FIXTURE that may be the reset: null when it is not the reset (its `ext_key` is not `RESET_EXT_KEY`) or when its stored shape is none of the
 * four forms; never throws. The one question every list and bracket view asks (W6 app PR B Task 11: "Not needed" on the lists, "If needed" and the removed
 * tile on the bracket views), so the identification is spelled once: the KEY, as `settleReset` tells it - never `conditional`, which a row written before
 * that column holds as false, and which other lines may carry. A public reader calls this too, which is why it answers null instead of throwing.
 */
export function resetFormOf(f: ResetRowShape & { ext_key?: string | null }): ResetRowForm | null {
  return f.ext_key === RESET_EXT_KEY ? resetRowFormOrNull(f) : null;
}

/**
 * The ONE marker a public surface carries for an "if needed" reset (W6 app PR B Task 11 fix round 1, I1): true only for the reset row of a division whose first grand final is
 * unsettled - scheduled, no outcome, nobody seated. The hub card and rail chip, the match page, /present's "Coming up" and the competition poster all read the words "If needed" off
 * this one answer instead of printing the slot labels ("Winner of Grand final") and "Scheduled" for a match nobody owes yet. Never throws (a public reader).
 */
export function isIfNeededReset(f: ResetRowShape & { ext_key?: string | null }): boolean {
  return resetFormOf(f) === "if_needed";
}

/** What a bracket VIEW does with the reset line's own place (R24 picks 3 and 4): `if_needed` - the dashed "If needed" tile, the reserved column kept; `omit` - no tile,
 *  no "Reset" caption and no reserved column (the reset is not needed); `tile` - the ordinary tile it always was (owed, played, a shape no form can read, or a line that is not
 *  the reset). One decision, so the console, the public bracket, /present and the printed poster cannot disagree about it. */
export type ResetDrawing = "tile" | "if_needed" | "omit";

export function resetDrawing(f: ResetRowShape & { ext_key?: string | null }): ResetDrawing {
  const form = resetFormOf(f);
  if (form === "if_needed") return "if_needed";
  if (form === "not_owed") return "omit";
  return "tile";
}

/**
 * The rows the printed poster draws (`exports.ts`, double elimination). The engine lays the bracket out from the rows it is handed and has no word for a reset nobody owes, so
 * the app hands it none: a `not_owed` reset is dropped (the layout is then a reset-off division's), an `if_needed` one stays and is MARKED so the poster prints the owner's word
 * in its place. Every other row, including a void-shaped line that is not the reset, passes through untouched.
 */
export function resetPosterRows<R extends ResetRowShape & { ext_key?: string | null }>(rows: readonly R[]): (R & { posterIfNeeded: boolean })[] {
  return rows.filter((r) => resetDrawing(r) !== "omit").map((r) => ({ ...r, posterIfNeeded: resetDrawing(r) === "if_needed" }));
}
