// X-TP-3: a bracket's places can be SHARED (RB4-T2/T3/T6, X-FR-1) - two semi-final losers both 3rd, a joint 1st, a
// vacant title's 2nd. This is the one place that says which rows share a place, read from the RANK the engine stored
// (C8: the 4th row of a list may hold an entrant ranked 3rd - copy never reads the slot or the index).
// Pure and client-safe: no `server-only` import.
import { BRACKET_KINDS } from "@/server/public-site/champion";

export interface PlaceLabel {
  /** The place the engine stored for this entrant. */
  rank: number;
  /** Another row holds the same place. */
  shared: boolean;
}

/** Is `stageKind` a bracket kind, whose rows are PLACES (rank only) rather than a table's counts? */
export function isBracketPlacement(stageKind: string): boolean {
  return BRACKET_KINDS.has(stageKind);
}

/** W6 (X-FR-7, X-FR-9; RB6-R3, ruling 297): the one bracket kind whose places are shared by EXIT ROUND, so three or more rows may hold one
 *  rank (a 16-draw's four 9ths, a double walkover's three 4ths). Every other bracket kind's rule is "two at most" (X-FR-1). */
const SHARES_BY_EXIT_ROUND = "double_elim";

/**
 * The place label of every row, keyed by entrant. Throws by name on an assumption the engine's own checks also hold: a row without a
 * rank, or - for every kind but a double elimination (`stageKind`, required so a new caller cannot leave it out) - three rows on one rank
 * (those kinds share a place between TWO at most; the engine's `assertCompletedBracketPlaces` refuses more).
 */
export function bracketPlaceLabels(rows: readonly { entrantId: string; rank?: number }[], stageKind: string): Map<string, PlaceLabel> {
  const holders = new Map<number, number>();
  for (const row of rows) {
    if (row.rank === undefined) throw new Error(`bracketPlaceLabels: row ${row.entrantId} is a bracket place without a rank`);
    holders.set(row.rank, (holders.get(row.rank) ?? 0) + 1);
  }
  if (stageKind !== SHARES_BY_EXIT_ROUND) {
    for (const [rank, n] of holders) {
      if (n > 2) throw new Error(`bracketPlaceLabels: rank ${rank} is held by ${n} rows; a bracket shares a place between two at most`);
    }
  }
  return new Map(rows.map((row) => [row.entrantId, { rank: row.rank!, shared: holders.get(row.rank!)! > 1 }]));
}
