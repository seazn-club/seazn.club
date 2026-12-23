import "server-only";
// Person use-cases (doc 08 §3): org-wide people registry, per-sport profiles,
// merge (dedupe). DOB/consent live here and are NEVER exposed publicly — the
// public read model goes through the consent-filtered views only.
import { createHash } from "node:crypto";
import type postgres from "postgres";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { likePattern } from "@/lib/like-pattern";
import { listSearchOf } from "@/lib/paged-list";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { assertUuid, type AuthCtx } from "@/server/api-v1/auth";
import { page, type ListQuery, type Page } from "@/server/api-v1/http";
import type { CreatePerson, PatchPerson, PutProfile } from "@/server/api-v1/schemas";
import { retireOrgPlayerMatches } from "@/server/public-site/player-matches-cache-keys";
import { firePersonRevalidate } from "@/server/public-site/revalidate";
import { entrantNamesFollowing, followRosterNames } from "./entrants";

export interface PersonRow {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  consent: unknown;
  external_ref: string | null;
  photo_path: string | null;
  /** Set once a player has claimed this row (PROMPT-53). */
  user_id: string | null;
  created_at: string;
  /** G1 (bench B03 product-gaps): 'player' | 'official' | 'coach' | 'staff'
   *  (persons_lane_check, V348/V356) — a person-registration fact, distinct
   *  from the per-fixture LineupSlot.role a coach is also named with. */
  lane: string;
  /** The two list reads and the player page's read only: an open, unexpired claim invite exists. */
  claim_pending?: boolean;
}

/** The columns of a `PersonRow`. */
export const COLS = ["id", "full_name", "dob", "gender", "consent", "external_ref", "photo_path", "user_id", "created_at", "lane"] as const;

// #404: `merged_into is null` on every read below is load-bearing, not defensive.
// An absorbed person is TOMBSTONED rather than deleted (six dependent tables are
// `on delete cascade`), so the row is still there and still passes RLS. Nothing
// in the type system catches a read that forgets the filter — a tombstone that
// leaks back into a list, a lookup or a guard is offered to the organiser as a
// live person and can be rostered, suspended, claimed or edited all over again.
// The merge history (person-merge.ts) is the one read that must see them.

// Player photos ride the same public 'assets' bucket as club badges; the
// public_photo consent flag gates display, not upload.
const PHOTO_BUCKET = "assets";
const PHOTO_MIME = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/webp", "webp"],
]);

export async function listPersons(auth: AuthCtx, query: ListQuery): Promise<Page<PersonRow>> {
  return withTenant(auth.orgId, async (tx) => {
    // claim_pending drives the console's invite → pending → claimed states
    // (PROMPT-53) — computed on the list read only.
    const rows = query.cursor
      ? await tx<PersonRow[]>`
          select ${tx(COLS)},
                 exists(select 1 from person_claims pc
                        where pc.person_id = persons.id and pc.claimed_at is null
                          and pc.revoked_at is null and pc.expires_at > now()) as claim_pending
          from persons
          where merged_into is null
            and (created_at, id) > (${query.cursor.createdAt}, ${query.cursor.id})
          order by created_at, id limit ${query.limit + 1}`
      : await tx<PersonRow[]>`
          select ${tx(COLS)},
                 exists(select 1 from person_claims pc
                        where pc.person_id = persons.id and pc.claimed_at is null
                          and pc.revoked_at is null and pc.expires_at > now()) as claim_pending
          from persons where merged_into is null
          order by created_at, id limit ${query.limit + 1}`;
    return page(rows, query.limit);
  });
}

/** Who is on the Directory's Players tab, narrowed by any of the three filters. */
export interface PersonsWanted {
  /** Part of a name or of a player ID (`external_ref`), any capitalisation, matched literally. Blank is no filter. */
  q: string;
  /** Only people in one of this club's teams. A person belongs to a club through `team_members` and nothing else. */
  clubId: string | null;
  /** Only people added in the last 30 days. */
  addedRecently: boolean;
  /** Only people this one could be merged with: not themselves, and of the same lane, because a merge refuses a player with an official. */
  mergesWith?: { id: string; lane: string };
}

/** One page of them. */
export interface ConsolePersonsQuery extends PersonsWanted {
  /** 1-based. A page past the end shows the last one. */
  page: number;
  per: number;
}

/** A person as the list shows them. `teams`: the names of the teams they are in; `clubs`: of the clubs of those teams, each once. Both in
 *  name order. */
export type ConsolePerson = PersonRow & { clubs: string[]; teams: string[] };

