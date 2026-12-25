import "server-only";
// A player who leaves the field leaves its ladders (RB7-D24, D26): the counterpart of ladder-late-entry.ts, for every door that takes an entrant
// out - a withdrawal, a disqualification and an organiser's status change (`writeEntrantPatch`), a registrant's own withdrawal before Start
// (registrations/withdraw.ts), a delete (`deleteEntrant`). Before Start as after it: a ladder takes challenges from the day it is made.
//
// In the door's own transaction, so nobody is out of the field and still on a ladder. Two calls, because the ladder's stored table is folded
// from the field: `leaveLadders` before the door writes that they left, `refoldLeftLadders` after it.
//
// LOCKS. The house order is `division:`, stage seats, `fixture:`, rows. `leaveLadders` takes `division:` (the doors that hold it already take it
// again at no cost), then the `fixture:` of each match it cancels, one of which a scorer may be scoring now (`cancelOpenChallenges` traces that),
// then the ladder's rows; the entrant's own row is the door's, after.
import type postgres from "postgres";
import { leaveLadder, refoldStoredTable } from "./ladder";

type Tx = postgres.TransactionSql;

export interface LeftLadders {
  stageIds: string[];
  /** The matches cancelled with their challenges: the door publishes them after it commits. */
  cancelled: string[];
}

/** Takes the entrant off every ladder of the division that is not finished: a finished one stands as it ended. */
export async function leaveLadders(tx: Tx, divisionId: string, entrantId: string, by: string | null): Promise<LeftLadders> {
  const left: LeftLadders = { stageIds: [], cancelled: [] };
  const [any] = await tx`select 1 from stages where division_id = ${divisionId} and kind = 'ladder' and status <> 'complete' limit 1`;
  if (!any) return left;
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
  const ladders = await tx<{ id: string }[]>`
    select id from stages where division_id = ${divisionId} and kind = 'ladder' and status <> 'complete' order by seq`;
  for (const { id } of ladders) {
    left.cancelled.push(...(await leaveLadder(tx, id, entrantId, by)));
    left.stageIds.push(id);
  }
  return left;
}

export async function refoldLeftLadders(tx: Tx, left: LeftLadders): Promise<void> {
  for (const stageId of left.stageIds) await refoldStoredTable(tx, stageId);
}
