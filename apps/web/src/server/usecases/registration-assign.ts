import "server-only";
// RS009 — placing a pooled solo sign-up onto a team entry.
//
// A "solo sign-up" is someone who entered a TEAM division on their own
// (`registrations.free_agent`), because the division allows it. Until this
// module existed they had no way out of the pool: `joinTeamEntry` explicitly
// refuses a free agent, and nothing else wrote a roster row for them. The
// public stepper has nonetheless promised, since RS006, that "the organiser
// will assign you to a team once one has space" — this is that promise's
// implementation.
//
// A separate module rather than more of `registrations/` on purpose. That
// file is where this programme's lanes keep colliding (its index records
// two waves serialised behind exactly that), and everything here is reached
// through paths it already exports — `joinExistingEntrant`, `rosterCapExpr`,
// `audit`, `orgReg`. Nothing is reimplemented; the roster
// write, the person resolution and the cap expression each have one home
// and this is a caller, not a second copy.
import type postgres from "postgres";
import { randomUUID } from "node:crypto";
import { sql, withTenant } from "@/lib/db";
import { isSoloAssignableStatus } from "@/lib/registration-status";
import { HttpError } from "@/lib/errors";
import { getLimit } from "@/lib/entitlements";
import { log } from "@/server/logger";
import type { AuthCtx } from "@/server/api-v1/auth";
import { assertNotFrozen, frozenCompetitionIds } from "./entitlement-freeze";
import { openRegistrationSeatGate } from "./online-seat-gate";
import { fireDivisionRevalidate } from "@/server/public-site/revalidate";
import {
  assertOrganiserPromotionHasRoom,
  audit,
  divisionCtx,
  hashRegistrationToken,
  joinExistingEntrant,
  materialise,
  openRegistrationSeatGateFor,
  orgReg,
  releaseSoloSignUpPlacement,
  rosterCapExpr,
  rosterCapsOf,
  type RegistrationRow,
} from "./registrations";
import { soloSignUpAssignedEmail } from "@/lib/email";
import { deferred } from "@/lib/deferred";
import { dispatchNow, enqueueEmail, expiryWithin, recipientLocale } from "@/server/email-outbox";

type Tx = postgres.TransactionSql;

export interface AssignSoloSignUpInput {
  /** The pooled solo sign-up's own registration. */
  registration_id: string;
  /** The team entry to place them on. Must be in the same division. */
  target_registration_id: string;
}

export interface AssignSoloSignUpResult {
  registration_id: string;
  target_registration_id: string;
  /** The roster row created (or the one already there — this is idempotent). */
  player_id: string;
  target_display_name: string;
  roster_count: number;
  roster_cap: number | null;
}

export interface UnassignSoloSignUpResult {
  registration_id: string;
  /** Null when the entry was already in the pool — unassign is idempotent. */
  target_registration_id: string | null;
}

/** The one roster row that represents a solo sign-up's placement, if any.
 *  `assigned_from_registration_id` is unique where non-null (V388), so this
 *  is at most one row by construction rather than by convention. */
async function placementOf(
  tx: Tx,
  registrationId: string,
): Promise<{ id: string; registration_id: string; person_id: string | null } | null> {
  const [row] = await tx<{ id: string; registration_id: string; person_id: string | null }[]>`
    select id, registration_id, person_id from registration_players
    where assigned_from_registration_id = ${registrationId}`;
  return row ?? null;
}

/** Live roster size and cap for a team entry.
 *
 *  The cap comes from `rosterCapExpr` — the single source RS005 extracted so
 *  the join-time cap and the displayed `5/7` could not drift. Re-inlining
 *  that expression here is exactly the fork that extraction exists to
 *  prevent, so this joins the sports row as `sp` to satisfy its hardcoded
 *  alias. A NULL cap means unlimited, not zero. */
async function rosterState(
  tx: Tx,
  registrationId: string,
): Promise<{ count: number; cap: number | null }> {
  const caps = await rosterCapsOf(tx, tx`d.id = (select division_id from registrations where id = ${registrationId})`);
  const [row] = await tx<{ count: string; cap: number | null }[]>`
    select
      (select count(*)::text from registration_players rp where rp.registration_id = r.id) as count,
      ${rosterCapExpr(tx, caps)} as cap
    from registrations r
    join divisions d on d.id = r.division_id
    join sports sp on sp.key = d.sport_key
    where r.id = ${registrationId}`;
  return { count: Number(row?.count ?? 0), cap: row?.cap ?? null };
}

/** Does the target roster still satisfy its division's gender rule once this
 *  person joins?
 *
 *  Only `mixed` constrains composition (design §2 ruling 3: a mixed roster
 *  needs at least one of each gender). The check runs on the roster AS IT
 *  WOULD BE, not as it is — a mixed team of three men is legal while it is
 *  still filling and only becomes a problem if this is the last slot. So the
 *  refusal fires when adding this player makes the roster FULL and still
 *  single-gendered: blocking earlier would refuse a placement that the very
 *  next one would have made valid.
 *
 *  Returns a human reason, or null when the placement is fine. */
