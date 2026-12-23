import "server-only";
// The person behind a registration: lookup / create / reconcile, and claim invites (see ./index.ts).
import { sql } from "@/lib/db";
import { isMinor } from "@/lib/registration-rules";
import { routes } from "@/lib/routes";
import { dispatchNow } from "@/server/email-outbox";
import { divisionPlaysOnline } from "@/server/external-play/online-play";
import { log } from "@/server/logger";
import { createSystemClaimInvite } from "../person-claims";
import { queueClaimInviteEmail } from "../claim-invite-mail";
import { saveOwnEmail } from "../person-email";
import type { Tx, AnySql } from "./types";
import { fallbackOrigin } from "./lookups";

/** The roster row a record is being found for, and the entry it sits on. */
export interface EntryRow {
  entrantId: string;
  rowId: string;
}

/**
 * Which of these records belong to OTHER players of the row's entry, so are never the answer for it: two rows of one entry are two
 * people unless both the name and the date of birth match (twins share an email and a date, an undated pair shares an email). A row that
 * has its record holds that one; a row still waiting for one holds the record it is about to get (its account's, or the one with its
 * name and date), so the order the rows were typed in does not decide who keeps their history. A member no row speaks for (added by
 * the organiser) counts by the name and date on the record. No row given: a one-player entry, where nobody else can hold anything.
 * `account`: the login this row speaks for (`speaksForAccount`), so a waiting teammate with the same login does not hold its record.
 */
async function heldByTeammates(
  db: AnySql,
  row: EntryRow | undefined,
  ids: string[],
  account: string | null = null,
): Promise<ReadonlySet<string>> {
  if (!row || ids.length === 0) return new Set();
  const held = await db<{ id: string }[]>`
    with me as (
      select id, registration_id, lower(trim(full_name)) as name, dob from registration_players where id = ${row.rowId}
    ), mate as (
      select rp.person_id, rp.user_id, lower(trim(rp.full_name)) as name, rp.dob
      from registration_players rp join me on rp.registration_id = me.registration_id and rp.id <> me.id
      where not (lower(trim(rp.full_name)) = me.name and rp.dob is not distinct from me.dob)
    )
    select p.id from persons p cross join me
    where p.id = any(${ids}::uuid[]) and (
      exists (
        select 1 from mate
        where mate.person_id = p.id or (mate.person_id is null
          and ((mate.user_id = p.user_id and p.user_id is distinct from ${account}::uuid) or (mate.dob = p.dob and mate.name = lower(trim(p.full_name))))))
      or (
        exists (select 1 from entrant_members em where em.entrant_id = ${row.entrantId} and em.person_id = p.id)
        and not exists (select 1 from registration_players rp where rp.registration_id = me.registration_id and rp.person_id = p.id)
        and not (lower(trim(p.full_name)) = me.name and p.dob is not distinct from me.dob)))`;
  return new Set(held.map((h) => h.id));
}

/**
 * Whether this row is the ONE of its entry that the account's record is for. Two waiting rows can carry one login: the captain filled in a
 * teammate's join on their own phone (the join no longer leaves the login there, but entries made before that are still waiting). The row
 * with the record's name comes first, then the submitter's own (consented in the submit's transaction), then the older one.
 */
async function speaksForAccount(tx: Tx, orgId: string, userId: string, row: EntryRow): Promise<boolean> {
  const [first] = await tx<{ id: string }[]>`
    select rp.id from registration_players rp
    left join persons own on own.org_id = ${orgId} and own.user_id = ${userId} and own.lane = 'player' and own.merged_into is null
    where rp.registration_id = (select registration_id from registration_players where id = ${row.rowId})
      and (rp.id = ${row.rowId} or (rp.user_id = ${userId} and rp.person_id is null))
    order by lower(trim(rp.full_name)) = lower(trim(own.full_name)) desc nulls last,
      (rp.source = 'captain_entered' and rp.consent_at = rp.created_at) desc nulls last, rp.created_at, rp.id
    limit 1`;
  return first?.id === row.rowId;
}

