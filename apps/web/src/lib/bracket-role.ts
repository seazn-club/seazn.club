// W4 app-A Task 4 (gap K3; extends X-RB-1): a knockout line's ROLE in its bracket — the final, a semi-final, the third
// place match — as a key that survives a Rebuild that changes the bracket's size. Pure and client-safe, like
// lib/rebuild-slots.ts, which reads it.
//
// Why a role and not a position: a knockout's `round_no` counts from the FIRST round (usecases/stages/generators.ts `bracketToGen`: the
// engine's round index + 1), so a bracket of 8 has its final in round 3 and a bracket of 16 in round 4. Rebuild carried
// slots by `(pool, round_no, seq)`, so an 8 → 9 Rebuild handed the old final's court and time to a new quarter-final.
// Counted back from the final instead — the final is depth 0, its semi-finals depth 1 — the final keeps the final's slot
// at every size.

/** The columns a role is read from. */
export interface BracketRoleRow {
  pool_id: string | null;
  round_no: number;
  seq_in_round: number;
  ext_key: string | null;
}

/** A bracket with no line but third-place ones has no final to count back from. Named, so a caller (and a test) can
 *  tell it from any other failure: an assumption made a guard, never a comment. */
export class BracketHasNoFinalError extends Error {
  constructor() {
    super("finalRoundOf: the bracket has no line outside a third-place match, so it has no final to count back from");
    this.name = "BracketHasNoFinalError";
  }
}

/** The third-place match: the engine names it `<prefix>-3p` (scheduling/bracket.ts `generateSingleElim`), and the app
 *  stores the engine's id as `ext_key` (usecases/stages/generators.ts `bracketToGen`). It sits in the final's round, so it is told apart by
 *  its key, never by its round. */
const isThirdPlace = (r: Pick<BracketRoleRow, "ext_key">): boolean => r.ext_key !== null && r.ext_key.endsWith("-3p");

/** The final's round: the highest `round_no` among the lines that are not the third-place match. */
export function finalRoundOf(rows: readonly BracketRoleRow[]): number {
  let max: number | null = null;
  for (const r of rows) if (!isThirdPlace(r) && (max === null || r.round_no > max)) max = r.round_no;
  if (max === null) throw new BracketHasNoFinalError();
  return max;
}

/** A line's role key: `<pool>:3p` for the third-place match, else `<pool>:<rounds before the final>:<seq>` — the final
 *  is `<pool>:0:1`, its semi-finals `<pool>:1:1` and `<pool>:1:2`. `finalRound` is the row's OWN bracket's
 *  (`finalRoundOf`), so the rows before and after a Rebuild are each keyed against their own final. */
export function bracketRoleKey(row: BracketRoleRow, finalRound: number): string {
  const pool = row.pool_id ?? "";
  if (isThirdPlace(row)) return `${pool}:3p`;
  return `${pool}:${finalRound - row.round_no}:${row.seq_in_round}`;
}

// W6 app PR A Task 8 (carried 2): a double elimination has two brackets, so "rounds before THE final" is not one number. A line's role is
// its LANE (winners' or losers'), how many rounds before THAT lane's own final it sits, and its game number (RB6-P1, P2); the grand final
// and the reset have one line each and are fixed roles. Counted per lane because the losers' bracket is twice as long as the winners'
// and neither lane's round_no moves with the other's: a field that grows by one entrant moves both finals.

export type DoubleElimLane = "WB" | "LB" | "GF" | "RESET";

/** A stored line outside the four a double elimination names (`wb-…`, `lb-…`, `gf`, `gf-reset`): a third place, a Swiss shell, no key at
 *  all. Named, so a caller and a test can tell it from any other failure: an assumption made a guard, never a comment. */
export class UnknownDoubleElimLineError extends Error {
  constructor(extKey: string | null) {
    super(`doubleElimLane: ${JSON.stringify(extKey)} is not a winners', losers', grand-final or reset line of a double elimination`);
    this.name = "UnknownDoubleElimLineError";
  }
}

/** The lane, from the stored `ext_key` (the engine's own line id, kept as `ext_key` by `bracketToGen`). */
export function doubleElimLane(extKey: string | null): DoubleElimLane {
  if (extKey === "gf") return "GF";
  if (extKey === "gf-reset") return "RESET";
  if (extKey !== null && extKey.startsWith("wb-r")) return "WB";
  if (extKey !== null && extKey.startsWith("lb-r")) return "LB";
  throw new UnknownDoubleElimLineError(extKey);
}

/** Each lane's own final round: the highest `round_no` among that lane's lines; null when the lane has none (a field of 2 has no losers'
 *  bracket, and no rows have no lane at all). */
export function doubleElimLaneFinals(rows: readonly BracketRoleRow[]): { WB: number | null; LB: number | null } {
  const finals: { WB: number | null; LB: number | null } = { WB: null, LB: null };
  for (const r of rows) {
    const lane = doubleElimLane(r.ext_key);
    if (lane !== "WB" && lane !== "LB") continue;
    if (finals[lane] === null || r.round_no > finals[lane]) finals[lane] = r.round_no;
  }
  return finals;
}

/** A line's role key: `<pool>:WB:<d>:<seq>` / `<pool>:LB:<d>:<seq>` with `d` = its lane's final round minus its own; `<pool>:gf`;
 *  `<pool>:gf-reset`. `finals` is the row's OWN stage's (`doubleElimLaneFinals`), so the rows before and after a Rebuild are each keyed
 *  against their own finals. */
export function doubleElimRoleKey(row: BracketRoleRow, finals: { WB: number | null; LB: number | null }): string {
  const pool = row.pool_id ?? "";
  const lane = doubleElimLane(row.ext_key);
  if (lane === "GF") return `${pool}:gf`;
  if (lane === "RESET") return `${pool}:gf-reset`;
  const final = finals[lane];
  // The finals are read off the same rows, so a keyed row's own lane always has one: a stale `finals` is refused, not guessed at.
  if (final === null) throw new UnknownDoubleElimLineError(row.ext_key);
  return `${pool}:${lane}:${final - row.round_no}:${row.seq_in_round}`;
}
