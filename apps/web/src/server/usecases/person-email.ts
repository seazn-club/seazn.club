import "server-only";
import type { Tx } from "@/lib/db";

/**
 * Saves the address a player has just signed in or claimed with on THEIR record, where it has none, so their next signed-out entry finds
 * it (`findPlayerPersonByEmail`, registrations/people.ts). An address already on the record always stays.
 *
 * Not saved when another record of the organisation already answers to that address and could be the same person (no date of birth on one
 * side, or the same date): the match takes a single holder only, so a second copy would leave the address finding nobody and turn every
 * later entry into one more record. A holder with a DIFFERENT date of birth is somebody else, and does not stop it.
 */
export async function saveOwnEmail(tx: Tx, personId: string, email: string): Promise<void> {
  const trimmed = email.trim();
  if (!trimmed) return;
  await tx`
    update persons p set email = ${trimmed}
    where p.id = ${personId} and p.email is null
      and not exists (
        select 1 from persons o
        where o.org_id = p.org_id and o.lane = p.lane and o.merged_into is null and o.id <> p.id
          and lower(o.email) = lower(${trimmed}) and coalesce(o.dob = p.dob, true))`;
}
