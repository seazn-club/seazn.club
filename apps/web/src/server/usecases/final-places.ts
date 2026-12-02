import "server-only";
// Final places (Option A, owner 2026-12-02): what the "Final places" card on a division's bracket reads, for the two audiences.
//   - "staff"  (the console): each place carries WHERE the entrant went out ("Out in losers' round 2") - a staff-only line.
//   - "public" (the live page, ISR): the same places with NO exit line. `withoutExits` is applied HERE, the one door, so a public surface
//     cannot be handed a staff line by a caller that forgot to strip it.
import { withTenant } from "@/lib/db";
import { readDivisionFinalPlaces, withoutExits, type FinalPlacesRead } from "@/server/engine-db/competition";

export type FinalPlacesAudience = "staff" | "public";

/** The division's stages that have a final place now, by stage id: `{}` while nothing is out, and for a division with no knockout or
 *  double elimination. Read in the org's own tenant: the public page knows the org it is rendering, and RLS then holds either way. */
export async function finalPlacesOfDivision(orgId: string, divisionId: string, audience: FinalPlacesAudience): Promise<Record<string, FinalPlacesRead>> {
  const reads = await withTenant(orgId, (tx) => readDivisionFinalPlaces(tx, divisionId));
  return Object.fromEntries([...reads].map(([stageId, read]) => [stageId, audience === "public" ? withoutExits(read) : read]));
}