function compositionRefusal(
  category: string | null,
  genders: (string | null)[],
  capReached: boolean,
): string | null {
  if (category !== "mixed") return null;
  if (!capReached) return null;
  const seen = new Set(genders.filter((g): g is string => g === "m" || g === "f"));
  if (seen.size >= 2) return null;
  return "This would fill the team with players of one gender, and the division is mixed — a mixed team needs at least one of each.";
}

/**
 * Place a pooled solo sign-up onto a team entry in the same division.
 *
 * Idempotent: re-running with the same pair is a no-op that returns the
 * existing placement, because an organiser double-clicking Assign is not an
 * error and `entrant_members`' own PK already treats a repeat as nothing.
 *
 * The whole check-then-write runs inside ONE transaction holding a row lock
 * on the TARGET registration — the same `for update` lock `joinTeamEntry`
 * takes on the row it writes to. Assign and join compete for the same last
 * roster slot, so without sharing that lock two writers could each read
 * `6/7`, each decide there is room, and both insert. Whoever loses the race
 * here fails cleanly on a full roster instead of overfilling it.
 */
export async function assignSoloSignUp(
  auth: AuthCtx,
  input: AssignSoloSignUpInput,
): Promise<AssignSoloSignUpResult> {
  const { registration_id: sourceId, target_registration_id: targetId } = input;
  if (sourceId === targetId) {
    throw new HttpError(422, "An entry cannot be assigned to itself");
  }

  // The solo sign-up is the person being seated. When the team's entrant already exists their seat is made HERE (below), so the online-play
  // seat gate (online-seat-gate.ts) is asked about them as it is at every other door; a team not materialised yet is asked when
  // `materialise` seats the whole roster. Opened out here, before the transaction: the link table is sealed from the tenant role.
  const seatGate = await openRegistrationSeatGateFor(auth, sourceId);
  let americanoStages: string[] = [];

  const result = await withTenant(auth.orgId, async (tx) => {
    // LOCK ORDER: source, then target. Both functions in this file must use
    // the SAME order or they deadlock against each other — `orgReg` is not
    // just a read, it ends in `for update`, so it is the source-side lock.
    // The first version of this function locked target-then-source while
    // `unassignSoloSignUp` locked source-then-target, which is the textbook
    // AB/BA cycle: an assign and an unassign touching the same pair would
    // have had one side aborted by Postgres with a raw deadlock error, not a
    // clean refusal. Found in review, not by a test — a deadlock needs two
    // live transactions and nothing here runs two.
    const source = await orgReg(tx, sourceId);
    const [target] = await tx<
      { id: string; division_id: string; display_name: string; free_agent: boolean; status: string; entrant_id: string | null }[]
    >`
      select id, division_id, display_name, free_agent, status, entrant_id
      from registrations where id = ${targetId} for update`;
    if (!target) throw new HttpError(404, "That team entry no longer exists");
    if (!source.free_agent) {
      throw new HttpError(422, "Only a solo sign-up can be assigned to a team");
    }
    if (target.free_agent) {
      throw new HttpError(422, "A solo sign-up has no roster to assign anyone to");
    }
    if (target.division_id !== source.division_id) {
      throw new HttpError(422, "A solo sign-up can only join a team in the same division");
    }
    if (["withdrawn", "rejected", "expired"].includes(target.status)) {
      throw new HttpError(422, `That team entry is ${target.status} and is not taking players`);
    }
    if (["withdrawn", "rejected", "expired"].includes(source.status)) {
      throw new HttpError(422, `This entry is ${source.status} and cannot be placed on a team`);
    }
    // Waitlisted is NOT terminal, so neither guard above catches it — and it
    // is exactly the state that must not be placed. A waitlisted entry holds
    // no capacity spot and was charged nothing (`registration-submit.ts`
    // quotes `waitlisted ? 0 : fee`), so placing one would hand out a roster
    // place for free; and a waitlisted TEAM is not in the division yet, so
    // filling its roster commits a player to an entry that may never be
    // promoted. Promote first, then assign.
    if (source.status === "waitlisted") {
      throw new HttpError(
        422,
        "This entry is on the waitlist — promote it before placing them on a team",
      );
    }
    if (target.status === "waitlisted") {
      throw new HttpError(
        422,
        `${target.display_name} is on the waitlist — promote it before adding players`,
      );
    }
    // Ordered AFTER the waitlist refusals deliberately. This is the generic
    // "not seatable yet" catch-all, and `waitlisted` is one of the statuses
    // it would reject — so putting it first made the two specific messages
    // above unreachable and a waitlisted entry was told to "confirm it (or
    // mark it paid)" instead of "promote it". The test did not catch that,
    // because the generic sentence interpolates the status and therefore
    // still contained the word "waitlisted"; it now asserts on "promote".
    //
    // A `pending` entry has not paid (or, on a manual division, has not been
    // approved), and nothing downstream ever charges someone seated early —
    // assign is not a payment path. `paid` is fine: the money is in and only
    // the organiser's own confirm step is outstanding.
    if (!isSoloAssignableStatus(source.status)) {
      throw new HttpError(
        422,
        `This entry is ${source.status} — confirm it (or mark it paid) before placing them on a team`,
      );
    }
    // and only the organiser's own confirm step is outstanding.

    // Already placed? Same target = idempotent success; different target =
    // a refusal that names where they are, so the organiser can unassign
    // rather than guess why Assign did nothing.
    const existing = await placementOf(tx, sourceId);
    if (existing) {
      if (existing.registration_id === targetId) {
        const state = await rosterState(tx, targetId);
        return {
          registration_id: sourceId,
          target_registration_id: targetId,
          player_id: existing.id,
          target_display_name: target.display_name,
          roster_count: state.count,
          roster_cap: state.cap,
          alreadyPlaced: true,
          // The repeat queues nothing: the email was queued by the first assignment, in its own transaction. (A second Assign of the
          // same pair is the organiser's double-click, and must not mail the registrant twice.)
          emailId: null as string | null,
        };
      }
      const [{ display_name: onTeam }] = await tx<{ display_name: string }[]>`
        select display_name from registrations where id = ${existing.registration_id}`;
      throw new HttpError(409, `This player is already on ${onTeam}. Remove them from that team first.`);
    }

    const state = await rosterState(tx, targetId);
    if (state.cap !== null && state.count >= state.cap) {
      throw new HttpError(422, `${target.display_name} is full (${state.count}/${state.cap}).`);
    }

    // The solo sign-up's OWN roster row is the person being placed. A solo
    // entry has exactly one; if it somehow has none there is no name to put
    // on the roster and nothing sensible to invent.
    // consent_status/consent_at are read HERE, with the rest of the player,
    // rather than re-fetched inside the INSERT by a cross join. The cross
    // join made the insert silently write ZERO rows if that subselect ever
    // returned nothing, and `inserted.id` was then dereferenced three times
    // on undefined. One read, one guard, no second lookup that can disagree
    // with the first.
    const [row] = await tx<
      {
        id: string; full_name: string; email: string | null; dob: string | null;
        gender: string | null; user_id: string | null;
        consent_status: string; consent_at: Date | null;
      }[]
    >`
      select id, full_name, email, dob, gender, user_id, consent_status, consent_at
      from registration_players where registration_id = ${sourceId}
      order by created_at, id limit 1`;
    // Polish wave P5 (H-1): a solo sign-up made before the form collected its player (none of those has a row) is placed as its
    // registrant contact - the name the panel shows for it (submit's `entryDisplayName`), the person who filled the form and gave
    // its consent. No dob or gender (never asked) and no account (an account is tied only to a row with a known dob,
    // `deriveLinkUserId`). `materialise` / `joinExistingEntrant` resolve the person from this row as from any other.
    const player = row ?? {
      full_name: source.contact_name,
      email: source.contact_email,
      dob: null,
      gender: null,
      user_id: null,
      consent_status: "granted",
      consent_at: source.privacy_consent_at ?? source.created_at,
    };

    const capReached = state.cap !== null && state.count + 1 >= state.cap;
    const [division] = await tx<{ category: string | null; competition_id: string; name: string }[]>`
      select category, competition_id, name from divisions where id = ${target.division_id}`;
    const existingGenders = await tx<{ gender: string | null }[]>`
      select gender from registration_players where registration_id = ${targetId}`;
    if (!division) throw new HttpError(404, "That division no longer exists");
    const refusal = compositionRefusal(
      division.category,
      [...existingGenders.map((g) => g.gender), player.gender],
      capReached,
    );
    if (refusal) throw new HttpError(422, refusal);

    // The placed row carries the solo sign-up's OWN consent forward rather
    // than starting at 'pending'. They consented at their own submit — they
    // filled the form themselves — so making them re-consent would ask a
    // second time for something already given, and would show the organiser
    // a consent-pending player who has in fact consented. This is the one
    // way an `organiser_assigned` row differs from a `captain_entered` one,
    // where 'pending' is right because someone else typed the name.
    //
    // It carries the solo's account forward too (`user_id`), as it does to `joinExistingEntrant` below: a team that is not
    // materialised yet seats this row LATER, in `materialise`, which resolves the person by that account and reads the player's Lichess
    // link by it. Without it the row names nobody, and on an online division the confirm that seats the team refuses a solo who plays.
    let inserted: { id: string } | undefined;
    try {
      [inserted] = await tx<{ id: string }[]>`
        insert into registration_players
          (registration_id, org_id, full_name, email, dob, gender, source,
           consent_status, consent_at, assigned_from_registration_id, user_id)
        select ${targetId}, r.org_id, ${player.full_name}, ${player.email}, ${player.dob},
               ${player.gender}, 'organiser_assigned', ${player.consent_status},
               ${player.consent_at}, ${sourceId}, ${player.user_id}
        from registrations r where r.id = ${targetId}
        returning id`;
    } catch (err) {
      // 23505 is the partial unique index on assigned_from_registration_id:
      // one person, one team. The `existing` check above catches the ordinary
      // case, but two organisers pressing Assign on the same pooled player at
      // the same instant both pass it and the index decides. Without this the
      // loser gets a raw Postgres error as a 500; the refusal it deserves is
      // the same 409 the checked path already gives.
      if ((err as { code?: string }).code === "23505") {
        throw new HttpError(409, "This player has just been placed on another team");
      }
      throw err;
    }
    if (!inserted) throw new HttpError(404, "That team entry no longer exists");

    // Already materialised? Then `materialise()` will never revisit this
    // registration (it returns early once `entrant_id` is set), so the row
    // just inserted would never become an `entrant_members` row on its own —
    // the player would appear on the registration and be missing from the
    // team that actually gets fielded. That is finding #23's exact shape.
    // `joinExistingEntrant` is the shared path for precisely this, and its
    // docstring names RS009 as a caller.
    if (target.entrant_id) {
      // T15 fix round 2: a second person on an entry a drawn americano or mexicano seats as one player (`changeAmericanoPlayer`).
      const entrantId = target.entrant_id;
      const { changeAmericanoPlayer } = await import("./americano-roster");
      const { value: seated, stageIds } = await changeAmericanoPlayer(tx, auth.userId, target.division_id, entrantId, () => false, () =>
        joinExistingEntrant(tx, auth.orgId, entrantId, {
          id: inserted.id,
          full_name: player.full_name,
          dob: player.dob,
          gender: player.gender,
          email: player.email,
          user_id: player.user_id,
        }),
      );
      americanoStages = stageIds;
      // A refusal rolls the whole placement back: the roster row above, the person made for it, the seat.
      if (seated) await seatGate?.assertRoster(tx, target.division_id, [seated]);
    }

    // The one message this feature owes (owner ruling, 2026-08-30): the person who entered alone is told they now have a team. It is
    // queued HERE, in the assignment's own transaction and before its audit entry, so the placement, the email and the audit row commit
    // together or not at all; the first attempt is made after the commit (below), off the roster lock. The ref is the SOLO SIGN-UP
    // (`registration/<id>`): a later assignment of the same person to another team restates this one and supersedes it unread. There is
    // no once-key, because the repeat of the same pair never reaches this line (it returned `alreadyPlaced` above).
    let emailId: string | null = null;
    if (source.contact_email) {
      const ctx = await divisionCtx(tx, target.division_id);
      const locale = await recipientLocale(tx, { pick: source.locale, userId: source.user_id, orgDefault: ctx.default_locale });
      emailId = await enqueueEmail(tx, {
        kind: "solo_signup_assigned",
        refType: "registration",
        refId: sourceId,
        orgId: source.org_id,
        to: source.contact_email,
        ...(await soloSignUpAssignedEmail(
          {
            orgName: ctx.org_name,
            competitionName: ctx.comp_name,
            divisionName: division.name,
            playerName: player.full_name,
            teamName: target.display_name,
            refStatusUrl: null,
          },
          locale,
        )),
        transactional: false,
        expiresAt: expiryWithin(null),
      });
    }

    await audit(
      tx,
      division.competition_id,
      auth.orgId,
      "registration.solo_signup_assigned",
      { registration_id: sourceId, target_registration_id: targetId, player_id: inserted.id },
      auth.userId,
    );

    const after = await rosterState(tx, targetId);
    return {
      registration_id: sourceId,
      target_registration_id: targetId,
      player_id: inserted.id,
      target_display_name: target.display_name,
      roster_count: after.count,
      roster_cap: after.cap,
      alreadyPlaced: false,
      emailId,
    };
  }, seatGate?.tenant);

  if (americanoStages.length > 0) await (await import("./americano-roster")).refoldAmericanoStages(auth.orgId, americanoStages);
  // The first attempt is the request's, after the commit: the registrant is not kept waiting on the provider, a send never holds the roster
  // lock, and a placement that succeeded is not rolled back by a mail server having a bad day (a failed attempt is the outbox's retry).
  if (result.emailId !== null) {
    const emailId = result.emailId;
    deferred(() => dispatchNow([emailId]));
  }

  log.info(
    {
      orgId: auth.orgId,
      actorId: auth.userId,
      registrationId: result.registration_id,
      targetRegistrationId: result.target_registration_id,
      rosterCount: result.roster_count,
      rosterCap: result.roster_cap,
      alreadyPlaced: result.alreadyPlaced,
    },
    "registration: solo sign-up assigned to a team",
  );

  return {
    registration_id: result.registration_id,
    target_registration_id: result.target_registration_id,
    player_id: result.player_id,
    target_display_name: result.target_display_name,
    roster_count: result.roster_count,
    roster_cap: result.roster_cap,
  };
}

