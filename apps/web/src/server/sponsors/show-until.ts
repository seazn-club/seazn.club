// The SQL half of a sponsor's "Show until" date (#141, #238; the console's half is lib/sponsor-show-until.ts). Every reader
// that hides an archived sponsor (spec 2026-11-11 sponsor-archive D27) also hides one whose date has passed, so each of those
// statements carries this predicate beside `archived_at is null` (archive-reader-sweep.test.ts pins the set).
import type { sql, Tx } from "@/lib/db";

/**
 * True while the sponsor row `row` still shows: no date, or today (on the organisation's clock, `coalesce(timezone,'UTC')`)
 * is not past it. `row` is what the caller's statement calls the `sponsors` table. Built on the caller's own connection
 * (`exec`), so it takes no second one.
 */
export function stillShowing(exec: Tx | typeof sql, row: "sponsors" | "sp" = "sponsors") {
  return exec`(${exec(`${row}.show_until`)} is null or ${exec(`${row}.show_until`)} >= (now() at time zone coalesce(
    (select timezone from organizations where id = ${exec(`${row}.org_id`)}), 'UTC'))::date)`;
}
