import "server-only";
// "Not the same person": the organiser's answer to a suggested pair, so the duplicates queue does not ask again (`person-duplicates.ts`
// skips these). Each pair is stored once, lower id first, whichever way round it was named.
//
// A merge removes nothing here: an answer given before it still stands when the merge is undone.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { COLS as PERSON_COLS, type PersonRow } from "./persons";

export interface DistinctPair {
  /** The older record, as in the queue the pair came from. */
  a: PersonRow;
  b: PersonRow;
  created_at: string;
}

/** Say that two people are not the same person. Saying it twice changes nothing. */
export async function markDistinct(auth: AuthCtx, a: string, b: string): Promise<void> {
  if (a === b) throw new HttpError(422, "a person cannot be told apart from themselves");
  await withTenant(auth.orgId, async (tx) => {
    // Row security hides other organisations' people, so "not here" covers them, an unknown id and a merged record alike.
    const people = await tx`select id from persons where id in ${tx([a, b])} and merged_into is null`;
    if (people.length !== 2) throw new HttpError(404, "person not found");
    // Ordered by Postgres, which compares ids as it does in the table's own check and in the queue.
    await tx`
      insert into person_distinct_pairs (org_id, person_low, person_high, created_by)
      values (${auth.orgId}, least(${a}::uuid, ${b}::uuid), greatest(${a}::uuid, ${b}::uuid), ${auth.userId})
      on conflict do nothing`;
  });
}

/** Take the answer back, so the pair is suggested again. A pair nobody told apart is left as it is. */
export async function restorePair(auth: AuthCtx, a: string, b: string): Promise<void> {
  await withTenant(auth.orgId, async (tx) => {
    await tx`
      delete from person_distinct_pairs
       where person_low = least(${a}::uuid, ${b}::uuid) and person_high = greatest(${a}::uuid, ${b}::uuid)`;
  });
}

/** The pairs told apart, newest first. A pair with a merged record in it is left out: restoring it would suggest nothing. */
export async function listDistinctPairs(auth: AuthCtx): Promise<DistinctPair[]> {
  const rows = await withTenant(auth.orgId, async (tx) => {
    return tx<{ a: PersonRow; b: PersonRow; created_at: Date }[]>`
      with live as (select ${tx(PERSON_COLS)} from persons where merged_into is null)
      select to_jsonb(a) as a, to_jsonb(b) as b, d.created_at
        from person_distinct_pairs d
        join live a on a.id in (d.person_low, d.person_high)
        join live b on b.id in (d.person_low, d.person_high) and (a.created_at, a.id) < (b.created_at, b.id)
       order by d.created_at desc, d.person_low, d.person_high`;
  });
  return rows.map((row) => ({ ...row, created_at: row.created_at.toISOString() }));
}