export interface ConsolePersonsPage {
  items: ConsolePerson[];
  /** Everyone who matches, on every page. */
  total: number;
  /** The page actually shown. */
  page: number;
  /** At least 1: nobody at all is one empty page. */
  pages: number;
}

/**
 * `o` is an official whose record is this row of `persons`: they have a page of their own under Officials, with their login, their consent
 * and their details. The Players list leaves these people out, and the merge of two of them starts and ends there (`officialsBehind`).
 *
 * Everybody else is on the Players list: a coach or member of staff, whose consent no other screen changes; a player who also officiates,
 * under their record as a player; and the record an official left behind when they were deleted, which has no other screen either.
 */
const isBehind = (tx: postgres.TransactionSql) => tx`persons.lane = 'official' and o.person_id = persons.id and o.org_id = persons.org_id`;

/** The official each of these people is the record behind, by person id. Nobody else is in the answer. One who is among the officials twice
 *  is there with the entry made first. */
export async function officialsBehind(auth: AuthCtx, personIds: string[]): Promise<Map<string, { id: string; display_name: string }>> {
  if (personIds.length === 0) return new Map();
  return withTenant(auth.orgId, async (tx) => {
    const rows = await tx<{ person: string; id: string; display_name: string }[]>`
      select distinct on (persons.id) persons.id as person, o.id, o.display_name
        from persons join officials o on ${isBehind(tx)}
       where persons.org_id = ${auth.orgId} and persons.id = any(${personIds})
       order by persons.id, o.created_at, o.id`;
    return new Map(rows.map(({ person, ...official }) => [person, official]));
  });
}

/** Counts them, and hands `read` the total with the condition they are picked by: over `persons`, under that name. */
function amongPersons<T>(
  auth: AuthCtx,
  query: PersonsWanted,
  read: (tx: postgres.TransactionSql, total: number, matching: postgres.PendingQuery<postgres.Row[]>) => Promise<T>,
): Promise<T> {
  const text = query.q.trim();
  return withTenant(auth.orgId, async (tx) => {
    const matching = tx`
      merged_into is null
      ${text ? tx`and (full_name ilike ${likePattern(text)} escape '\\' or external_ref ilike ${likePattern(text)} escape '\\')` : tx``}
      ${
        query.clubId
          ? tx`and exists (select 1 from team_members tm join teams t on t.id = tm.team_id
                            where tm.person_id = persons.id and t.club_id = ${query.clubId})`
          : tx``
      }
      ${query.addedRecently ? tx`and created_at >= now() - interval '30 days'` : tx``}
      ${query.mergesWith ? tx`and id <> ${query.mergesWith.id} and lane = ${query.mergesWith.lane}` : tx`and not exists (select 1 from officials o where ${isBehind(tx)})`}`;
    // Counted on its own, not `count(*) over ()`: a window count comes back on the rows, so a page past the end would have no total
    // to clamp by.
    const [counted] = await tx<{ total: number }[]>`select count(*)::int as total from persons where ${matching}`;
    return read(tx, counted!.total, matching);
  });
}

/** How many the Players tab has. */
export const personsTotal = (auth: AuthCtx, query: PersonsWanted): Promise<number> => amongPersons(auth, query, async (_tx, total) => total);

/**
 * The Directory's Players tab. Not `listPersons`: that is the public API's cursor read (oldest first, no search, no total) and feeds
 * the player pickers, so it stays as it is.
 *
 * Everyone unmerged is on it but the officials (`isBehind`). Asked who a record can be merged with, it offers its whole lane: an official
 * is merged with another official from their page.
 */
export function listPersonsForConsole(auth: AuthCtx, query: ConsolePersonsQuery): Promise<ConsolePersonsPage> {
  return amongPersons(auth, query, async (tx, total, matching) => {
    const pages = Math.max(1, Math.ceil(total / query.per));
    const page = Math.min(query.page, pages);
    // The page is cut first, and the clubs, the teams and the invite are looked up for its rows alone: beside `limit` they would be worked
    // out for everybody on the pages before it as well.
    const items = await tx<ConsolePerson[]>`
      select ${tx(COLS)},
             exists(select 1 from person_claims pc
                    where pc.person_id = persons.id and pc.claimed_at is null
                      and pc.revoked_at is null and pc.expires_at > now()) as claim_pending,
             array(select c.name from clubs c
                    where exists (select 1 from team_members tm join teams t on t.id = tm.team_id
                                   where tm.person_id = persons.id and t.club_id = c.id)
                    order by lower(c.name), c.id) as clubs,
             array(select t.name from team_members tm join teams t on t.id = tm.team_id
                    where tm.person_id = persons.id and t.org_id = ${auth.orgId}
                    order by lower(t.name), t.id) as teams
      from (select ${tx(COLS)} from persons where ${matching}
             order by lower(full_name), id
             limit ${query.per} offset ${(page - 1) * query.per}) persons
      order by lower(full_name), id`;
    return { items, total, page, pages };
  });
}