/** Whether the entry is in a division played online, where the board finds a player only by the login on their record. */
async function playsOnline(tx: Tx, entrantId: string): Promise<boolean> {
  const [division] = await tx<{ sport_key: string; config: unknown }[]>`
    select d.sport_key, d.config from entrants e join divisions d on d.id = e.division_id where e.id = ${entrantId}`;
  return division !== undefined && divisionPlaysOnline(division);
}

/** One date is a child's and the other an adult's: a parent signing up a child, or the reverse, never one person's typing slip. */
function childAndAdult(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const now = new Date();
  return isMinor(a, now) !== isMinor(b, now);
}

/**
 * Materialise a confirmed registration into an entrant (doc 16 §1.1:
 * "Registration → entrant on confirm"). Idempotent: entrant_id is set exactly
 * once under a row lock; a second call is a no-op. Individuals also get a
 * person (dob/gender feed eligibility). New persons are created with
 * consent.public_name = true (owner ruling 5 — registering is consent to a
 * public name); a REUSED or user_id-linked person's own consent, including
 * any opt-out, is left untouched — see findOrCreatePlayerPerson below.
 */
/**
 * #402 — resolve the registrant's player-lane person, or create it.
 *
 * The upsert (not select-then-insert) is what closes the race: two divisions
 * confirmed concurrently by one signed-in registrant both miss a select, and
 * both insert. Here `persons_org_user_lane_uq` arbitrates and the loser is
 * handed the winner's id. `do update set full_name = persons.full_name` is a
 * deliberate no-op — `do nothing` returns no row, and the existing person's own
 * data must win, so a later entry never overwrites full_name/dob/gender. A
 * divergence is a signal for #404's review queue, never an in-place edit.
 *
 * #404: the WHERE below must repeat `persons_org_user_lane_uq`'s predicate
 * VERBATIM, `and merged_into is null` included. Postgres infers a partial index
 * only when the index's predicate is implied by the statement's, so a stale
 * predicate here fails at RUNTIME with 42P10 ("no unique or exclusion
 * constraint matching the ON CONFLICT specification") — never at compile time.
 * The tombstone clause is also what lets a merged duplicate release the
 * identity slot so the survivor can hold it.
 *
 * Restored to `materialise`'s call path (RS001 follow-up): the account
 * lives on `registration_players.user_id` — set for the submitter's own row
 * at submit (design §4 step 1) or at claim/join (design §2 item 4), never on
 * the group, whose contact is often a rep entering OTHER people's entries
 * (see `loadPlayers`'s doc comment). `materialise` calls this per player, in
 * both the individual and team branches, whenever that player's row carries a
 * `user_id`; a row with none keeps the plain unlinked insert.
 *
 * A later entry may ADD two things to the account's own record, and only where it has none: the date of birth (`fillPersonDob`) and the
 * email (`saveOwnEmail` states when). Without the email a signed-in player's record could not be found by their next signed-out entry.
 *
 * The account's record is NOT used, and the entry goes the way a signed-out one does, to a record without the login, when one of the
 * two dates is a child's and the other an adult's (`childAndAdult`), or when the record is another player of this same entry
 * (`speaksForAccount`, `heldByTeammates`). Two different adult dates stay one person: more likely a slip. In a division played ONLINE
 * the dates do not count: a seat on a record without the login can never be played, and may have been paid for.
 */
