// The one-name-per-division rule for the organiser's doors (BUG 6). The only unique index is (team_id, division_id), which
// says nothing about a typed name, so two "Gold Stars" were accepted and drawn against each other.
// Withdrawn and disqualified entrants have left the field and hold no name; a session pair is a name the app made, not one
// anybody typed.
import type postgres from "postgres";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { DUPLICATE_ENTRANT_NAME, entrantNameKey } from "@/lib/entrant-name-key";
import { HttpError } from "@/lib/errors";

export interface FieldName {
  id: string;
  team_id: string | null;
  display_name: string;
}

/** Serialise writers of one division's names: without it two requests both read "not taken" and both insert. Taken before
 *  any `division:` lock (createEntrants), and no other writer holds `division:` while asking for this one. */
export async function lockEntrantNames(tx: postgres.TransactionSql, divisionId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"entrant-name:" + divisionId}))`;
}

export async function fieldNames(tx: postgres.TransactionSql, divisionId: string): Promise<FieldName[]> {
  return tx<FieldName[]>`
    select id, team_id, display_name from entrants
    where division_id = ${divisionId} and session_pair = false
      and status not in ${tx([...DEPARTED_STATUS_KEYS])}`;
}

/** The entry holding `name`, or null. `self.teamId` is left out: the same team entering again is the unique index's to
 *  refuse, in its own words. A rename needs no exclusion - its caller asks only when the new name differs from the
 *  entrant's own. */
export function holderOf(
  field: readonly FieldName[],
  name: string,
  self: { teamId?: string | null } = {},
): FieldName | null {
  const key = entrantNameKey(name);
  if (key === "") return null;
  return (
    field.find(
      (e) => !(self.teamId && e.team_id === self.teamId) && entrantNameKey(e.display_name) === key,
    ) ?? null
  );
}

export function duplicateNameError(name: string, status = 409): HttpError {
  return new HttpError(status, `"${name}" is already in this division`, DUPLICATE_ENTRANT_NAME, { name });
}
