import "server-only";
// The one read of a competition's pass row, for every screen that prints where the pass stands (plan 2026-12-06 Task C2b, fix round 1).
//
// The competition LAYOUT reads it for the paywall (is there a pass, does it still apply, may one be sold) and the competition PAGE reads it
// again, on each visit, for the dates beside the title. Two readers of one row was the review's I3: the layout is built once and kept while a
// visitor moves between pages below it, so a line finished there went on saying "start at the first match" after the first match had begun.
// Both now call this function, so what each asks of the row cannot drift.
//
// It answers from the competition, LEFT JOINing the pass: a competition that holds none returns a row too (`pass_key` null), and the
// competition's own status rides along, because whether a pass may be SOLD is judged from that, with or without one.
import { sql } from "@/lib/db";
import { passDatesSql, passLiveSql, type PassRowColumns } from "@/lib/event-pass-window";

export interface PassRow extends PassRowColumns {
  /** The rung on the row, or null where the competition holds no pass. */
  pass_key: string | null;
  /** The competition's own status. */
  status: string;
  /** The organisation's time zone: the one the pass's dates are printed in. */
  org_tz: string | null;
  /** Has anything that stands been played here? Asked only where it matters (see `readPassRow`); null where it was not asked or a pass is held. */
  played: boolean | null;
}

/**
 * The pass row of one competition, or undefined where the competition does not exist.
 *
 * It does NOT check who is asking: a caller holds the competition id from a lookup that was already scoped to its organisation (the layout's
 * and the page's slug resolvers go organisation first), and an id taken from a request without that lookup would read another
 * organisation's pass. `q` is for a test that forges a row and reads it inside one transaction, so `now()` is the same instant for both.
 *
 * `played` is the database's own `competition_has_play`, the question the purchase stamps its clock with and the buy page words its offer
 * by. It costs a scan of the competition's score events, so it is only evaluated when the caller asks AND no pass is held: the paywall's
 * sentence is the one place that needs it, and it needs it only for a competition still on offer.
 */
export async function readPassRow(competitionId: string, opts: { played?: boolean } = {}, q: typeof sql = sql): Promise<PassRow | undefined> {
  const played = opts.played ? q`case when cp.competition_id is null then competition_has_play(c.id) end` : q`null::boolean`;
  const [row] = await q<PassRow[]>`
    select cp.pass_key, c.status, ${passLiveSql(q)} as pass_live, ${passDatesSql(q)}, o.timezone as org_tz, ${played} as played
      from competitions c
      join organizations o on o.id = c.org_id
      left join competition_passes cp on cp.competition_id = c.id
     where c.id = ${competitionId}
     limit 1`;
  return row;
}