/**
 * Return a placed solo sign-up to the pool.
 *
 * Idempotent for the same reason assign is: an entry already in the pool is
 * the desired end state, so saying so again is not an error.
 *
 * Refused once the division has started. After that the roster is
 * scheduling's territory — fixtures, and possibly results, already reference
 * the entrant, and quietly pulling a player out from under them would leave
 * a board that no longer matches the teams that played.
 */
export async function unassignSoloSignUp(
  auth: AuthCtx,
  input: { registration_id: string },
): Promise<UnassignSoloSignUpResult> {
  const sourceId = input.registration_id;

  const result = await withTenant(auth.orgId, async (tx) => {
    // Lock order: source, then target — the same order assignSoloSignUp
    // uses, so the two can never deadlock. `orgReg` ends in `for update`, so
    // it IS the source-side lock; `releaseSoloSignUpPlacement` takes the
    // target-side one itself.
    const source = await orgReg(tx, sourceId);
    const found = await placementOf(tx, sourceId);
    if (!found) return { registration_id: sourceId, target_registration_id: null };

    // "Has the division started?" has two honest answers and this refuses on
    // either, because either means the roster is no longer the organiser's to
    // shuffle freely:
    //
    //  - FIXTURES EXIST. The real commitment: a fixture names the entrant, so
    //    pulling a player out from under it leaves a board that no longer
    //    matches the team about to play. Note `divisions` has no start date
    //    of its own — an earlier version read `divisions.starts_on` and every
    //    test said `column "starts_on" does not exist`.
    //  - The competition's own `starts_on` has passed. A date can arrive
    //    before anyone builds a schedule, and once a competition is under way
    //    its rosters should be settled regardless.
    // `started` is computed IN SQL, by the same expression `listRegistrations`
    // uses for its `division_started` column. The first version compared
    // `new Date(starts_on) <= new Date()` in JS while the read path compared
    // `c.starts_on <= current_date` in Postgres: two different clocks, which
    // disagree for hours around a start-date boundary. The hub would then
    // show Remove on a row the server refuses, or hide it on one the server
    // would have accepted. One expression, one answer.
    const [division] = await tx<{ competition_id: string; started: boolean }[]>`
      select d.competition_id,
             (exists (select 1 from fixtures f where f.division_id = d.id)
               or (c.starts_on is not null and c.starts_on <= current_date)) as started
      from divisions d join competitions c on c.id = d.competition_id
      where d.id = ${source.division_id}`;
    if (!division) throw new HttpError(404, "That division no longer exists");
    const started = division.started;
    if (started) {
      throw new HttpError(
        422,
        "This division has already started — its team sheets are set by the schedule now",
      );
    }

    // The delete itself is `releaseSoloSignUpPlacement` — the SAME helper
    // withdraw, reject and expiry call. Unassign used to carry its own inline
    // copy of those two deletes; four copies of one rule is four chances for
    // a fifth terminal path to be wired into only three of them. It re-reads
    // the placement under its own lock, which is also what closed the
    // stale-person_id race an earlier version of this function had.
    await releaseSoloSignUpPlacement(tx, sourceId);

    await audit(
      tx,
      division.competition_id,
      auth.orgId,
      "registration.solo_signup_unassigned",
      { registration_id: sourceId, target_registration_id: found.registration_id },
      auth.userId,
    );

    return { registration_id: sourceId, target_registration_id: found.registration_id };
  });

  log.info(
    {
      orgId: auth.orgId,
      actorId: auth.userId,
      registrationId: sourceId,
      targetRegistrationId: result.target_registration_id,
    },
    "registration: solo sign-up returned to the pool",
  );
  return result;
}