/** A person as a picker names them. */
export interface PersonHit {
  id: string;
  full_name: string;
  external_ref: string | null;
}

/** How many people a picker is offered for one search. */
const PERSON_HITS = 20;

/**
 * People whose name or player ID contains the text: the name that was typed first, then the names that start with it, then the rest.
 * Capitals, accents and runs of spaces do not tell two names apart, so "jose" finds "José" and he is not added a second time. The text
 * is read literally; no text finds nobody.
 */
export async function searchPersons(auth: AuthCtx, q: string): Promise<PersonHit[]> {
  const typed = listSearchOf({ q }).q;
  // The same folding as in the query below.
  const name = typed.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toLowerCase();
  if (name === "") return [];
  return withTenant(auth.orgId, (tx) => tx<PersonHit[]>`
    select p.id, p.full_name, p.external_ref
    from persons p
    cross join lateral (
      select lower(regexp_replace(regexp_replace(normalize(p.full_name, nfkd), '[\\u0300-\\u036f]', '', 'g'), '\\s+', ' ', 'g')) as name
    ) folded
    where p.merged_into is null
      and (folded.name like ${likePattern(name)} escape '\\' or p.external_ref ilike ${likePattern(typed)} escape '\\')
    order by folded.name <> ${name}, not starts_with(folded.name, ${name}), lower(p.full_name), p.id
    limit ${PERSON_HITS}`);
}

export async function createPerson(auth: AuthCtx, input: CreatePerson): Promise<PersonRow> {
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<PersonRow[]>`
      insert into persons (org_id, full_name, dob, gender, consent, external_ref, lane)
      values (${auth.orgId}, ${input.full_name}, ${input.dob ?? null}, ${input.gender ?? null},
              ${tx.json(input.consent as never)}, ${input.external_ref ?? null}, ${input.lane ?? "player"})
      returning ${tx(COLS)}`;
    return row;
  });
}

export interface PhotoFile {
  contentType: string;
  bytes: Buffer;
}

/** The one place person-photo bytes reach storage (PROMPT-65 §2 shares it
 *  with the /me self-service route): MIME-check, content-hash path, upload.
 *  Returns the storage path to record on persons.photo_path. */
export async function uploadPersonPhotoBytes(orgId: string, file: PhotoFile): Promise<string> {
  const ext = PHOTO_MIME.get(file.contentType);
  if (!ext) throw new HttpError(415, `unsupported image type '${file.contentType}'`);
  const hash = createHash("sha256").update(file.bytes).digest("hex").slice(0, 32);
  const path = `orgs/${orgId}/persons/${hash}.${ext}`;
  const { error } = await supabaseAdmin()
    .storage.from(PHOTO_BUCKET)
    .upload(path, file.bytes, { contentType: file.contentType, upsert: true });
  if (error) throw new HttpError(502, `photo upload failed: ${error.message}`);
  return path;
}

/** Upload a player's photo to storage and record its path (content-hash
 *  dedupe, mirroring club badges). */
export async function setPersonPhoto(auth: AuthCtx, id: string, file: PhotoFile): Promise<PersonRow> {
  const path = await uploadPersonPhotoBytes(auth.orgId, file);
  const updated = await withTenant(auth.orgId, async (tx) => {
    const [person] = await tx<PersonRow[]>`
      select id from persons where id = ${id} and merged_into is null`;
    if (!person) throw new HttpError(404, "person not found");
    const [row] = await tx<PersonRow[]>`
      update persons set photo_path = ${path} where id = ${id} returning ${tx(COLS)}`;
    return row!;
  });
  // After commit, awaited inside the request: the photo shows on the public
  // player card, the same as the player's own photo write (`setMyPersonPhoto`).
  await firePersonRevalidate([id], { person: id });
  return updated;
}

export async function getPerson(auth: AuthCtx, id: string): Promise<PersonRow> {
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<PersonRow[]>`
      select ${tx(COLS)} from persons where id = ${id} and merged_into is null`;
    if (!row) throw new HttpError(404, "person not found");
    return row;
  });
}

/**
 * The record behind a player's own page in the Directory. The id of a player who was merged away answers with the one that was kept, to
 * the end of the chain, so an old link still opens them: the page compares the ids and moves the address along.
 */
