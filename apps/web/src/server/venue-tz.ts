// The VENUE lane's ONE database read (V305, "one zone per fixture").
//
// Review 2026-09-09 finding I3: three copies of this join existed — one in
// `public-site/data.ts` (Task 9, feeding `loadMatchCentre`), one in
// `server/overlay/load.ts` (stream overlay Task 0), and one inside
// `usecases/public.ts`'s `loadFixtureMatchCentreCtx`. Copies of a SQL shape
// drift silently: a mutation that blanked `org_tz` in one of them was invisible
// to every mocked unit test in the tree. This module is the single authority
// for "which column the venue lane reads"; `resolveVenueTz` (lib/tz.ts)
// remains the single authority for how it is validated.
//
// NEVER `pickTimezone` and never the `seazn_tz` cookie: a London-based
// organiser can run an event in Malaga, and the overlay is watched by an
// audience in neither.
import "server-only";
import { sql } from "@/lib/db";
import { resolveVenueTz } from "@/lib/tz";

/** The organisation's raw zone column, for callers that need the column ITSELF and not just the resolved zone —
 *  `loadMatchCentre` takes `orgTz`, so `getPublicFixture` reads this once and uses it for both. */
export interface VenueTzRow {
  org_tz: string | null;
}

/**
 * The organisation's zone for a division, in one round trip.
 *
 * A division has no zone of its own (owner, 2026-12-15): it reads its organisation's. `schedule_settings.tz` is not read.
 */
export async function venueTzRow(divisionId: string): Promise<VenueTzRow | undefined> {
  const [row] = await sql<VenueTzRow[]>`
    select o.timezone as org_tz
    from divisions d
    left join organizations o on o.id = d.org_id
    where d.id = ${divisionId}`;
  return row;
}

/** The resolved IANA zone for a division's venue: the organisation's, else UTC. A raw zone, never a pre-formatted label — the
 *  label is formatted by whichever surface holds the locale. */
export async function venueTzForDivision(divisionId: string): Promise<string> {
  const row = await venueTzRow(divisionId);
  return resolveVenueTz(row?.org_tz);
}