/** One assignable team in `listAssignTargets`' response. */
export interface AssignTarget {
  registration_id: string;
  display_name: string;
  roster_count: number;
  /** null = unlimited (the sport declares no lineup config) — same
   *  convention as `AssignSoloSignUpResult.roster_cap`. */
  roster_cap: number | null;
  is_full: boolean;
  genders: ("m" | "f" | "x" | null)[];
}

export interface ListAssignTargetsResult {
  division_id: string;
  division_category: string | null;
  targets: AssignTarget[];
}

/**
 * Every team `registrationId` (a pooled solo sign-up) could be assigned to:
 * the other registrations in its division that are NOT themselves free
 * agents and are not terminal (`withdrawn`/`rejected`/`expired` — the same
 * three statuses `assignSoloSignUp` refuses a TARGET for, above).
 *
 * `genders` rides along per target so the caller can explain, BEFORE the
 * click, why a mixed division will refuse a placement — the same rule
 * `compositionRefusal` (above) enforces server-side once the organiser
 * actually presses Assign. This is read-only and does not run that check
 * itself; it hands over what a caller would need to.
 *
 * `roster_cap` is a division/sport property (`rosterCapExpr`), so it is
 * identical across every target here — repeated per row rather than lifted
 * to the top level because a caller reading one target should not have to
 * cross-reference a sibling field to know whether it is full.
 *
 * Throws 404 when `registrationId` does not exist OR is not itself a solo
 * sign-up (`free_agent = false`) — the list is meaningless for anything
 * else. `assignSoloSignUp` refuses a non-free-agent SOURCE with a 422
 * instead, because that call is already committed to acting; a listing has
 * nothing to act on, so 404 (nothing to list) is the honest status.
 */