export async function resolvePlayerPerson(
  tx: Tx,
  orgId: string,
  userId: string,
  fullName: string,
  dob: string | null,
  gender: string | null,
  email: string | null,
  row: EntryRow,
): Promise<string> {
  // Asked before the upsert, which would make a record under this row's name for a login that is the other row's.
  if (!(await speaksForAccount(tx, orgId, userId, row))) {
    return findOrCreatePlayerPerson(tx, orgId, fullName, dob, gender, email, row);
  }
  // consent defaults to public_name=true on the INSERT branch only (ruling
  // 5, review BLOCKER — this is the PRIMARY path a signed-in registrant's
  // own first-ever linked person takes, so it owes the ruling exactly like
  // findOrCreatePlayerPerson's anonymous-path insert does). The DO UPDATE
  // branch stays untouched: it never mentions consent, so a returning
  // person's own consent (including an opt-out) is never overwritten.
  const [person] = await tx<{ id: string; dob: string | null }[]>`
    insert into persons (org_id, full_name, dob, gender, user_id, lane, consent)
    values (
      ${orgId}, ${fullName}, ${dob}, ${gender}, ${userId}, 'player',
      ${tx.json({ public_name: true } as never)}
    )
    on conflict (org_id, user_id, lane)
      where user_id is not null and lane = 'player' and merged_into is null
    do update set full_name = persons.full_name
    returning id, to_char(dob, 'YYYY-MM-DD') as dob`;
  const somebodyElses =
    (childAndAdult(person.dob, dob) && !(await playsOnline(tx, row.entrantId))) ||
    (await heldByTeammates(tx, row, [person.id], userId)).has(person.id);
  if (somebodyElses) {
    return findOrCreatePlayerPerson(tx, orgId, fullName, dob, gender, email, row);
  }
  if (dob) await fillPersonDob(tx, person.id, dob, userId);
  if (email) await saveOwnEmail(tx, person.id, email);
  return person.id;
}

/**
 * #22 — the player-lane person an email points to, org-scoped, tombstones excluded; null rather than a guess. One address is often a
 * whole family's, so the date of birth decides:
 *
 *  - given a date, the ONE holder with that same date, whatever the name (a shorter name or a nickname says nothing on its own);
 *  - otherwise the only holder of the address, unless both sides have a date (they differ: two people). A holder with no date is still
 *    a match, and the caller fills it (`fillPersonDob`), so the next date tells them apart. The exception is a child's date against a
 *    record somebody has claimed: that is a parent's account, and it is left alone;
 *  - a record another player of the row's entry holds (`heldByTeammates`) is never the answer.
 */
export async function findPlayerPersonByEmail(
  db: AnySql,
  orgId: string,
  email: string,
  dob: string | null,
  row?: EntryRow,
): Promise<string | null> {
  const trimmed = email.trim();
  if (!trimmed) return null;
  const holders = await db<{ id: string; dob: string | null; claimed: boolean }[]>`
    select id, to_char(dob, 'YYYY-MM-DD') as dob, user_id is not null as claimed from persons
    where org_id = ${orgId} and lane = 'player' and merged_into is null
      and lower(email) = lower(${trimmed})`;
  const taken = await heldByTeammates(db, row, holders.map((h) => h.id));
  const sameDate = dob ? holders.filter((h) => h.dob === dob && !taken.has(h.id)) : [];
  if (sameDate.length === 1) return sameDate[0]!.id;
  const [only] = holders;
  if (!only || holders.length > 1 || taken.has(only.id)) return null;
  if (dob && only.dob) return null;
  if (dob && only.claimed && isMinor(dob, new Date())) return null;
  return only.id;
}

/** Fills a MISSING date of birth on the record of the player who just gave theirs, so it is not asked again and the next different date
 *  is somebody else's. Never replaces a date already there, and never writes to a record another account has claimed. */
export async function fillPersonDob(tx: Tx, personId: string, dob: string, userId: string | null): Promise<void> {
  await tx`
    update persons set dob = ${dob}
    where id = ${personId} and dob is null and (user_id is null or user_id = ${userId})`;
}

