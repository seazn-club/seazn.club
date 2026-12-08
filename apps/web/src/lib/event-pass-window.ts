// The Event Pass's window: its figures, and the one way a query asks whether a pass applies (design 2026-12-06 §4).
//
// The rule itself is SQL, `pass_ends_at` (the `__event_pass_clock_and_credits` migration): nothing in TypeScript works out a pass's end, so
// there is no second copy to drift. The first two figures are here because the purchase writes the stop and the screens print both; a test
// holds them to the SQL's hours (event-pass-clock.test.ts). The third is not the window's: the active count alone reads it.
//
// No `server-only` and no runtime import: a screen may read the figures, and lib/entitlements.ts, which scripts load outside Next, reads the
// fragments.
import type postgres from "postgres";

/** A pass applies for this long from the first match that is started or scored. 30 days are 720 hours. */
export const PASS_WINDOW_DAYS = 30;
/** And never longer than this after it was bought, played or not. 90 days are 2160 hours. */
export const PASS_SAFETY_STOP_DAYS = 90;
/** After the pass has ENDED, a competition with a division still under way stays out of the active count for this long at most (owner ruling I2,
 *  refined 2026-12-08). Not the stop above: that one counts from the purchase. The rule is `liveUnpassedCompetition`'s. 90 days are 2160 hours. */
export const PASS_UNDER_WAY_DAYS = 90;

/** When the pass row aliased `cp` stops applying. Null where a left join found no pass. One fragment, because three timestamps in the wrong
 *  order would type-check and answer. */
export const passEndsAtSql = (q: postgres.ISql) => q`pass_ends_at(cp.purchased_at, cp.clock_started_at, cp.safety_stop_at)`;

/** Does the pass row aliased `cp` apply now, by the database's clock? Null where a left join found no pass, so as a predicate it is false. */
export const passLiveSql = (q: postgres.ISql) => q`${passEndsAtSql(q)} > now()`;