export async function listAssignTargets(
  auth: AuthCtx,
  registrationId: string,
): Promise<ListAssignTargetsResult> {
  return withTenant(auth.orgId, async (tx) => {
    const [source] = await tx<{ division_id: string; free_agent: boolean }[]>`
      select division_id, free_agent from registrations where id = ${registrationId}`;
    if (!source) throw new HttpError(404, "registration not found");
    if (!source.free_agent) {
      throw new HttpError(404, "This entry is not a solo sign-up");
    }

    const [division] = await tx<{ category: string | null }[]>`
      select category from divisions where id = ${source.division_id}`;
    const caps = await rosterCapsOf(tx, tx`d.id = ${source.division_id}`);

    const rows = await tx<
      {
        registration_id: string;
        display_name: string;
        roster_count: number;
        roster_cap: number | null;
        genders: (string | null)[];
      }[]
    >`
      select
        r.id as registration_id,
        r.display_name,
        (select count(*)::int from registration_players rp
          where rp.registration_id = r.id) as roster_count,
        ${rosterCapExpr(tx, caps)} as roster_cap,
        -- jsonb_agg, not array_agg: postgres.js's text-array-literal parser
        -- collapses a genuine SQL NULL element to the STRING "NULL" (proven
        -- with a raw script against this exact driver version — a one-player
        -- roster with no gender set came back as genders: ["NULL"], not
        -- [null]). jsonb_agg decodes through the driver's JSON path instead,
        -- which round-trips SQL NULL as JS null correctly.
        coalesce(
          (select jsonb_agg(rp.gender) from registration_players rp
            where rp.registration_id = r.id),
          '[]'::jsonb
        ) as genders
      from registrations r
      join divisions d on d.id = r.division_id
      join sports sp on sp.key = d.sport_key
      where r.division_id = ${source.division_id}
        and r.free_agent = false
        -- 'waitlisted' joins the terminal three deliberately: a waitlisted
        -- team is not in the division yet, so filling its roster would commit
        -- a player to an entry that may never be promoted. assignSoloSignUp
        -- refuses it server-side; offering it here would only spend a click
        -- to learn that.
        and r.status not in ('withdrawn', 'rejected', 'expired', 'waitlisted')
      order by r.display_name`;

    const targets: AssignTarget[] = rows.map((row) => ({
      registration_id: row.registration_id,
      display_name: row.display_name,
      roster_count: row.roster_count,
      roster_cap: row.roster_cap,
      is_full: row.roster_cap !== null && row.roster_count >= row.roster_cap,
      genders: row.genders as ("m" | "f" | "x" | null)[],
    }));

    return {
      division_id: source.division_id,
      division_category: division?.category ?? null,
      targets,
    };
  });
}