/**
 * RS008 review fix #8 (Minor) — like `findPlayerPersonByEmail` above, but for
 * a DISPLAY-NAME MASKING decision rather than identity resolution.
 * `findPlayerPersonByEmail`'s "zero or ambiguous both return null" rule is
 * correct for IDENTITY (never guess which of several duplicate people —
 * merge/#404 — a row belongs to), but wrong for a PRIVACY decision built on
 * top of it: treating "ambiguous" the same as "no match" makes the decision
 * fail OPEN (preview raw) exactly when it is least certain it should. This
 * returns every matching person's consent, org-scoped, tombstones excluded —
 * `anyOptedOut` (lib/name-display.ts) then applies its own "stricter wins
 * across several people" rule (ANY match opted out masks) the same way it
 * already does for a pair/team's several roster members. Zero matches
 * returns `[]` (`anyOptedOut([])` is `false`, identical to today's
 * behaviour for that case). Never used for identity/reconciliation — those
 * callers need `findPlayerPersonByEmail`'s EXACT-ONE guarantee and must keep
 * failing toward "create/leave as-is," not toward a privacy default.
 */
export async function playerPersonConsentsByEmail(
  db: AnySql,
  orgId: string,
  email: string,
): Promise<({ public_name?: boolean } | null)[]> {
  const trimmed = email.trim();
  if (!trimmed) return [];
  const matches = await db<{ consent: { public_name?: boolean } | null }[]>`
    select consent from persons
    where org_id = ${orgId} and lane = 'player' and merged_into is null
      and lower(email) = lower(${trimmed})`;
  return matches.map((m) => m.consent);
}

/**
 * #22 — fills a MISSING email onto an already-resolved person; never
 * overwrites one that differs (the `email is null` guard IS the rule, not
 * just an optimisation — a concurrent backfill from two rows racing the
 * same person is then a harmless double no-op instead of a decision about
 * which value wins). Matches the standing "never touch an existing
 * person's own data" rule's one stated exception (#22 brief: "adding an
 * email to a person that has none is acceptable"). Exported for
 * `registration-submit.ts`'s `joinTeamEntry` — a claim that finds no
 * BETTER match than the dummy person already on its row still gives that
 * dummy the email it was minted without.
 */
export async function backfillPersonEmail(tx: Tx, personId: string, email: string): Promise<void> {
  const trimmed = email.trim();
  if (!trimmed) return;
  await tx`update persons set email = ${trimmed} where id = ${personId} and email is null`;
}

/**
 * RS002 — person get-or-create for a player row with NO `user_id`.
 *
 * The only persons identity index (`persons_org_user_lane_uq`) is scoped to
 * `user_id is not null`, so it arbitrates nothing for an anonymous player.
 * Ruling taken this session (design §6, `_INDEX.md` "Person get-or-create
 * does NOT dedupe on name alone" — there is no `(org, name, dob)` unique
 * index and this does not add one): reuse an existing person ONLY when the
 * row carries a `dob` AND exactly one non-merged, player-lane person in this
 * org matches on `(lower(trim(full_name)), dob)`. No dob, zero matches, or
 * an AMBIGUOUS (2+) match all mint a new person rather than guess — a
 * duplicate person is a one-click #404 merge, whereas silently fusing two
 * different humans (same-named juniors, for instance) is not cleanly
 * reversible. A small per-org query by design; no index added for it.
 *
 * #22 (2026-08-30): EMAIL is now tried FIRST, ahead of dob — a captain-
 * entered row essentially never carries a dob (nothing requires one unless
 * the registrant ticks "I'm playing"), so the dob rule above rarely even
 * runs; email is the signal that is actually usually present (the cart
 * contact always has one, a claimer always gives one at their own claim
 * moment). Same conservatism, same "never guess" shape — see
 * `findPlayerPersonByEmail`. Each rule fills the blank the other one needs:
 * a person found by email gets the date just given, one found by name and
 * date gets the email, so the NEXT registration for the same human finds
 * them either way. When the address is no match, the name+dob rule and then
 * a new record follow.
 *
 * `row` is the roster row being seated, when the entry has several: the
 * records of its other players (`heldByTeammates`) are never the answer.
 *
 * Never REPLACES an existing person's own data (name/dob/gender/consent) —
 * that person may already carry answers, including a consent opt-out, that a
 * later same-named entry must not overwrite. New persons are created with
 * `consent.public_name = true` (owner ruling 5: registering is consent to a
 * public name; opt-out happens later, on the person, never here).
 */
