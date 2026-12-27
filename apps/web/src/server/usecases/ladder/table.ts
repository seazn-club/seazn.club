import "server-only";
import type postgres from "postgres";
import { placementTable, type StandingsRow } from "@seazn/engine/competition";
import { canonicalJson } from "@/lib/canonical-json";
import { finalRungsOf, rungsOf } from "./book";
import { readLadder } from "./log";

type Tx = postgres.TransactionSql;

/**
 * A ladder's standings ARE its rungs (RB7-D28): every live entrant once, rank = rung. The rows are the ones a completed ladder has
 * always stored (`placementTable`): places alone, every count and the points 0, never `level`. So a board draws them as places only
 * (`slideshow-data.ts` `placesOnly`), in play as when it is finished. A finished ladder's are its final order, as its book reads it: a
 * result corrected after Finish folds the table again, and must not take off who left since or add who came.
 *
 * `started` is false for a ladder nobody has challenged on: its rows are the order it would start from, and the caller must not
 * store them - the field can still change, and so would the start.
 */
export async function ladderTable(tx: Tx, stageId: string): Promise<{ rows: readonly StandingsRow[]; started: boolean }> {
  const [stage] = await tx<{ finished: boolean }[]>`select status = 'complete' as finished from stages where id = ${stageId}`;
  const ladder = await readLadder(tx, stageId);
  return { rows: placementTable(stage?.finished ? finalRungsOf(ladder) : rungsOf(ladder)).rows, started: ladder.started };
}

/** Is `stored` the ladder's table as it stands? A ladder read before its standings were its rungs has a league table stored, with the
 *  points of its matches and without whoever had not played. */
export async function isLadderTable(tx: Tx, stageId: string, stored: readonly unknown[]): Promise<boolean> {
  return canonicalJson(stored) === canonicalJson((await ladderTable(tx, stageId)).rows);
}
