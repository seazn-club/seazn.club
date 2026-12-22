import "server-only";
// The banner that asks an organisation for its name, on the organisation home (org-name banner, spec 2026-12-21). One question: should
// this viewer see it, and which name does it show?
//
//  - Only while the stored mark (`organizations.name_unconfirmed`, V593) says the app invented the name - "My organization" from
//    `ensureActiveOrg`, "{name} organisers" from the funnel claim - and nobody has saved or kept it since.
//  - Only to people who may edit the organisation: the same roles as the PATCH /api/orgs/{id} the banner saves through.
//  - The name is read with the mark, in one row, never from the cached membership list: the banner quotes what the public pages show.
import { sql } from "@/lib/db";

export interface OrgNameNoteData {
  orgId: string;
  /** The organisation's stored name, the one the app invented. */
  name: string;
}

/** What the name banner shows, or null when it is not shown: the name was chosen (or kept), or the viewer may not edit it. */
export async function orgNameNoteFor(org: { id: string }, canEdit: boolean): Promise<OrgNameNoteData | null> {
  if (!canEdit) return null;
  const [row] = await sql<{ name: string; name_unconfirmed: boolean }[]>`
    select name, name_unconfirmed from organizations where id = ${org.id}`;
  return row?.name_unconfirmed ? { orgId: org.id, name: row.name } : null;
}
