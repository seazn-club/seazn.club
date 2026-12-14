import "server-only";
// The division name rule (P1 group 2, #334): no two LIVE divisions of a competition (not archived; a deleted one is gone)
// share a name, compared trimmed and case-folded. There is no database constraint - duplicates that already stand are left
// alone - so every door that brings a live name about asks here, under one lock per competition.
import type { Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";

/** The longest division name the API takes (`CreateDivision.name`). */
const NAME_MAX = 200;

/** Two names are the same name when these are equal. */
export const nameKey = (name: string): string => name.trim().toLowerCase();

/** Exclusive, to the commit. A create holds the competition's own lock only SHARED, so without this two creates of one name
 *  would each miss the other's row. Taken after the `division:<id>` lock by a save that takes both. */
export async function lockDivisionNames(tx: Tx, competitionId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"division-names:" + competitionId}))`;
}

/** The competition's live divisions other than `exceptId`, oldest first. */
async function liveDivisions(tx: Tx, competitionId: string, exceptId?: string): Promise<{ id: string; slug: string; name: string }[]> {
  const rows = await tx<{ id: string; slug: string; name: string }[]>`
    select id, slug, name from divisions
    where competition_id = ${competitionId} and archived_at is null
    order by created_at, id`;
  return rows.filter((d) => d.id !== exceptId);
}

/** 409 DIVISION_NAME_TAKEN, naming the division that holds the name (the screen links to it), when a live one does. */
export async function assertDivisionNameFree(tx: Tx, competitionId: string, name: string, exceptId?: string): Promise<void> {
  const taken = (await liveDivisions(tx, competitionId, exceptId)).find((d) => nameKey(d.name) === nameKey(name));
  if (taken) {
    throw new HttpError(409, "This competition already has a division with that name", "DIVISION_NAME_TAKEN", {
      divisionId: taken.id,
      slug: taken.slug,
      name: taken.name,
    });
  }
}

/** The name an archived division comes back under: its own, else "name (2)", "name (3)"..., the name shortened where the
 *  suffix would take it past the longest the API takes. */
export async function freeRestoredName(tx: Tx, competitionId: string, name: string, divisionId: string): Promise<string> {
  const taken = new Set((await liveDivisions(tx, competitionId, divisionId)).map((d) => nameKey(d.name)));
  let candidate = name;
  for (let n = 2; taken.has(nameKey(candidate)); n++) {
    const suffix = ` (${n})`;
    let base = name;
    // By whole characters, so a name ending in an emoji is never cut in half.
    while (base.length + suffix.length > NAME_MAX) base = Array.from(base).slice(0, -1).join("");
    candidate = base + suffix;
  }
  return candidate;
}
