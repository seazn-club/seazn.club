import "server-only";
// A late entrant to a RUNNING ladder joins the bottom rung (RB7-D22).
//
// A ladder's log starts with the field as it stood at its first challenge. Anyone admitted afterwards - an organiser's late
// add, a registration, an import, or a reinstated entrant who was out of the field at that first challenge - gets a `join`
// event (usecases/ladder/), in the transaction that admits them. Without it they held no rung: every challenge naming them
// refused LADDER_ENTRANT_FOREIGN and the ladder panel did not show them.
//
// WHERE: the bottom, below everyone, and nobody else moves. That is where a player who comes back returns to as well (RB7-D25, ruling 318):
// leaving took them off the ladder (ladder-leave.ts), so a reinstatement joins them like a newcomer and never finds an old rung. The
// organiser may then put them on another one (`placeOnLadder`).
//
// ONE door-side call (`appendToLadderOrder`), made by `createEntrants`, a registration's materialise, an import commit and a
// reinstatement. `issueChallenge` asks the same question again before it judges a challenge (`joinMissingEntrants`), so a
// door added later that forgets the call cannot strand a player.
import type postgres from "postgres";
import { refoldLadderTable } from "@/server/engine-db/competition";
import { joinMissingEntrants } from "./ladder";

type Tx = postgres.TransactionSql;

/** Join every live entrant a started ladder of the division does not hold yet, in this transaction. A ladder with no log
 *  writes nothing - its first challenge starts it from the whole live field, newcomers included - and a finished ladder is
 *  left as it ended. Idempotent: a second call finds everyone held and writes nothing. */
export async function appendToLadderOrder(tx: Tx, divisionId: string): Promise<void> {
  // A division with no started ladder has nobody to join to one, and this runs on EVERY door that admits an entrant: it
  // must not queue them on the division lock (swiss-late-entry.test.ts: an arrival into a ladder that nobody has challenged
  // on yet never waits on it). A first challenge that starts the log concurrently with this read starts it from the field it
  // can see, which may not hold a newcomer still uncommitted here: `issueChallenge` joins them at the next challenge.
  const [anyStarted] = await tx<{ n: number }[]>`
    select count(*)::int as n from stages s
    where s.division_id = ${divisionId} and s.kind = 'ladder' and s.status <> 'complete'
      and exists (select 1 from ladder_events e where e.stage_id = s.id and e.kind = 'start')`;
  if (anyStarted!.n === 0) return;
  // The same lock `issueChallenge` and the Swiss/knockout late-entry doors take, before the stage row is locked.
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
  const stages = await tx<{ id: string; has_table: boolean }[]>`
    select s.id, exists (select 1 from standings_snapshots ss where ss.stage_id = s.id) as has_table from stages s
    where s.division_id = ${divisionId} and s.kind = 'ladder' and s.status <> 'complete'
      and exists (select 1 from ladder_events e where e.stage_id = s.id and e.kind = 'start')`;
  for (const stage of stages) {
    await joinMissingEntrants(tx, stage.id);
    // The stored table lists every live entrant (RB7-D28), so it takes the newcomer now, not at the next result.
    if (stage.has_table) await refoldLadderTable(tx, stage.id, "roster");
  }
}
