import "server-only";
// The dates a challenge is held to (RB7-D16, D17). To a player a deadline is a day, "Reply by 28 Dec", so it runs to the END of that day on the
// clock of the club the ladder is played in (owner, 2026-12-27), whatever hour the days began to count.
import type postgres from "postgres";
import { boardDayEnd } from "@/lib/schedule-board";
import { resolveVenueTz } from "@/lib/tz";
import { addYmdDays, zonedDateInput } from "@/lib/zoned-datetime";

/** The last moment of the day `days` after the one `from` falls on, in `tz`. Its own last millisecond, so the date anybody prints from it is that
 *  day. Counted in calendar days: a week in which the clocks change still ends at midnight. */
export const endOfDayAfter = (from: Date, days: number, tz: string): Date => new Date(boardDayEnd(addYmdDays(zonedDateInput(from, tz), days), tz) - 1);

/** The deadline `days` from now on this ladder, by the database's clock, which every reader compares it with. */
export async function dueInDays(tx: postgres.TransactionSql, stageId: string, days: number): Promise<Date> {
  const [row] = await tx<{ tz: string | null; now: Date }[]>`
    select o.timezone as tz, now() as now from stages s join organizations o on o.id = s.org_id where s.id = ${stageId}`;
  return endOfDayAfter(row!.now, days, resolveVenueTz(row!.tz));
}
