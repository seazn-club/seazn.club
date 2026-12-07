import "server-only";
// W7a app PR B, T15 fix round 3 (re-review 2, D-1; V580 `entrants.session_pair`): the pairs an americano or mexicano draw mints to seat its players.
// They are the session's rows, so nobody edits one by itself: an emptied or changed pair breaks the round it plays in, and the next redraw cannot
// read it. An entry the organiser or a registrant made is never one, whoever is on it: the marker is written by the draw alone (`pairEntrantsFor`).
import { withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { AMERICANO_SESSION_PAIR, AMERICANO_SESSION_PAIR_EN } from "@/lib/americano-setup-refusals";
import type { AuthCtx } from "@/server/api-v1/auth";

/** Whether `e` is a pair a draw minted AND a court of an americano or mexicano seats. One no court seats any more (an Undo of the draw, a redraw) is
 *  nobody's: it shows and can be removed. */
const isSessionPairSql = (tx: Tx) => tx`
  e.session_pair and exists (select 1 from fixtures f join stages s on s.id = f.stage_id
                              where s.division_id = e.division_id and s.kind = 'americano' and e.id in (f.home_entrant_id, f.away_entrant_id))`;

/** 422 AMERICANO_SESSION_PAIR when `entrantId` is the session's own pair: asked by every door that changes its roster or status, or deletes it. */
export async function refuseSessionPair(tx: Tx, entrantId: string): Promise<void> {
  const [row] = await tx`select 1 from entrants e where e.id = ${entrantId} and ${isSessionPairSql(tx)}`;
  if (row !== undefined) throw new HttpError(422, AMERICANO_SESSION_PAIR_EN, AMERICANO_SESSION_PAIR, { entrant_id: entrantId });
}

/** Fix round 4: every pair a draw made, seated or not, for the Format card's count. After an Undo of the draw no court seats them, but the format
 *  change the card leads to removes them (`deleteUnseatedSessionPairs`), so the next format never takes them. */
export async function readMintedPairIds(auth: AuthCtx, divisionId: string): Promise<ReadonlySet<string>> {
  const rows = await withTenant(auth.orgId, (tx) => tx<{ id: string }[]>`select id from entrants where division_id = ${divisionId} and session_pair`);
  return new Set(rows.map((r) => r.id));
}

/** Fix round 4: the pairs a draw made go with the division's last americano or mexicano stage, in the transaction that deletes it: any other format
 *  draws every registered entrant. Only the marked rows no match seats, so never an entry a person made. While such a stage stands they stay: a
 *  Redo of its draw seats them again. */
export async function deleteUnseatedSessionPairs(tx: Tx, divisionId: string): Promise<void> {
  await tx`
    delete from entrants e
     where e.division_id = ${divisionId} and e.session_pair
       and not exists (select 1 from stages s where s.division_id = ${divisionId} and s.kind = 'americano')
       and not exists (select 1 from fixtures f where e.id in (f.home_entrant_id, f.away_entrant_id))`;
}

/** The division's session pairs, for the Entrants tab to leave out. The list itself (`listEntrants`, GET /divisions/{id}/entrants) keeps them: the
 *  fixtures name their sides by these ids. */
export async function readSessionPairIds(auth: AuthCtx, divisionId: string): Promise<ReadonlySet<string>> {
  const rows = await withTenant(auth.orgId, (tx) => tx<{ id: string }[]>`select e.id from entrants e where e.division_id = ${divisionId} and ${isSessionPairSql(tx)}`);
  return new Set(rows.map((r) => r.id));
}