export async function findOrCreatePlayerPerson(
  tx: Tx,
  orgId: string,
  fullName: string,
  dob: string | null,
  gender: string | null,
  email: string | null,
  row?: EntryRow,
): Promise<string> {
  const trimmedEmail = email?.trim() || null;
  if (trimmedEmail) {
    const matchId = await findPlayerPersonByEmail(tx, orgId, trimmedEmail, dob, row);
    if (matchId) {
      if (dob) await fillPersonDob(tx, matchId, dob, null);
      return matchId;
    }
  }
  if (dob) {
    const named = await tx<{ id: string }[]>`
      select id from persons
      where org_id = ${orgId} and lane = 'player' and merged_into is null
        and dob = ${dob} and lower(trim(full_name)) = lower(trim(${fullName}))`;
    const taken = await heldByTeammates(tx, row, named.map((m) => m.id));
    const matches = named.filter((m) => !taken.has(m.id));
    if (matches.length === 1) {
      if (trimmedEmail) await backfillPersonEmail(tx, matches[0]!.id, trimmedEmail);
      return matches[0]!.id;
    }
  }
  const [created] = await tx<{ id: string }[]>`
    insert into persons (org_id, full_name, dob, gender, email, consent)
    values (${orgId}, ${fullName}, ${dob}, ${gender}, ${trimmedEmail}, ${tx.json({ public_name: true } as never)})
    returning id`;
  return created!.id;
}

/** A roster slot as it stands when its player claims it: the entry is confirmed, so the slot already has a record. */
export interface ClaimedSlot extends EntryRow {
  orgId: string;
  /** The record the confirm gave the slot, from what the captain typed. */
  personId: string;
  /** What the captain had typed on the slot, before the claim wrote the joiner's answers over it. */
  typed: { full_name: string; dob: string | null; gender: string | null };
}

/**
 * The joiner's date corrects the captain's typing on the RECORD too, when that record is nothing but this entry's own: made with the
 * entry (one transaction, so one `created_at`), still what the captain typed, nobody's login, and nowhere else. Anything an organiser
 * may have done to it since - another entry, a club team, an official's role, a photo, a reference, a profile, a merge, a changed name,
 * gender or consent - makes it theirs, and it keeps its date. True when the date was written.
 */
async function correctTypedDob(tx: Tx, slot: ClaimedSlot, dob: string): Promise<boolean> {
  const { typed } = slot;
  const [corrected] = await tx<{ id: string }[]>`
    update persons p set dob = ${dob}
    from entrants e
    where p.id = ${slot.personId} and e.id = ${slot.entrantId} and p.created_at = e.created_at
      and p.user_id is null and p.dob = ${typed.dob}::date
      and lower(trim(p.full_name)) = lower(trim(${typed.full_name})) and p.gender is not distinct from ${typed.gender}
      and p.consent = ${tx.json({ public_name: true } as never)} and p.photo_path is null and p.external_ref is null
      and not exists (select 1 from registration_players rp where rp.person_id = p.id and rp.id <> ${slot.rowId})
      and not exists (select 1 from entrant_members em where em.person_id = p.id and em.entrant_id <> e.id)
      and not exists (select 1 from team_members tm where tm.person_id = p.id)
      and not exists (select 1 from officials o where o.person_id = p.id)
      and not exists (select 1 from player_profiles pp where pp.person_id = p.id)
      and not exists (select 1 from persons a where a.merged_into = p.id)
    returning p.id`;
  return corrected !== undefined;
}

/** Whether a claimed slot's own record can be the joiner's: the same date, or none yet and not a claimed account's when a child joins
 *  (`findPlayerPersonByEmail` draws the same line). */
