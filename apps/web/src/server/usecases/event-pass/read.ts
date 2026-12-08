import "server-only";
// The one read of a competition's pass row, for every screen that prints where the pass stands (plan 2026-12-06 Task C2b, fix round 1).
//
// The competition LAYOUT reads it for the paywall (is there a pass, does it still apply, may one be sold) and every page that draws the pass's
// state or dates (the competition page and the settings page) reads it again on each visit. Two readers of one row was the review's I3: the
// layout is built once and kept while a visitor moves between pages below it, so a line finished there went on saying "start at the first
// match" after the first match had begun. All of them now call this function, and `scope.ts` turns the row into what the client needs, so what
// each asks of the row, and what it makes of the answer, cannot drift.
//
// It answers from the competition, LEFT JOINing the pass: a competition that holds none returns a row too (`pass_key` null), and the
// competition's own status rides along, because whether a pass may be SOLD is judged from that, with or without one.
//
// Whether anything has been PLAYED is not asked here: only the buy page words its offer by it, and it asks `competitionHasPlay` itself.
import { cache } from "react";
import { sql } from "@/lib/db";
import { passDatesSql, passLiveSql, type PassRowColumns } from "@/lib/event-pass-window";

export interface PassRow extends PassRowColumns {
  /** The rung on the row, or null where the competition holds no pass. */
  pass_key: string | null;
  /** The competition's own status. */
  status: string;
  /** The organisation's time zone: the one the pass's dates are printed in. */
  org_tz: string | null;
}

/**
 * The pass row of one competition OF THIS ORGANISATION, or undefined where there is none (no such competition, or it belongs to another
 * organisation). The organisation is part of the question, not a courtesy: an id taken from anywhere but a lookup already scoped to the
 * organisation would otherwise read another organisation's pass, so the foreign case answers nothing instead of someone else's dates.
 *
 * `q` is for a test that forges a row and reads it inside one transaction, so `now()` is the same instant for both.
 */
export async function readPassRow(orgId: string, competitionId: string, q: typeof sql = sql): Promise<PassRow | undefined> {
  const [row] = await q<PassRow[]>`
    select cp.pass_key, c.status, ${passLiveSql(q)} as pass_live, ${passDatesSql(q)}, o.timezone as org_tz
      from competitions c
      join organizations o on o.id = c.org_id
      left join competition_passes cp on cp.competition_id = c.id
     where c.id = ${competitionId} and c.org_id = ${orgId}
     limit 1`;
  return row;
}

/**
 * `readPassRow` once per request: the layout and the page below it ask for the same row in one render, and React's `cache()` (the one
 * `slug-resolve.ts` uses for the same reason) answers the second asker from the first. On a client navigation only the page renders, so it
 * reads afresh: that is the point, and it is why the page asks too instead of trusting the layout.
 */
export const readPassRowOnce = cache((orgId: string, competitionId: string) => readPassRow(orgId, competitionId));