// ---------------------------------------------------------------------------
// Pool candidates & organiser team creation from solo pool
// ---------------------------------------------------------------------------

export interface PoolCandidate {
  registration_id: string;
  display_name: string;
  gender: "m" | "f" | "x" | null;
  status: string;
  created_at: Date;
}

export interface ListPoolCandidatesResult {
  division_id: string;
  division_name: string;
  division_category: string | null;
  roster_cap: number | null;
  candidates: PoolCandidate[];
}

export interface CreateTeamFromPoolInput {
  display_name: string;
  registration_ids: string[];
  confirm_over_capacity?: boolean;
}

export interface CreateTeamFromPoolResult {
  registration_id: string;
  entrant_id: string;
  display_name: string;
  assigned_count: number;
  roster_count: number;
  roster_cap: number | null;
  player_ids: string[];
}

interface ResolvedSoloPlayer {
  full_name: string;
  email: string | null;
  dob: string | null;
  gender: string | null;
  user_id: string | null;
  consent_status: string;
  consent_at: Date | null;
}

async function resolveSoloPlayerRow(
  tx: Tx,
  source: { id: string; contact_name: string; contact_email: string; privacy_consent_at: Date | null; created_at: Date },
): Promise<ResolvedSoloPlayer> {
  const [row] = await tx<ResolvedSoloPlayer[]>`
    select full_name, email, dob, gender, user_id, consent_status, consent_at
    from registration_players where registration_id = ${source.id}
    order by created_at, id limit 1`;
  return (
    row ?? {
      full_name: source.contact_name,
      email: source.contact_email,
      dob: null,
      gender: null,
      user_id: null,
      consent_status: "granted",
      consent_at: source.privacy_consent_at ?? source.created_at,
    }
  );
}

/** Validate a pooled solo registration for assignment to a team. Shares the exact refusal order of assignSoloSignUp. */
function assertSourceAssignable(
  source: { display_name: string; free_agent: boolean; status: string; division_id: string },
  expectedDivisionId: string,
): void {
  if (!source.free_agent) {
    throw new HttpError(422, "Only solo sign-ups can be placed onto a team");
  }
  if (source.division_id !== expectedDivisionId) {
    throw new HttpError(422, "A solo sign-up can only join a team in the same division");
  }
  if (["withdrawn", "rejected", "expired"].includes(source.status)) {
    throw new HttpError(422, `${source.display_name} is ${source.status} and cannot be placed on a team`);
  }
  if (source.status === "waitlisted") {
    throw new HttpError(422, `${source.display_name} is on the waitlist — promote it before placing them on a team`);
  }
  if (!isSoloAssignableStatus(source.status)) {
    throw new HttpError(
      422,
      `${source.display_name} is ${source.status} — confirm it (or mark it paid) before placing them on a team`,
    );
  }
}

/**
 * Pooled solo sign-ups in `divisionId` that can currently be grouped into a team:
 * `free_agent = true`, status in `'paid' | 'confirmed'`, and not yet placed.
 */