async function recordFits(tx: Tx, personId: string, dob: string): Promise<boolean> {
  const [record] = await tx<{ dob: string | null; claimed: boolean }[]>`
    select to_char(dob, 'YYYY-MM-DD') as dob, user_id is not null as claimed from persons where id = ${personId}`;
  if (!record) return false;
  return record.dob === null ? !(record.claimed && isMinor(dob, new Date())) : record.dob === dob;
}

/**
 * #22 — the record a CLAIMED slot belongs on, for `registration-submit.ts`'s
 * `joinTeamEntry`: the strongest identity moment in the whole flow, since the
 * human gives their own date and email, or is signed in. Needed because
 * `materialise()` cannot retry once the entry is confirmed (its own `if
 * (reg.entrant_id) return` guard); a slot claimed BEFORE that needs none of
 * this, as `materialise()` finds the record from the row itself.
 *
 * In order: the joiner's account (`resolvePlayerPerson`, the same precedence
 * as `materialise()`); the record their email finds; the slot's own record,
 * when it can be theirs or is only the captain's typing (`correctTypedDob`),
 * with the email and date it was made without; else a record of their own.
 * `shared`: the slot's record is also another player's on this entry, so
 * that player keeps the place and this one needs a place of their own.
 */
export async function recordForClaimedSlot(
  tx: Tx,
  slot: ClaimedSlot,
  joiner: { full_name: string; dob: string; gender: string | null; email: string | null; userId: string | null },
): Promise<{ personId: string; shared: boolean }> {
  const { orgId, personId } = slot;
  const { full_name, dob, gender, userId } = joiner;
  const email = joiner.email?.trim() || null;
  const shared = (await heldByTeammates(tx, slot, [personId])).has(personId);
  if (userId) return { personId: await resolvePlayerPerson(tx, orgId, userId, full_name, dob, gender, email, slot), shared };
  const found = email ? await findPlayerPersonByEmail(tx, orgId, email, dob, slot) : null;
  if (found) {
    await fillPersonDob(tx, found, dob, null);
    return { personId: found, shared };
  }
  if (!shared && ((await recordFits(tx, personId, dob)) || (await correctTypedDob(tx, slot, dob)))) {
    if (email) await backfillPersonEmail(tx, personId, email);
    await fillPersonDob(tx, personId, dob, null);
    return { personId, shared };
  }
  return { personId: await findOrCreatePlayerPerson(tx, orgId, full_name, dob, gender, email, slot), shared };
}

/**
 * RS008 — invite ONE person to claim their profile, post-commit,
 * best-effort. Guards against the double-send `_INDEX.md` calls out: an
 * unclaimed person with several registrations (across unrelated
 * competitions, or a materialise() re-run) must never be re-invited (and
 * have their still-pending invite silently revoked) every time one of them
 * converges here — so this checks for an OPEN (unclaimed, unrevoked) claim
 * FIRST and skips silently if one already exists, rather than relying on
 * `createSystemClaimInvite`'s own revoke-and-replace (correct for the
 * deliberate, session-authed organiser action it was written for; wrong for
 * an automatic sweep that can run many times for the same person). Never
 * throws — a mail-provider hiccup, or any other failure here, must never
 * break the registration flow that triggered it.
 *
 * The claim and its invite email are one transaction of this function's own
 * (opened after the registration's has committed): the email goes on the
 * outbox (kind `claim_invite`, ref = the person) with the claim it carries,
 * so a refused enqueue rolls the claim back too and the next convergence
 * invites again. The first attempt is made right after that commits.
 */
