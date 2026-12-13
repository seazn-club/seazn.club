// A match idle for 24 hours is not live (#240), as SQL over BASE tables. The rule is decided in the database ONCE:
// `public_fixtures_v.live_stale` (V585) is what the public pages read. A reader that cannot use that view (the hall TV's:
// a private competition and a quick match are not in it) asks this fragment instead, so the 24 hours are written in exactly
// two places that say the same thing, and no reader types its own. `__tests__/live-stale-sql.test.ts` (server/tv) holds the
// two to each other, row for row, boundary included. App-side reading of the flag: `lib/live-staleness.ts`.
import type postgres from "postgres";

type Tx = postgres.TransactionSql;

/**
 * The fixture `f` is in play and its `match_states` row `m` was last written more than 24 hours ago, as a boolean. A missing
 * state row is NOT stale (the left join gives null, and the coalesce turns it into false), and the comparison is strict: a row
 * written exactly 24 hours ago is still live. Display only: nothing writes to fixtures, match_states or the score ledger, and
 * the next score event moves `match_states.updated_at` and the match is live again. Never null, so `not (...)` is safe.
 *
 * The caller joins `match_states` (LEFT, or the rule would drop every match with no state row) under the alias `m`.
 */
export function liveStaleSql(tx: Tx | postgres.Sql, f = "f", m = "m") {
  return tx`(${tx(f)}.status = 'in_play' and coalesce(${tx(m)}.updated_at < now() - interval '24 hours', false))`;
}
