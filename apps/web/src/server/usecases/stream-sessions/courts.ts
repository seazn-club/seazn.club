import "server-only";
// Courts streaming at once (plan limits PR 4, D2; design 2026-12-06 §6): the plan's limit and the count admission weighs it
// against (see ./index.ts).
import { sql, type Tx } from "@/lib/db";
import { getLimit } from "@/lib/entitlements";
import { COURT_HOLDING_STATES } from "@/server/relay/domain/session";

/** The catalogue key (V577 §2): Community 1, Pro 4, Event Pass 8. NULL is unlimited. */
export const COURTS_AT_ONCE_KEY = "streaming.courts_at_once.max";

/** The organisation's limit for a start in `competitionId`: a live Event Pass on that competition answers it, else the plan. Null is
 *  unlimited; 0 is what `getLimit` answers for a plan with no row, and admission refuses every start on it (controller ruling: no
 *  plan streams at 0, and failing closed beats an unlimited fallback). Read before the admission transaction, as every plan read is. */
export function courtsAtOnceMax(orgId: string, competitionId: string): Promise<number | null> {
  return getLimit(orgId, COURTS_AT_ONCE_KEY, competitionId);
}

/** How many courts the organisation streams now: its sessions in a court-holding state (every active state but `ending`), phone and
 *  Seazn-hosted alike — a free stream holds a court as a paid one does. OBS starts no session, so it is never here.
 *  `exceptCourtLinkId`: a court start's own link. A court starts its next match before it ends the older one (court stream §5.4,
 *  "start first, then end"), so the session it is about to replace does not count against the start that moves it on.
 *  The admission transaction asks this under the organisation's lock (`takeOrgLock`), which every start of the organisation takes
 *  first, so two starts cannot both count the same free court. */
export async function countCourtSessions(exec: Tx | typeof sql, orgId: string, exceptCourtLinkId: string | null): Promise<number> {
  const [row] = await exec<{ n: number }[]>`
    select count(*)::int as n
      from fixture_stream_sessions
     where org_id = ${orgId}
       and state in ${exec([...COURT_HOLDING_STATES])}
       and (${exceptCourtLinkId}::uuid is null or court_link_id is distinct from ${exceptCourtLinkId}::uuid)`;
  return row!.n;
}
