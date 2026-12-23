import "server-only";
// #404 §6 — the duplicate queue. Ranked candidate PAIRS with the evidence that
// put them there; `person-merge.ts` performs the merge the organiser confirms.
//
// Ranking is a suggestion, merging is destructive, so the two live apart: this
// file may be re-tuned freely, and nothing here may ever write.
//
// Computed live on every read, deliberately NOT materialised. An org holds
// hundreds of people, so the self-join is cheap; a stale queue's failure mode
// is proposing a merge against facts that have since changed, and a wrong merge
// is the expensive thing (#404 exists because one already happened).
//
// The one thing kept is the organiser's own answer: a pair they called two different people (`person-distinct.ts`) is not suggested
// again.
import type postgres from "postgres";
import { withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { hasOfficialsPage, type PersonRow } from "./persons";

/** Why a pair was suggested. `detail` is org DATA — a name, a date, an entrant
 *  name — never a sentence, so the panel can phrase it in the viewer's locale. */
export type Evidence =
  | { kind: "name"; detail: string }
  | { kind: "dob"; detail: string }
  | { kind: "shared_entrant"; detail: string };

export interface Candidate {
  /** The older row — the default survivor the panel shows on the left. */
  a: PersonRow;
  b: PersonRow;
  score: number;
  evidence: Evidence[];
}

/** A shared normalised name is the entry ticket; the rest raises the rank. */
const SCORE_NAME = 1;
const SCORE_DOB = 2;
const SCORE_SHARED_ENTRANT = 1;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

interface CandidateRow {
  a: PersonRow;
  b: PersonRow;
  name_key: string;
  dob_match: boolean;
  dob_key: string | null;
  shared_entrant: string | null;
  score: number;
}

type Tx = postgres.TransactionSql;

/**
 * Everyone of one organisation whom the Players list shows, with the key their name is compared by.
 *
 * It must fold exactly as `personKeyResolver` does (schedule-ai/ - trim().toLowerCase().replace(/\s+/g," ")), or the queue and the
 * scheduling identity guard disagree on what "same name" means. `[[:space:]]` rather than `\s` so no backslash has to survive a JS
 * template literal on its way into SQL.
 */
const livePeople = (tx: Tx, orgId: string) => tx`
  live as (
    select id, full_name, dob, gender, consent, external_ref, photo_path,
           user_id, created_at, lane,
           lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))) as name_key
      from persons
     where merged_into is null and org_id = ${orgId} and not ${hasOfficialsPage(tx)}
  )`;

/**
 * The pairs worth asking about, once each, with the older row as `a`. The list, the count and the marks on the Players list all read this, so
 * they cannot disagree.
 *
 * Six rules SUPPRESS a pair outright rather than down-ranking it. The first four each describe a merge that must not happen:
 *
 *  - **differing non-null `dob`** - the strongest evidence in the data that these are two humans who share a name (#404 section 6). An
 *    organiser who knows better can still merge by hand with `allowDobMismatch`; the queue never suggests it.
 *  - **different lanes** (V348) - an official row and a player row for one human are legitimately separate identities; merging them
 *    destroys officiating history.
 *  - **tombstones on either side** - already absorbed, and `merged_into` is checked in the CTE so it holds for `a` and `b` alike.
 *  - **two different non-null `user_id`s** - the merge refuses this with a 422, so suggesting it is a dead end the organiser cannot
 *    clear.
 *  - **blank names** - they fold to '' and all match each other, so bucketing them would offer to fuse every unnamed person in the org.
 *  - **a pair the organiser said is not the same person** (V595), stored under its lower id first.
 */
const suggestedPairs = (tx: Tx) => tx`
  live a
  join live b
    on b.name_key = a.name_key
   and b.lane = a.lane
   and (a.created_at, a.id) < (b.created_at, b.id)
   and a.name_key <> ''
   and not (a.dob is not null and b.dob is not null and a.dob <> b.dob)
   and not (a.user_id is not null and b.user_id is not null and a.user_id <> b.user_id)
   and not exists (
     select 1 from person_distinct_pairs d
      where d.person_low = least(a.id, b.id) and d.person_high = greatest(a.id, b.id)
   )`;

/** How many pairs are waiting for an answer, without reading the pairs. */
export async function countDuplicateCandidates(auth: AuthCtx): Promise<number> {
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<{ total: number }[]>`with ${livePeople(tx, auth.orgId)} select count(*)::int as total from ${suggestedPairs(tx)}`;
    return row!.total;
  });
}

/** What the Players list says of the pairs that wait for an answer. */
export interface WaitingDuplicates {
  pairs: number;
  /** In every pair both records have the same date of birth. False when none waits. */
  sameDob: boolean;
}

export async function waitingDuplicates(auth: AuthCtx): Promise<WaitingDuplicates> {
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<WaitingDuplicates[]>`
      with ${livePeople(tx, auth.orgId)}
      select count(*)::int as pairs, coalesce(bool_and(coalesce(a.dob = b.dob, false)), false) as "sameDob" from ${suggestedPairs(tx)}`;
    return row!;
  });
}

/** Which of these people are in a pair that waits, whether the other one of it is among them or not. */
export async function inWaitingPairs(auth: AuthCtx, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  return withTenant(auth.orgId, async (tx) => {
    const rows = await tx<{ id: string }[]>`
      with ${livePeople(tx, auth.orgId)},
      waiting as (select a.id as older, b.id as newer from ${suggestedPairs(tx)} where a.id = any(${ids}) or b.id = any(${ids}))
      select id from live where id = any(${ids}) and id in (select older from waiting union select newer from waiting)`;
    return rows.map((row) => row.id);
  });
}

/** Ranked duplicate candidates for the org, most likely first. */
export async function listDuplicateCandidates(
  auth: AuthCtx,
  opts: { limit?: number },
): Promise<{ items: Candidate[] }> {
  const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const rows = await withTenant(auth.orgId, async (tx) => {
    return tx<CandidateRow[]>`
      with ${livePeople(tx, auth.orgId)}
      select to_jsonb(a) - 'name_key' - 'lane' as a,
             to_jsonb(b) - 'name_key' - 'lane' as b,
             a.name_key,
             (a.dob is not null and a.dob = b.dob) as dob_match,
             to_char(a.dob, 'YYYY-MM-DD') as dob_key,
             shared.display_name as shared_entrant,
             (${SCORE_NAME}
              + case when a.dob is not null and a.dob = b.dob then ${SCORE_DOB} else 0 end
              + case when shared.display_name is not null then ${SCORE_SHARED_ENTRANT} else 0 end
             ) as score
        from ${suggestedPairs(tx)}
        left join lateral (
          select en.display_name
            from entrant_members ma
            join entrant_members mb on mb.entrant_id = ma.entrant_id and mb.person_id = b.id
            join entrants en on en.id = ma.entrant_id
           where ma.person_id = a.id
           order by en.display_name, en.id
           limit 1
        ) shared on true
       -- Fully ordered: the panel shows a and b side by side, and an orientation
       -- or rank that moved between reads would move the survivor under the
       -- organiser's cursor between seeing the pair and confirming it.
       order by score desc, a.created_at, a.id, b.id
       limit ${limit}`;
  });

  return {
    items: rows.map((row) => {
      const evidence: Evidence[] = [{ kind: "name", detail: row.name_key }];
      if (row.dob_match && row.dob_key) evidence.push({ kind: "dob", detail: row.dob_key });
      if (row.shared_entrant) {
        evidence.push({ kind: "shared_entrant", detail: row.shared_entrant });
      }
      return { a: row.a, b: row.b, score: row.score, evidence };
    }),
  };
}