async function maybeInviteClaim(orgId: string, personId: string, email: string): Promise<void> {
  try {
    // RS008 review fix #7 — this guard used to check ONLY claimed_at/
    // revoked_at, never expires_at. person-claims.ts's natural-expiry path
    // never sets revoked_at (only claimPerson/revokeClaimInvite/unlinkPerson
    // do), so an unclaimed invite that simply lapsed past its 14-day window
    // still reads as "open" here forever — this guard returned early
    // FOREVER, and createSystemClaimInvite (the only place that would ever
    // revoke-and-replace that stale row) was never even reached again. A
    // person whose one invite lapsed unclaimed could NEVER be auto-invited a
    // second time, permanently defeating the whole point of C (RS008's
    // claim-invite sweep). `expires_at > now()` makes an expired-but-not-
    // revoked row read as NOT open, so the sweep proceeds to
    // createSystemClaimInvite below — which ALREADY revokes any row matching
    // `claimed_at is null and revoked_at is null` (regardless of its own
    // expiry) before inserting the new one, so the stale row is revoked
    // there rather than needing a second, redundant revoke here. This is
    // also what keeps the partial unique index `person_claims_open_uq` (V276,
    // `where claimed_at is null and revoked_at is null` — no expiry
    // predicate of its own) from ever seeing two "open" rows at once.
    const [openClaim] = await sql<{ id: string }[]>`
      select id from person_claims
      where person_id = ${personId} and claimed_at is null and revoked_at is null
        and expires_at > now()
      limit 1`;
    if (openClaim) return;
    const outboxId = await sql.begin(async (tx) => {
      const invite = await createSystemClaimInvite(tx, orgId, personId, email);
      if (!invite) return null;
      // The EMAIL secret, not the console one: this mail is the invite's only
      // channel (no organiser console shows it), and opening it signs the player
      // in and claims in one tap. `invite.secret` is never used.
      return queueClaimInviteEmail(tx, {
        kind: "claim_invite",
        refType: "person",
        refId: personId,
        orgId,
        to: email,
        claimUrl: `${fallbackOrigin()}${routes.claim(invite.emailSecret)}`,
        personName: invite.person_name,
        orgName: invite.org_name,
        expiresAt: new Date(invite.expires_at),
      });
    });
    if (outboxId !== null) await dispatchNow([outboxId]);
  } catch (err) {
    log.error({ err, event: "registration.claim_invite_failed", org_id: orgId, person_id: personId }, "RS008 claim invite failed");
  }
}

/**
 * RS008 — fire-and-forget, called AFTER the caller's own transaction has
 * committed (never from inside one: this reads via the pooled `sql`, so a
 * call from inside an open tx would see none of that tx's own uncommitted
 * writes, and the email send below is network I/O that must never run
 * inside a held connection). Re-derives, fresh, every current member of
 * `entrantId`'s roster whose row is consented (`granted`/`guardian`, never
 * `pending` — nobody has agreed to anything for those yet) with an email on
 * file and no linked account — the exact gap RS008 closes: a captain-
 * entered player (or an anonymous captain's own row) whose consent is real
 * but who has no way to ever reach the `/me` opt-out that already exists
 * for everyone else.
 *
 * Safe to call unconditionally, repeatedly, from every convergence point
 * (`materialise()`'s callers, `joinTeamEntry`) — re-deriving fresh rather
 * than trusting a caller-supplied candidate list means it never matters
 * WHICH write caused a row to newly qualify, and `maybeInviteClaim`'s own
 * open-claim guard makes a repeat sweep of the same entrant a cheap no-op.
 * `person_id is not null` excludes a row nobody has resolved a person for
 * yet (an unmaterialised captain-entered slot) — nothing to invite there.
 */
export async function inviteUnclaimedMembers(orgId: string, entrantId: string): Promise<void> {
  try {
    const rows = await sql<{ person_id: string; email: string | null }[]>`
      select rp.person_id, coalesce(rp.email, p.email) as email
      from registration_players rp
      join registrations r on r.id = rp.registration_id
      join persons p on p.id = rp.person_id
      where r.entrant_id = ${entrantId}
        and rp.consent_status in ('granted', 'guardian')
        and rp.person_id is not null
        and p.user_id is null`;
    for (const row of rows) {
      if (!row.email) continue;
      await maybeInviteClaim(orgId, row.person_id, row.email);
    }
  } catch (err) {
    log.error({ err, event: "registration.claim_invite_sweep_failed", org_id: orgId, entrant_id: entrantId }, "RS008 claim invite sweep failed");
  }
}
