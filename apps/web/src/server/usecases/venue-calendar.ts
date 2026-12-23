import "server-only";
// Whole-venue hours and dates: one write for every court ticked, all of them or none. Hours and dates are written apart
// (`court_hours` or `court_exceptions`, never both), so two people editing one each cannot overwrite the other.
// `putCourtCalendar` (venues.ts), which replaces both for one court, stays for API users.
import type { Tx } from "@/lib/db";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { ClearVenueDates, PutVenueDates, PutVenueHours, VenueCalendarSaved } from "@/server/api-v1/schemas";
import { log } from "@/server/logger";
import {
  assertNoHoursOverlap,
  COURT_NOT_FOUND_CODE,
  courtCalendars,
  strandedFixtureIdsFor,
  VENUE_NOT_FOUND_CODE,
} from "./venues";

export const SPECIAL_OPENING_EXISTS_CODE = "SPECIAL_OPENING_EXISTS";
export const DATE_OUT_OF_RANGE_CODE = "DATE_OUT_OF_RANGE";

/** The schema reads year 0000 as a date (ISO has one); the database's calendar starts at year 1. */
function assertStorableDates(from: string): void {
  if (from < "0001") throw new HttpError(422, "Dates start at 0001-01-01", DATE_OUT_OF_RANGE_CODE);
}

/** Replaces the weekly hours of the courts named. Their dates are not touched. No hours at all means open all day. */
export async function putVenueHours(
  auth: AuthCtx,
  venueId: string,
  input: PutVenueHours,
): Promise<VenueCalendarSaved> {
  assertNoHoursOverlap(input.hours);
  return writeCourts(auth, venueId, input.court_ids, "venue_hours_replaced", async (tx, courtIds) => {
    await tx`delete from court_hours where court_id = any(${courtIds}::uuid[])`;
    await tx`
      insert into court_hours (court_id, org_id, weekday, open_min, close_min)
      select court_id, ${auth.orgId}, weekday, open_min, close_min
      from unnest(${courtIds}::uuid[]) as court_id,
        unnest(${input.hours.map((h) => h.weekday)}::int[], ${input.hours.map((h) => h.open_min)}::int[],
               ${input.hours.map((h) => h.close_min)}::int[]) as h(weekday, open_min, close_min)`;
  });
}

/**
 * Closes the courts named on every date from `from` to `to`, or opens them at special times. Their weekly hours are not
 * touched. A date holds one rule per court, so this overwrites what is there; a special opening it would change is a 409
 * naming the dates until `replace` is set.
 */
export async function putVenueDates(
  auth: AuthCtx,
  venueId: string,
  input: PutVenueDates,
): Promise<VenueCalendarSaved> {
  const { from, to, rule } = input;
  assertStorableDates(from);
  const open = rule.closed ? null : rule.open_min;
  const close = rule.closed ? null : rule.close_min;
  return writeCourts(auth, venueId, input.court_ids, "venue_dates_written", async (tx, courtIds) => {
    if (!input.replace) {
      const changed = await tx<{ date: string }[]>`
        select distinct date from court_exceptions
        where court_id = any(${courtIds}::uuid[]) and date between ${from}::date and ${to}::date and not closed
          and (open_min, close_min) is distinct from (${open}::int, ${close}::int)
        order by date`;
      if (changed.length > 0) {
        const dates = changed.map((c) => c.date);
        throw new HttpError(409, `A special opening is set on ${dates.join(", ")}`, SPECIAL_OPENING_EXISTS_CODE, { dates });
      }
    }
    await tx`
      insert into court_exceptions (court_id, org_id, date, closed, open_min, close_min)
      select court_id, ${auth.orgId}, ${from}::date + day, ${rule.closed}, ${open}::int, ${close}::int
      from unnest(${courtIds}::uuid[]) as court_id, generate_series(0, ${to}::date - ${from}::date) as day
      on conflict (court_id, date) do update
        set closed = excluded.closed, open_min = excluded.open_min, close_min = excluded.close_min`;
  });
}

/** Removes every closure and special opening from `from` to `to`, for the courts named: their weekly hours apply again. */
export async function clearVenueDates(
  auth: AuthCtx,
  venueId: string,
  input: ClearVenueDates,
): Promise<VenueCalendarSaved> {
  assertStorableDates(input.from);
  return writeCourts(auth, venueId, input.court_ids, "venue_dates_cleared", async (tx, courtIds) => {
    await tx`
      delete from court_exceptions
      where court_id = any(${courtIds}::uuid[]) and date between ${input.from}::date and ${input.to}::date`;
  });
}

/** The part the three writes share: every court is an active one of this venue or nothing is written, and the answer counts
 *  the unplayed matches now outside the hours on those courts, and the ones among them this write put there. */
async function writeCourts(
  auth: AuthCtx,
  venueId: string,
  requested: readonly string[],
  event: string,
  write: (tx: Tx, courtIds: string[]) => Promise<void>,
): Promise<VenueCalendarSaved> {
  // Lower case, as the database answers them: the calendars below are looked up by id.
  const courtIds = [...new Set(requested.map((id) => id.toLowerCase()))];
  const { before, after } = await withTenant(auth.orgId, async (tx) => {
    const [venue] = await tx<{ id: string }[]>`select id from venues where id = ${venueId}`;
    if (!venue) throw new HttpError(404, "venue not found", VENUE_NOT_FOUND_CODE);
    // Locked, in id order, so a second save of the same courts waits and then reads what the first one wrote.
    const courts = await tx<{ id: string }[]>`
      select id from courts
      where id = any(${courtIds}::uuid[]) and venue_id = ${venueId} and archived_at is null
      order by id for no key update`;
    if (courts.length !== courtIds.length) {
      throw new HttpError(404, "court not found among this venue's active courts", COURT_NOT_FOUND_CODE);
    }
    const before = await courtCalendars(tx, courtIds);
    await write(tx, courtIds);
    return { before, after: await courtCalendars(tx, courtIds) };
  });
  let strandedFixtureCount = 0;
  let newlyStrandedFixtureCount = 0;
  for (const courtId of courtIds) {
    const [was, is] = await strandedFixtureIdsFor(auth.orgId, courtId, [before(courtId), after(courtId)]);
    strandedFixtureCount += is!.size;
    newlyStrandedFixtureCount += [...is!].filter((id) => !was!.has(id)).length;
  }
  const saved = { courts: courtIds.length, strandedFixtureCount, newlyStrandedFixtureCount };
  log.info({ orgId: auth.orgId, venueId, ...saved }, event);
  return saved;
}
