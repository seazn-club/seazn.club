import "server-only";
import { sql } from "@/lib/db";
// The plan's `entrants.per_division.max`, judged ONE way at every door where an entrant can join a division.
//
// WHAT IT COUNTS. The places a division HOLDS (`heldPlaces`): live entrants (not withdrawn or disqualified) plus sign-ups that hold a
// place and are not entrants yet (pending, paid, confirmed). One count for the organiser's add, the import, the public sign-up, the
// organiser's Promote / Confirm / Waive, Reinstate and the public places-left. A withdrawn entrant holds nothing, and a sign-up holds a
// place from the moment it is let in, so a division fed by several doors never passes the cap by one door not seeing another's places.
//
// WHEN IT APPLIES. Before Start only. A division that is running (`active`, `completed`) is never blocked by the plan: a late entry, an
// import and a Reinstate go ahead past the cap, and Start itself never asks the plan (it asks the format's maximum, `formatMaxGate`,
// which no plan lifts). `planCapIn` is the one place that turns "the plan's limit" into "the limit that judges THIS division now".
//
// A plan cap of NULL is no plan cap. The format's maximum (`lib/format-max-entrants.ts`) still bounds what Start can draw.
//
// Capacity limits that are not the plan's (an online chess division's 256 and its bought size) are not lifted for a running division:
// the doors keep passing them through `online-entrant-cap.ts` as before.
import type { Tx } from "@/lib/db";
import { assertWithinLimit, getLimit } from "@/lib/entitlements";
import { HttpError } from "@/lib/errors";
import { assertOnlineHeldRoom, countOnlineHeld, lockDivisionForCap, sizeForDoor } from "@/server/external-play/online-entrant-cap";
import { divisionPlaysOnline, supportsOnlinePlay } from "@/server/external-play/online-play";

/** The entitlement key every door answers to. */
export const ENTRANT_CAP_KEY = "entrants.per_division.max";

/** A division that has started: its field is run by the format now, and the plan no longer decides who may join. */
export function isRunningDivision(status: string): boolean {
  return status === "active" || status === "completed";
}

/** The plan limit that judges a division in `status`: the plan's own before Start, none (null) once it is running. `planCap` is
 *  `getLimit` as the caller read it (null = unlimited). */
export function planCapIn(status: string, planCap: number | null): number | null {
  return isRunningDivision(status) ? null : planCap;
}

/** The places `divisionId` holds, read inside the door's transaction and after its `division:` lock. */
export function heldPlaces(tx: Tx, divisionId: string): Promise<number> {
  return countOnlineHeld(tx, divisionId);
}

/** Must a door take the division's advisory lock before it counts? Two adds that both read the last place would otherwise both pass.
 *  A division of a sport that can play online always did; any other takes it only when a plan cap will actually be judged (a finite
 *  cap on a division that has not started), so an arrival into one that nothing counts never queues behind a fixture writer. */
export function takesCapLock(division: { sport_key: string; status: string }, planCap: number | null): boolean {
  return supportsOnlinePlay(division.sport_key) || planCapIn(division.status, planCap) !== null;
}

/** Refuse (the plan's 402) when adding `adding` places would leave the division holding more than the plan allows before Start. A
 *  running division, and a plan with no cap, are never refused. The caller holds the `division:` lock (`takesCapLock`). */
export async function assertPlanRoom(tx: Tx, divisionId: string, status: string, planCap: number | null, adding: number): Promise<void> {
  const cap = planCapIn(status, planCap);
  if (cap === null) return;
  assertWithinLimit(cap, ENTRANT_CAP_KEY, (await heldPlaces(tx, divisionId)) + adding);
}

/** Reinstate (a departed entrant back in the field) takes a place like an add does: judged on the places held plus the returning one,
 *  against the plan before Start, and for an online chess division also against its online capacity and size. A running division is
 *  held to that online capacity alone. `planLimit` was read before the caller's transaction (`openPlanCapGuard`); the caller holds the
 *  `division:` lock. */
export async function assertReinstateRoom(tx: Tx, divisionId: string, planLimit: number | null): Promise<void> {
  const [division] = await tx<{ sport_key: string; config: unknown; status: string }[]>`
    select sport_key, config, status from divisions where id = ${divisionId}`;
  if (!division) return;
  const planCap = planCapIn(division.status, planLimit);
  const wouldHold = (await heldPlaces(tx, divisionId)) + 1;
  if (divisionPlaysOnline(division)) assertOnlineHeldRoom(planCap, wouldHold, await sizeForDoor(tx, divisionId));
  else assertWithinLimit(planCap, ENTRANT_CAP_KEY, wouldHold);
}

/** The plan's entrant cap for each competition an import's new entrants land in, read BEFORE the commit's transaction (`getLimit` asks
 *  the pooled connection, which inside a transaction is the pool self-deadlock, lib/db.ts). Which competitions: the divisions the
 *  import's stored plan names. The commit judges the plan it recomputes inside the transaction, and `assertImportEntrantRoom` refuses a
 *  division this read did not cover rather than letting it through unjudged. */
export async function importEntrantCaps(orgId: string, importId: string): Promise<Map<string, number | null>> {
  const [imp] = await sql<{ plan: unknown }[]>`select plan from imports where id = ${importId} and org_id = ${orgId}`;
  const ops = (imp?.plan as { ops?: unknown } | null | undefined)?.ops;
  const divisionIds = new Set<string>();
  if (Array.isArray(ops)) {
    for (const op of ops as { kind?: unknown; divisionId?: unknown }[]) {
      if (op?.kind === "entrant.create" && typeof op.divisionId === "string") divisionIds.add(op.divisionId);
    }
  }
  const caps = new Map<string, number | null>();
  if (divisionIds.size === 0) return caps;
  const competitions = await sql<{ competition_id: string }[]>`
    select distinct competition_id from divisions where id in ${sql([...divisionIds])} and org_id = ${orgId}`;
  for (const c of competitions) caps.set(c.competition_id, await getLimit(orgId, ENTRANT_CAP_KEY, c.competition_id));
  return caps;
}

/** An import's new entrants, judged on the places held before Start (`added`: entrants the import creates, by division). Divisions in
 *  id order, each under its `division:` lock (`takesCapLock`), so two commits touching several divisions never wait on each other in
 *  opposite orders. A division that has started takes them past the cap. Called inside the commit's transaction, before anything is
 *  written, so a refusal rolls back the whole file. */
export async function assertImportEntrantRoom(
  tx: Tx,
  added: ReadonlyMap<string, number>,
  capsByCompetition: ReadonlyMap<string, number | null>,
): Promise<void> {
  for (const [divisionId, adding] of [...added].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const [division] = await tx<{ sport_key: string; status: string; competition_id: string }[]>`
      select sport_key, status, competition_id from divisions where id = ${divisionId}`;
    if (!division) continue; // the plan's own resolve refuses a division that is gone
    if (!capsByCompetition.has(division.competition_id)) {
      throw new HttpError(409, "The divisions this import fills changed since it was planned. Plan the import again.");
    }
    const planCap = capsByCompetition.get(division.competition_id) ?? null;
    if (takesCapLock(division, planCap)) await lockDivisionForCap(tx, divisionId);
    await assertPlanRoom(tx, divisionId, division.status, planCap, adding);
  }
}
