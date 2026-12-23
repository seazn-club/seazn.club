import "server-only";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { deferred } from "@/lib/deferred";
import { LEGAL_VERSION } from "@/lib/legal";
import { entryStanding } from "@/lib/registration-status";
import { log } from "@/server/logger";
import { dispatchNow } from "@/server/email-outbox";
import {
  deriveLinkUserId,
  isMinor,
  recordForClaimedSlot,
  joinExistingEntrant,
  inviteUnclaimedMembers,
  queueRegistrationJoinedMail,
} from "../registrations";
import {
  divisionEligibilityIssues,
  seasonStartYearFrom,
} from "../registration-eligibility";
import { assertPlausibleDob } from "../player-dob";
import { divisionPlaysOnline } from "@/server/external-play/online-play";
import { assertUserHasLichessForOnlinePlay } from "../external-accounts";
import { onlineChessOffered } from "../external-play/online-chess-flag";
import { rosterAtCap, loadEntryDivisionCtx, eligibilityError, loadSubmitSettings } from "./helpers";
import type { JoinTeamEntryCtx, JoinTeamEntryInput, JoinTeamEntryResult } from "./types";

// ---------------------------------------------------------------------------
// joinTeamEntry
// ---------------------------------------------------------------------------

/**
 * Player joining an existing team OR pair entry via its link (design §4
 * "Join flow"). `join_code` is GLOBALLY unique (V364 partial unique index),
 * so a `?join=<CODE>` link carries nothing else — no org/competition
 * scoping needed for the lookup, matching how `ref_code` lookups already
 * work.
 *
 * Two paths, chosen by whether `input.player_id` names an existing row:
 *  - CLAIM (player_id given): the captain already typed this person in at
 *    submit — `source='captain_entered'`, `consent_status='pending'`. This
 *    is the consent moment design §2 ruling 4 promises ("join/claim link is
 *    the consent moment for players someone else entered") — the row is
 *    UPDATED in place (dob/gender/guardian_name/consent_status/user_id),
 *    NEVER duplicated. A row that is not `pending` (already claimed) 409s —
 *    the dedupe a captain-entered row had no guard against before this
 *    existed. A `player_id` that does not resolve to a pending, captain-
 *    entered row on THIS entry reads exactly like an invalid link (404) —
 *    which case it was is never leaked back to the caller.
 *  - INSERT (player_id omitted): a genuinely new person adds themselves,
 *    same as before — cap-checked against the sport's roster cap, and now
 *    refused outright (422) for a `pair`, whose roster is fixed at exactly
 *    two by the structural check at submit: the second seat can only ever
 *    be CLAIMED, never grown. `#23`: if the entry was ALREADY materialised
 *    (an entrant_id is already set) before this joiner arrived,
 *    `materialise()` will never revisit this registration to roster them —
 *    so this path also calls `joinExistingEntrant` to write the
 *    `entrant_members` row itself.
 *
 * A joiner is, by construction, registering themselves — `deriveLinkUserId`
 * is reused verbatim with `registering_self: true` hardcoded, so the SAME
 * adult+no-guardian-fields rule that protects submit's self row protects a
 * join too (a guardian filling the form for a minor must not accidentally
 * link the CHILD's row to the guardian's own account). Eligibility, the
 * date of birth, the minor/guardian gate, AND the privacy-consent gate below all apply
 * identically on both paths — a CLAIMED row was typed in by the CAPTAIN,
 * who never consented on this player's behalf, so the claim moment is
 * exactly as much this player's OWN first consent as a fresh insert's is
 * (design §2 ruling 4 above; consent-asymmetry follow-up, 2026-08-28).
 */
