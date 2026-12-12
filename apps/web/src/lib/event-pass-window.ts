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

/** A running pass is in its last days from this long before its end: the screens turn amber and say that nothing is deleted. Not a rule of
 *  the pass (it ends when it ends); only the moment a screen starts to say so. 7 days are 168 hours. */
export const PASS_ENDING_SOON_DAYS = 7;

export type PassStatus =
  /** The competition holds no pass. */
  | { kind: "none" }
  /** Nothing has been played: the clock has not started, and the pass stops at `stopsAt` whatever happens. */
  | { kind: "waiting"; stopsAt: Date }
  | { kind: "running"; endsAt: Date }
  | { kind: "ended"; endedAt: Date };

/** What a screen's own query reads of the pass row aliased `cp`, three columns: `${passLiveSql(sql)} as pass_live`,
 *  `cp.clock_started_at is not null as pass_started` and `${passEndsAtSql(sql)} as pass_at`. All three are null where a left join found no
 *  pass. */
export interface PassRowColumns {
  pass_live: boolean | null;
  pass_started: boolean | null;
  pass_at: Date | string | null;
}

/** Where the pass stands, from those three columns: the one reading of them, shared by every screen that shows the dates (`readPassRow` reads the row, this reads the columns). */
export function passStatusOfRow(row: PassRowColumns): PassStatus {
  if (row.pass_live === null) return { kind: "none" };
  if (row.pass_at === null) throw new Error("a pass row with no end: pass_ends_at answers null only where there is no pass");
  const at = new Date(row.pass_at);
  if (!row.pass_live) return { kind: "ended", endedAt: at };
  return row.pass_started ? { kind: "running", endsAt: at } : { kind: "waiting", stopsAt: at };
}

/** When the pass row aliased `cp` stops applying. Null where a left join found no pass. One fragment, because three timestamps in the wrong
 *  order would type-check and answer. */
export const passEndsAtSql = (q: postgres.ISql) => q`pass_ends_at(cp.purchased_at, cp.clock_started_at, cp.safety_stop_at)`;

/** The other two columns of `PassRowColumns` for the pass row aliased `cp`: has the clock started, and when does the pass end (the latest date
 *  where it has not). Written beside `${passLiveSql(sql)} as pass_live` in a screen's own query, so the verdict and the dates about it are read
 *  in one statement and can never describe two different moments. */
export const passDatesSql = (q: postgres.ISql) => q`cp.clock_started_at is not null as pass_started, ${passEndsAtSql(q)} as pass_at`;

/** Does the pass row aliased `cp` apply now, by the database's clock? Null where a left join found no pass, so as a predicate it is false. */
export const passLiveSql = (q: postgres.ISql) => q`${passEndsAtSql(q)} > now()`;