export async function listPoolCandidates(
  auth: AuthCtx,
  divisionId: string,
): Promise<ListPoolCandidatesResult> {
  return withTenant(auth.orgId, async (tx) => {
    const caps = await rosterCapsOf(tx, tx`d.id = ${divisionId}`);
    const [division] = await tx<{ id: string; name: string; category: string | null; roster_cap: number | null }[]>`
      select d.id, d.name, d.category, ${rosterCapExpr(tx, caps)} as roster_cap
      from divisions d
      join sports sp on sp.key = d.sport_key
      where d.id = ${divisionId}`;
    if (!division) throw new HttpError(404, "division not found");

    const rows = await tx<
      { registration_id: string; display_name: string; gender: string | null; status: string; created_at: Date }[]
    >`
      select
        r.id as registration_id,
        r.display_name,
        (select rp.gender from registration_players rp
          where rp.registration_id = r.id
          order by rp.created_at, rp.id limit 1) as gender,
        r.status,
        r.created_at
      from registrations r
      where r.division_id = ${divisionId}
        and r.free_agent = true
        and r.status in ('paid', 'confirmed')
        and not exists (
          select 1 from registration_players rp2
          where rp2.assigned_from_registration_id = r.id
        )
      order by r.created_at, r.id`;

    return {
      division_id: division.id,
      division_name: division.name,
      division_category: division.category,
      roster_cap: division.roster_cap,
      candidates: rows.map((r) => ({
        ...r,
        gender: (r.gender as "m" | "f" | "x" | null) ?? null,
      })),
    };
  });
}

/**
 * Organiser action: form a new confirmed team entry in `divisionId` out of selected
 * pooled solo sign-ups, materialise its entrant, place every player onto its roster
 * (via `materialise` -> `joinExistingEntrant`), and email each placed player.
 */
