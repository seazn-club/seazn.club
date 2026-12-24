import "server-only";
import type postgres from "postgres";
import { placementTable, type StandingsRow } from "@seazn/engine/competition";
import { canonicalJson } from "@/lib/canonical-json";
import { readLadder } from "./log";

type Tx = postgres.TransactionSql;

/**
 * A ladder's standings ARE its rungs (RB7-D28): every live entrant once, rank = rung. The rows are the ones a completed ladder has
 * always stored (`placementTable`): places alone, every count and the points 0, never `level`. So a board draws them as places only
 * (`slideshow-data.ts` `placesOnly`), in play as when it is finished.
 *
 * `started` is false for a ladder nobody has challenged on: its rows are the order it would start from, and the caller must not
 * store them - the field can still change, and so would the start.
 */
export async function ladderTable(tx: Tx, stageId: string): Promise<{ rows: readonly StandingsRow[]; started: boolean }> {
  const { order, field, started } = await readLadder(tx, stageId);
  // Somebody who left keeps a rung in the log until a `leave` takes it; they are not in the field, so not in the table.
  const live = new Set(field.live);
  const held = new Set(order);
  const rungs = [...order.filter((id) => live.has(id)), ...field.live.filter((id) => !held.has(id))];
  return { rows: placementTable(rungs).rows, started };
}

/** Is `stored` the ladder's table as it stands? A ladder read before its standings were its rungs has a league table stored, with the
 *  points of its matches and without whoever had not played. */
export async function isLadderTable(tx: Tx, stageId: string, stored: readonly unknown[]): Promise<boolean> {
  return canonicalJson(stored) === canonicalJson((await ladderTable(tx, stageId)).rows);
}