export async function joinTeamEntry(
  ctx: JoinTeamEntryCtx,
  input: JoinTeamEntryInput,
): Promise<JoinTeamEntryResult> {
  const now = new Date();
  const [reg] = await sql<
    {
      id: string;
      division_id: string;
      status: string;
      org_id: string;
      free_agent: boolean;
      entrant_kind: "team" | "individual" | "pair";
    }[]
  >`
    select r.id, r.division_id, r.status, r.org_id, r.free_agent, rs.entrant_kind
    from registrations r
    join registration_settings rs on rs.division_id = r.division_id
    where r.join_code = ${input.join_code}`;
  if (!reg) throw new HttpError(404, "This join link is not valid");
  // Defense in depth (review MAJOR 4): submitRegistrationGroup never mints a
  // join_code for a free agent (design §5 — it is one unassigned person, not
  // a roster to grow), so this should be unreachable through normal submit —
  // but a code path that DID acquire one must still be refused here, before
  // the roster-cap check, rather than let a free agent be "joined" into an
  // ad hoc team that bypasses RS009's assignment flow.
  if (reg.free_agent) throw new HttpError(422, "This entry has no roster to join yet");
  if (["withdrawn", "rejected", "expired"].includes(reg.status)) {
    throw new HttpError(422, "This entry is no longer accepting players");
  }

  if (!input.player_id) {
    // A pair's roster is fixed at exactly two (structural check, submit) —
    // its join_code exists only so the partner can CLAIM their already-
    // typed-in row (widened mint, review "found while using the shipped
    // RS006 flow" 2026-08-27). Growing it past two has no claim to enforce
    // against, so it is refused outright rather than falling through to a
    // cap check that would (mis)report "roster is already full".
    if (reg.entrant_kind === "pair") {
      throw new HttpError(
        422,
        "This pair's roster is fixed — the second player claims their spot, it can't be added as new",
      );
    }
    if (await rosterAtCap(sql, reg.division_id, reg.id)) {
      throw new HttpError(422, "This roster is already full");
    }
  }

  const divCtx = await loadEntryDivisionCtx(reg.division_id);

  // Before the age rules, which would call a year typed as "15" too old: the date itself is what is wrong.
  assertPlausibleDob(input.player.dob, now);
  const issues = divisionEligibilityIssues(
    {
      category: divCtx.category,
      age_min: divCtx.age_min,
      age_max: divCtx.age_max,
      age_cutoff_month: divCtx.age_cutoff_month,
      age_cutoff_day: divCtx.age_cutoff_day,
    },
    { dob: input.player.dob, gender: input.player.gender },
    seasonStartYearFrom(divCtx.starts_on),
  );
  if (issues.length > 0) throw eligibilityError(issues);

  // T20: as at submit — no Lichess link is demanded while the club is not offered online chess, asked as the club (M7).
  if (divisionPlaysOnline(divCtx) && (await onlineChessOffered({ orgId: divCtx.org_id, userId: null }))) {
    await assertUserHasLichessForOnlinePlay(ctx.sessionUserId ?? null);
  }

  // Whoever joins speaks for themselves, so their date of birth is always asked, whatever the division's age rule: it decides the
  // guardian gate below and tells two people behind one address apart. PublicJoinRequest requires it on the wire; this is the same rule
  // for every caller. After the link, roster and eligibility answers above, which keep their own words.
  const dob = input.player.dob;
  if (!dob) throw new HttpError(422, "A date of birth is required to join");

  const minor = isMinor(dob, now);
  if (minor && !(input.guardian_consent && input.guardian_name?.trim())) {
    throw new HttpError(422, "A guardian's name and consent are required for players under 18");
  }

  // GDPR privacy consent (mirrors submitRegistrationGroup:547) — required on
  // BOTH branches below, not just the insert path (consent-asymmetry
  // follow-up, 2026-08-28: this was previously enforced only by the join
  // form's own client-side gate, so a direct API call could join with no
  // consent recorded at all). registration_groups.privacy_consent_at is the
  // CAPTAIN's own choice, stamped at THEIR submit, and is never read here
  // (PublicJoinRequest.privacy_consent's own doc comment) — a claimed row
  // was typed in by the captain, who never consented on this player's
  // behalf, so the claim moment is where THIS player's own consent is
  // captured for the first time, exactly like a freshly-inserted joiner's.
  if (!input.privacy_consent) throw new HttpError(422, "Please agree to the privacy policy to join");

  const consentStatus: "granted" | "guardian" = minor ? "guardian" : "granted";
  const linkUserId = deriveLinkUserId(
    ctx.sessionUserId ?? null,
    {
      registering_self: true,
      guardian_name: input.guardian_name,
      guardian_consent: input.guardian_consent,
      dob,
    },
    now,
  );

  // Everything above is a cheap pre-check (fast-fail before the eligibility
  // work runs at all) — never authoritative on its own. Two windows lived
  // between it and the write below: a concurrent withdraw (withdrawCore,
  // registrations/) landing after this read but before the claim UPDATE,
  // and rosterAtCap's own pre-check above being a plain SELECT-count ahead
  // of an unguarded INSERT. Both close the same way withdrawCore closes its
  // own: lock the row, re-read it LIVE, then write — inside one short
  // transaction holding nothing but this claim/insert (RS007).
  const claimedEmail = input.player.email?.trim() || null;
  // RS008: captured from `locked` (below) for the post-commit claim-invite
  // sweep — set on BOTH the claim (player_id given) and insert branches,
  // since either can land on an entry ALREADY materialised (claimed.person_id
  // non-null on the claim branch; #23's own gap on the insert branch), which
  // is exactly the "already materialised" condition RS008's invite convergence
  // point requires. null when the entry has never been materialised (nothing
  // to sweep yet — materialise() itself will trigger the sweep whenever it
  // eventually runs).
  let materialisedEntrantId: string | null = null;
  let americanoStages: string[] = [];
  // Polish wave P2 (W13): the joiner's own "you're on the team" mail, queued in this transaction; its first attempt follows the response.
  let joinedMailId: string | null = null;
  // Polish wave P3: the locked row's status and fee, captured for `entry_state` (below). Initialised to values that name nothing: the
  // transaction either assigns them or throws before the result is built.
  let lockedStatus = "";
  let lockedFeeCents = 0;
  let lockedApproved = false;

  const playerId = await sql.begin(async (tx) => {
    const [locked] = await tx<
      { status: string; amount_cents: number; free_agent: boolean; entrant_id: string | null; approved: boolean }[]
    >`
      select status, amount_cents, free_agent, entrant_id, approved_at is not null as approved
        from registrations where id = ${reg.id} for update`;
    if (!locked) throw new HttpError(404, "This join link is not valid");
    materialisedEntrantId = locked.entrant_id;
    // Polish wave P3: the entry's standing as the row lock sees it (a join never changes status or fee), reported back so the page never
    // says "confirmed" about an entry still awaiting payment or approval.
    lockedStatus = locked.status;
    lockedFeeCents = locked.amount_cents;
    lockedApproved = locked.approved;
    if (locked.free_agent) throw new HttpError(422, "This entry has no roster to join yet");
    if (["withdrawn", "rejected", "expired"].includes(locked.status)) {
      throw new HttpError(422, "This entry is no longer accepting players");
    }

    // One login speaks for one player of an entry: a teammate filled in on somebody's phone is not that somebody. Read under the lock.
    const [spoken] = await tx`
      select 1 from registration_players
      where registration_id = ${reg.id} and user_id = ${linkUserId} and id is distinct from ${input.player_id ?? null}::uuid limit 1`;
    const rowUserId = spoken ? null : linkUserId;

    if (input.player_id) {
      // Atomic compare-and-swap: the WHERE clause IS the verification
      // (belongs to this entry, still a pending captain-entered row) — a
      // concurrent double-claim of the same slot can make at most one
      // caller win, no separate SELECT-then-UPDATE race window. full_name
      // is deliberately NOT overwritten — only the fields the insert path
      // itself fills. `email` added for #22 — the claimer's own email wins
      // over whatever (if anything) the captain guessed at submit, same as
      // dob/gender/guardian_name here already do.
      //
      // gender uses coalesce (RS007 review fix L2), not a bare overwrite:
      // the join form renders that input only when requires_gender, so if an
      // organiser removes the division's gender rule between the captain's
      // submit and this claim, input.player.gender arrives undefined even
      // though the captain already typed a real value in. A claim may fill a
      // blank or correct a value, never ERASE one. The date of birth is
      // always given (above), so it fills or corrects what the captain typed;
      // `typed` is what the captain had put, read first.
      const [typed] = await tx<{ full_name: string; dob: string | null; gender: string | null }[]>`
        select full_name, to_char(dob, 'YYYY-MM-DD') as dob, gender from registration_players
        where id = ${input.player_id} and registration_id = ${reg.id}`;
      const [claimed] = await tx<{ id: string; person_id: string | null }[]>`
        update registration_players
        set dob = ${dob},
            gender = coalesce(${input.player.gender ?? null}, gender),
            email = ${claimedEmail},
            consent_status = ${consentStatus},
            consent_at = now(),
            guardian_name = ${minor ? (input.guardian_name ?? null) : null},
            user_id = ${rowUserId},
            privacy_consent_at = ${input.privacy_consent ? tx`now()` : null},
            privacy_consent_version = ${input.privacy_consent ? LEGAL_VERSION : null},
            media_consent_at = ${input.media_consent ? tx`now()` : null},
            media_consent_version = ${input.media_consent ? LEGAL_VERSION : null},
            updated_at = now()
        where id = ${input.player_id}
          and registration_id = ${reg.id}
          and source = 'captain_entered'
          and consent_status = 'pending'
        returning id, person_id`;
      if (!claimed) {
        // Distinguish "already claimed" (409, a real conflict) from every
        // other reason the compare-and-swap could miss — wrong code, wrong
        // entry, a self_joined row, or an id that doesn't exist — which all
        // read as the same invalid-link 404 a dead join_code gives, so a
        // caller can never learn WHICH case it was.
        const [existing] = await tx<{ id: string }[]>`
          select id from registration_players
          where id = ${input.player_id} and registration_id = ${reg.id} and source = 'captain_entered'`;
        if (existing) throw new HttpError(409, "This player has already joined");
        throw new HttpError(404, "This join link is not valid");
      }

      // #22 — reconcile against the directory. `claimed.person_id` is only
      // ever non-null when this entry was ALREADY materialised BEFORE the
      // claim (materialise() sets it once, at confirm time, and never
      // revisits a row): that dummy, anonymous person was minted from
      // whatever the captain typed with no consent behind it — exactly the
      // "captain-typed duplicate" #22 exists to close. A row claimed BEFORE
      // its entry is materialised needs no extra write here: `email` (just
      // persisted above) and `user_id` now sit on the row, so
      // materialise()'s own findOrCreatePlayerPerson/resolvePlayerPerson
      // call — whenever it eventually fires — dedupes correctly on its own.
      if (claimed.person_id && locked.entrant_id) {
        const entrantId = locked.entrant_id;
        const from = claimed.person_id;
        const { personId, shared } = await recordForClaimedSlot(
          tx,
          { orgId: reg.org_id, entrantId, rowId: claimed.id, personId: from, typed: typed! },
          { full_name: input.player.full_name, dob, gender: input.player.gender ?? null, email: claimedEmail, userId: rowUserId },
        );
        if (personId !== from && shared) {
          // Two rows had been taken for one person, and this one now proves to be somebody else: the other row keeps the place the record
          // holds, this player gets one, exactly as a new player on the entry does below.
          const { changeAmericanoPlayer } = await import("../americano-roster");
          const { stageIds } = await changeAmericanoPlayer(tx, linkUserId, reg.division_id, entrantId, () => false, async () => {
            await tx`
              insert into entrant_members (entrant_id, person_id) values (${entrantId}, ${personId})
              on conflict (entrant_id, person_id) do nothing`;
            await tx`update registration_players set person_id = ${personId}, updated_at = now() where id = ${claimed.id}`;
          });
          americanoStages = stageIds;
        } else if (personId !== from) {
          // Repoint the ONE entrant_members row this claim owns from the
          // dummy person to the resolved one. Guarded: entrant_members'
          // primary key is (entrant_id, person_id) — if the resolved person is
          // ALREADY a member of this same entrant (this player typed twice:
          // another row with their name and date), the UPDATE below
          // would violate it. A raw try/catch cannot recover from that on
          // its own: Postgres marks the WHOLE transaction aborted the
          // instant one statement errors, so every later statement
          // (including this claim's own outer COMMIT) fails too, even
          // though the JS exception was caught — same reason the join_code
          // collision retry above this function uses `tx.savepoint`, not a
          // bare try/catch on `tx`. Caught here rather than failing the
          // claim: the dummy stays in place, same as any other duplicate
          // #22 leaves for the existing #404 merge flow rather than
          // auto-merging.
          try {
            await tx.savepoint(async (sp) => {
              // T15 fix round 2: the same human under the directory's record. A drawn americano or mexicano seats them in pairs of its own, so
              // their seats and their place in the field follow; when that record already plays in this division the slot keeps its own.
              const { repointAmericanoPlayer } = await import("../americano-roster");
              if (!(await repointAmericanoPlayer(sp, reg.division_id, from, personId))) return;
              await sp`
                update entrant_members set person_id = ${personId}
                where entrant_id = ${entrantId} and person_id = ${from}`;
              await sp`
                update registration_players set person_id = ${personId}, updated_at = now()
                where id = ${claimed.id}`;
            });
          } catch (err) {
            const pg = err as { code?: string };
            if (pg.code !== "23505") throw err;
          }
        }
      }
      joinedMailId = await queueRegistrationJoinedMail(tx, { registrationId: reg.id, playerId: claimed.id, playerName: input.player.full_name, to: claimedEmail, userId: linkUserId });
      return claimed.id;
    }

    // Re-run under the lock just taken (review MAJOR, RS007) — the pre-check
    // above is only a fast fail; two joiners racing the last open spot must
    // never both pass this one.
    if (await rosterAtCap(tx, reg.division_id, reg.id)) {
      throw new HttpError(422, "This roster is already full");
    }
    const [player] = await tx<{ id: string }[]>`
      insert into registration_players
        (registration_id, full_name, dob, gender, email, source, consent_status,
         consent_at, guardian_name, user_id,
         privacy_consent_at, privacy_consent_version,
         media_consent_at, media_consent_version)
      values (
        ${reg.id}, ${input.player.full_name}, ${dob}, ${input.player.gender ?? null},
        ${claimedEmail},
        'self_joined', ${consentStatus}, now(), ${minor ? (input.guardian_name ?? null) : null}, ${rowUserId},
        ${input.privacy_consent ? tx`now()` : null}, ${input.privacy_consent ? LEGAL_VERSION : null},
        ${input.media_consent ? tx`now()` : null}, ${input.media_consent ? LEGAL_VERSION : null}
      )
      returning id`;
    // #23 — a join landing on an entry ALREADY materialised (entrant_id set
    // before this joiner ever showed up) gets no entrant_members row from
    // materialise() itself: its `if (reg.entrant_id) return` guard means it
    // never runs again for this registration. Without this, the row above
    // exists but the person is never actually rostered.
    if (locked.entrant_id) {
      // T15 fix round 2: a second person on an entry a drawn americano or mexicano seats as one player (`changeAmericanoPlayer`).
      const entrantId = locked.entrant_id;
      const { changeAmericanoPlayer } = await import("../americano-roster");
      const { stageIds } = await changeAmericanoPlayer(tx, linkUserId, reg.division_id, entrantId, () => false, () =>
        joinExistingEntrant(tx, reg.org_id, entrantId, {
          id: player!.id,
          full_name: input.player.full_name,
          dob,
          gender: input.player.gender ?? null,
          email: claimedEmail,
          user_id: rowUserId,
        }),
      );
      americanoStages = stageIds;
    }
    joinedMailId = await queueRegistrationJoinedMail(tx, { registrationId: reg.id, playerId: player!.id, playerName: input.player.full_name, to: claimedEmail, userId: linkUserId });
    return player!.id;
  });

  // RS008: fire-and-forget, strictly AFTER the transaction above has
  // committed (never inside it — see inviteUnclaimedMembers's own doc
  // comment). Covers BOTH branches at once: a claim (player_id given) whose
  // `claimed.person_id` was non-null landed here with `locked.entrant_id`
  // set, and an insert (#23) landing on an already-materialised entry sets
  // the same field via `joinExistingEntrant`'s write above — either way,
  // this joiner (and any other already-granted, unclaimed member of the
  // SAME entrant) is swept in one call.
  if (materialisedEntrantId) void inviteUnclaimedMembers(reg.org_id, materialisedEntrantId);
  if (americanoStages.length > 0) {
    const { refoldAmericanoStages } = await import("../americano-roster");
    await refoldAmericanoStages(reg.org_id, americanoStages);
  }
  const sendJoinedId: string | null = joinedMailId;
  if (sendJoinedId !== null) deferred(() => dispatchNow([sendJoinedId]));

  log.info(
    {
      event: "registration.player_joined",
      registration_id: reg.id,
      org_id: reg.org_id,
      via: input.player_id ? "claim" : "insert",
    },
    "player joined team entry via link",
  );

  // Polish wave P3 (W4/W13): where the entry stands, in the SAME words the joiner's mail uses (one definition, lib/registration-status.ts).
  // The review mode is read live; unreadable (no settings row cannot happen past the join's own inner join, but it is a guard, not a
  // comment) it names nothing rather than guess.
  const settings = await loadSubmitSettings(reg.division_id);
  const entryState = entryStanding(lockedStatus, lockedFeeCents, settings?.approval ?? null, lockedApproved);

  return { registration_id: reg.id, player_id: playerId, consent_status: consentStatus, entry_state: entryState };
}