export async function createTeamFromPool(
  auth: AuthCtx,
  divisionId: string,
  input: CreateTeamFromPoolInput,
): Promise<CreateTeamFromPoolResult> {
  const displayName = input.display_name.trim();
  if (!displayName) throw new HttpError(422, "Enter a team name");
  const sourceIds = [...new Set(input.registration_ids)];
  if (sourceIds.length === 0) throw new HttpError(422, "Select at least one solo player from the pool");

  const frozen = await frozenCompetitionIds(auth.orgId);
  const [divMeta] = await sql<{ competition_id: string; org_id: string }[]>`
    select competition_id, org_id from divisions where id = ${divisionId} and org_id = ${auth.orgId}`;
  if (!divMeta) throw new HttpError(404, "division not found");

  const planLimit = await getLimit(auth.orgId, "entrants.per_division.max", divMeta.competition_id);
  const seatGate = await openRegistrationSeatGate({ divisionId, auth });

  const outcome = await withTenant(auth.orgId, async (tx) => {
    const caps = await rosterCapsOf(tx, tx`d.id = ${divisionId}`);
    const [division] = await tx<{
      id: string;
      competition_id: string;
      org_id: string;
      name: string;
      category: string | null;
      roster_cap: number | null;
      org_currency: string;
    }[]>`
      select d.id, d.competition_id, d.org_id, d.name, d.category,
             ${rosterCapExpr(tx, caps)} as roster_cap,
             o.currency as org_currency
      from divisions d
      join sports sp on sp.key = d.sport_key
      join organizations o on o.id = d.org_id
      where d.id = ${divisionId}`;
    if (!division) throw new HttpError(404, "division not found");
    assertNotFrozen(frozen, division.competition_id);

    if (division.roster_cap !== null && sourceIds.length > division.roster_cap) {
      throw new HttpError(
        422,
        `This division allows up to ${division.roster_cap} players per team (${sourceIds.length} selected).`,
      );
    }

    // LOCK ORDER (online-entrant-cap.ts): registration rows first, then the `division:` lock, then registration_settings - the last
    // two are taken by the room check below. The other way round deadlocks against any door that already holds one of these players.
    // Among themselves the rows are locked in id order, so two creates over the same players queue instead of crossing.
    const lockedSources = await tx<
      {
        id: string;
        division_id: string;
        org_id: string;
        display_name: string;
        free_agent: boolean;
        status: string;
        locale: string | null;
        user_id: string | null;
        contact_name: string;
        contact_email: string;
        privacy_consent_at: Date | null;
        created_at: Date;
      }[]
    >`
      select r.id, r.division_id, r.org_id, r.display_name, r.free_agent, r.status,
             r.created_at,
             g.privacy_consent_at, g.locale, g.user_id, g.contact_name, g.contact_email
      from registrations r
      join registration_groups g on g.id = r.group_id
      where r.id in ${tx(sourceIds)}
      order by r.id
      for update of r`;

    if (lockedSources.length !== sourceIds.length) {
      throw new HttpError(404, "One or more selected registrations no longer exist");
    }

    const byId = new Map(lockedSources.map((s) => [s.id, s]));
    const orderedSources = sourceIds.map((id) => byId.get(id)!);

    for (const s of orderedSources) {
      assertSourceAssignable(s, divisionId);
    }

    const alreadyPlaced = await tx<{ assigned_from_registration_id: string; display_name: string }[]>`
      select rp.assigned_from_registration_id, tgt.display_name
      from registration_players rp
      join registrations tgt on tgt.id = rp.registration_id
      where rp.assigned_from_registration_id in ${tx(sourceIds)}`;
    if (alreadyPlaced.length > 0) {
      const first = alreadyPlaced[0]!;
      const playerName = byId.get(first.assigned_from_registration_id)?.display_name ?? "This player";
      throw new HttpError(409, `${playerName} is already on ${first.display_name}. Remove them from that team first.`);
    }

    const resolvedPlayers = await Promise.all(orderedSources.map((s) => resolveSoloPlayerRow(tx, s)));
    const capReached = division.roster_cap !== null && resolvedPlayers.length >= division.roster_cap;
    const refusal = compositionRefusal(
      division.category,
      resolvedPlayers.map((p) => p.gender),
      capReached,
    );
    if (refusal) throw new HttpError(422, refusal);

    // The new team takes a place in the division, so it owes the same room check as an organiser's Promote.
    await assertOrganiserPromotionHasRoom(tx, divisionId, {
      planLimit,
      confirmOverCapacity: input.confirm_over_capacity === true,
    });

    // The entry needs a cart, and nobody submitted this one: no contact address (every mailer skips an empty one), and no privacy
    // consent, because none was given. Each player's own consent travels on their roster row below.
    const tokenHash = hashRegistrationToken(`pool-team-${randomUUID()}`);
    const [group] = await tx<{ id: string }[]>`
      insert into registration_groups
        (org_id, competition_id, contact_name, contact_email, access_token_hash, amount_cents, currency)
      values
        (${auth.orgId}, ${division.competition_id}, ${displayName}, '', ${tokenHash}, 0, ${division.org_currency})
      returning id`;

    const [teamReg] = await tx<RegistrationRow[]>`
      insert into registrations
        (group_id, division_id, org_id, display_name, status, amount_cents, free_agent)
      values
        (${group!.id}, ${divisionId}, ${auth.orgId}, ${displayName}, 'confirmed', 0, false)
      returning *`;

    const playerIds: string[] = [];
    for (let i = 0; i < orderedSources.length; i++) {
      const source = orderedSources[i]!;
      const player = resolvedPlayers[i]!;
      let inserted: { id: string } | undefined;
      try {
        [inserted] = await tx<{ id: string }[]>`
          insert into registration_players
            (registration_id, org_id, full_name, email, dob, gender, source,
             consent_status, consent_at, assigned_from_registration_id, user_id, is_captain)
          values
            (${teamReg!.id}, ${auth.orgId}, ${player.full_name}, ${player.email}, ${player.dob}, ${player.gender},
             'organiser_assigned', ${player.consent_status}, ${player.consent_at}, ${source.id}, ${player.user_id}, false)
          returning id`;
      } catch (err) {
        if ((err as { code?: string }).code === "23505") {
          throw new HttpError(409, "One of the selected players has just been placed on another team");
        }
        throw err;
      }
      playerIds.push(inserted!.id);
    }

    const entrantId = await materialise(tx, teamReg!, "team", seatGate, "registration", { organiser: auth.userId });
    if (!entrantId) {
      throw new HttpError(500, "Failed to materialise created team");
    }

    const ctx = await divisionCtx(tx, divisionId);
    const emailIds: string[] = [];
    for (let i = 0; i < orderedSources.length; i++) {
      const source = orderedSources[i]!;
      const player = resolvedPlayers[i]!;
      if (source.contact_email) {
        const locale = await recipientLocale(tx, { pick: source.locale, userId: source.user_id, orgDefault: ctx.default_locale });
        const emailId = await enqueueEmail(tx, {
          kind: "solo_signup_assigned",
          refType: "registration",
          refId: source.id,
          orgId: source.org_id,
          to: source.contact_email,
          ...(await soloSignUpAssignedEmail(
            {
              orgName: ctx.org_name,
              competitionName: ctx.comp_name,
              divisionName: division.name,
              playerName: player.full_name,
              teamName: displayName,
              refStatusUrl: null,
            },
            locale,
          )),
          transactional: false,
          expiresAt: expiryWithin(null),
        });
        emailIds.push(emailId);
      }
      await audit(
        tx,
        division.competition_id,
        auth.orgId,
        "registration.solo_signup_assigned",
        { registration_id: source.id, target_registration_id: teamReg!.id, player_id: playerIds[i]! },
        auth.userId,
      );
    }

    await audit(
      tx,
      division.competition_id,
      auth.orgId,
      "registration.team_created_from_pool",
      {
        registration_id: teamReg!.id,
        entrant_id: entrantId,
        display_name: displayName,
        source_registration_ids: sourceIds,
      },
      auth.userId,
    );

    return {
      competitionId: division.competition_id,
      registration_id: teamReg!.id,
      entrant_id: entrantId,
      display_name: displayName,
      assigned_count: orderedSources.length,
      roster_count: orderedSources.length,
      roster_cap: division.roster_cap,
      player_ids: playerIds,
      emailIds,
    };
  }, seatGate?.tenant);

  fireDivisionRevalidate(divisionId, outcome.competitionId);
  if (outcome.emailIds.length > 0) {
    const emailIds = outcome.emailIds;
    deferred(() => dispatchNow(emailIds));
  }

  log.info(
    {
      orgId: auth.orgId,
      actorId: auth.userId,
      divisionId,
      registrationId: outcome.registration_id,
      entrantId: outcome.entrant_id,
      assignedCount: outcome.assigned_count,
    },
    "registration: team created from solo sign-up pool",
  );

  return {
    registration_id: outcome.registration_id,
    entrant_id: outcome.entrant_id,
    display_name: outcome.display_name,
    assigned_count: outcome.assigned_count,
    roster_count: outcome.roster_count,
    roster_cap: outcome.roster_cap,
    player_ids: outcome.player_ids,
  };
}