export async function getPersonForConsole(auth: AuthCtx, id: string): Promise<PersonRow> {
  assertUuid(id, "person");
  return withTenant(auth.orgId, async (tx) => {
    // `union`, not `union all`: a record met twice ends the walk, so a chain that closed on itself would be a 404 and not a hang.
    const [row] = await tx<PersonRow[]>`
      with recursive chain as (
        select id, merged_into from persons where id = ${id}
        union
        select kept.id, kept.merged_into from persons kept join chain on kept.id = chain.merged_into
      )
      select ${tx(COLS)},
             exists(select 1 from person_claims pc
                    where pc.person_id = persons.id and pc.claimed_at is null
                      and pc.revoked_at is null and pc.expires_at > now()) as claim_pending
      from persons
      where merged_into is null and id in (select id from chain)`;
    if (!row) throw new HttpError(404, "person not found");
    return row;
  });
}

/** The patch fields that change what the public player page's cached match
 *  lines may show about a person: their consent, the name those lines mask,
 *  and the date of birth that decides who may change that consent (an
 *  under-16's can only change here). `gender` and `external_ref` reach no
 *  public document. */
const PUBLIC_IDENTITY_FIELDS: readonly string[] = ["consent", "full_name", "dob"];

export async function patchPerson(auth: AuthCtx, id: string, patch: PatchPerson): Promise<PersonRow> {
  const updated = await withTenant(auth.orgId, async (tx) => {
    // The entrants whose names may be derived from this player's name, read
    // under the name they have BEFORE this write; they follow it below.
    const pending = patch.full_name === undefined ? [] : await entrantNamesFollowing(tx, id);
    const cols = Object.keys(patch);
    // Merged in the database, like the player's own switch (`setMyConsent`): a consent the patch does not name keeps what is stored.
    const values = { ...patch, ...(patch.consent ? { consent: tx`coalesce(consent, '{}'::jsonb) || ${tx.json(patch.consent as never)}` } : {}) };
    const [row] = await tx<PersonRow[]>`
      update persons set ${tx(values as never, ...(cols as never[]))}
      where id = ${id} and merged_into is null returning ${tx(COLS)}`;
    if (!row) throw new HttpError(404, "person not found");
    // A derived pair name follows its player's rename, in this transaction
    // (owner ruling 2026-09-22). An unchanged name rebuilds to itself and
    // moves nothing. The refresh below already reaches every division the
    // player is rostered in.
    await followRosterNames(tx, pending);
    return row;
  });
  // W2 Task 14 — after commit: a document rebuilt before it would put the old
  // consent straight back. The ISR pages first (the person's card at every
  // competition URL, whichever way this turned it, and every entry naming them
  // — `firePersonRevalidate`),
  // awaited so the tag reaches this request's flush; then the Redis poll
  // documents. Neither step rejects, so one failing never skips the other.
  if (Object.keys(patch).some((field) => PUBLIC_IDENTITY_FIELDS.includes(field))) {
    await firePersonRevalidate([id], { person: id });
    await retireOrgPlayerMatches(auth.orgId, { person: id });
  }
  return updated;
}

// The merge lives in person-merge.ts (#404). It used to end here with
// `delete from persons where id = duplicateId`, which cascade-destroyed the
// absorbed person's discipline history, stats, club membership, account claim
// and RSVPs; it now tombstones instead, and is reversible.

export async function getProfile(auth: AuthCtx, personId: string, sportKey: string): Promise<unknown> {
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<{ attributes: unknown }[]>`
      select attributes from player_profiles
      where person_id = ${personId} and sport_key = ${sportKey}`;
    if (!row) throw new HttpError(404, "profile not found");
    return { person_id: personId, sport_key: sportKey, attributes: row.attributes };
  });
}

export async function putProfile(
  auth: AuthCtx,
  personId: string,
  sportKey: string,
  input: PutProfile,
): Promise<unknown> {
  return withTenant(auth.orgId, async (tx) => {
    const [person] = await tx`
      select 1 from persons where id = ${personId} and merged_into is null`;
    if (!person) throw new HttpError(404, "person not found");
    const [sport] = await tx`select 1 from sports where key = ${sportKey}`;
    if (!sport) throw new HttpError(422, `unknown sport '${sportKey}'`);
    await tx`
      insert into player_profiles (person_id, sport_key, attributes, org_id)
      values (${personId}, ${sportKey}, ${tx.json(input.attributes as never)}, ${auth.orgId})
      on conflict (person_id, sport_key)
      do update set attributes = excluded.attributes`;
    return { person_id: personId, sport_key: sportKey, attributes: input.attributes };
  });
}
