import "server-only";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { settleEach, valuesInOrder } from "@/lib/settle-in-order";
import { getLimit, requireFeature } from "@/lib/entitlements";
import { generateRefCode } from "@/lib/ref-code";
import { rosterDerivedName } from "@/lib/entrant-roster-name";
import { LEGAL_VERSION } from "@/lib/legal";
import { entryPriceCents } from "@/lib/registration-status";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { entrantNameKey } from "@/lib/entrant-name-key";
import { log } from "@/server/logger";
import { timed, type StageTimer } from "@/server/timing";
import {
  SPOT_HOLDERS,
  REGISTRATION_TOKEN_PREFIX,
  hashRegistrationToken,
  deriveLinkUserId,
  isMinor,
  validateAnswers,
  windowOpen,
  materialise,
  soloPoolIsFull,
  inviteUnclaimedMembers,
  knownCtxOf,
  divisionFormatMaxes,
  divisionLateEntries,
  LATE_ENTRY_CLOSED,
  type RegistrationRow,
  type KnownCart,
} from "../registrations";
import {
  rosterIssues,
  seasonStartYearFrom,
} from "../registration-eligibility";
import { divisionPlaysOnline, supportsOnlinePlay } from "@/server/external-play/online-play";
import { effectiveEntrantCap, lockDivisionForCap, sizeForDoor } from "@/server/external-play/online-entrant-cap";
import { heldPlaces, planCapIn, takesCapLock } from "../entrant-plan-cap";
import { assertUserHasLichessForOnlinePlay } from "../external-accounts";
import { onlineChessOffered } from "../external-play/online-chess-flag";
import { openRegistrationSeatGate, type RegistrationSeatGate } from "../online-seat-gate";
import { assertDivisionTakesKind, entrantShapeOf } from "../entrant-shape";
import { duplicateNameError } from "../entrant-name";
import { assertPlausibleDob } from "../player-dob";
import { loadEntryDivisionCtx, loadSubmitSettings, eligibilityError, type SubmitSettingsRow } from "./helpers";
import type { SubmitGroupEntryInput, SubmitGroupPlayerInput, SubmitGroupContact, SubmitGroupInput, SubmitGroupCtx, SubmitGroupResult, SubmitGroupEntryResult } from "./types";

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function mintRegistrationToken(): string {
  return REGISTRATION_TOKEN_PREFIX + randomBytes(24).toString("base64url");
}

/**
 * One Stripe checkout pays the whole cart's subtotal (design §4 step 5) — a
 * cart mixing a `stripe` division with an `offline` one (or two `stripe`
 * divisions that could somehow disagree) cannot be collected in one session,
 * so it must never be created (review MAJOR 1). A free division (fee_cents=0)
 * imposes no constraint — it is never actually collected either way.
 */
function assertUniformPaymentMethod(settings: Iterable<{ fee_cents: number; payment_method: string }>): void {
  const paidMethods = new Set([...settings].filter((s) => s.fee_cents > 0).map((s) => s.payment_method));
  if (paidMethods.size > 1) {
    throw new HttpError(
      422,
      "This cart mixes payment methods across divisions — submit these registrations separately",
    );
  }
}

/** `team` needs a name; `pair` falls back to "player & partner" (the partner
 *  is cosmetic-only text, NOT a second player row — see the module doc);
 *  `individual`/free-agent uses the sole player's name, or the contact's. */
function entryDisplayName(
  entry: SubmitGroupEntryInput,
  players: SubmitGroupPlayerInput[],
  contact: SubmitGroupContact,
): string {
  // A free agent is `entrant_kind: "team"` at the division level (design §5:
  // "an entry with no team of its own yet") but represents ONE unassigned
  // person, not a named team — same fallback as `individual` below.
  if (entry.entrant_kind === "team" && !entry.free_agent) {
    const name = entry.team_name?.trim();
    if (!name) throw new HttpError(422, "A team name is required");
    return name;
  }
  if (entry.entrant_kind === "pair") {
    const named = entry.team_name?.trim();
    if (named) return named;
    // RS007 finding #17: the ROSTER wins over the cosmetic partner field.
    // This used to compose row 0's real name with `entry.partner_name`, a
    // value typed on a DIFFERENT step and never compared with the roster —
    // so an entry could carry "Alice & Bob" for a roster that actually read
    // Alice and Robert, permanently. The join page shows the display name as
    // its heading and the roster as its "Which one are you?" list, so the
    // partner following their own invite link saw a heading naming someone
    // who was not among the options.
    //
    // `partner_name` stays only as DEFENCE, and is unreachable as things
    // stand — do not read this line as live behaviour. A pair is fixed at
    // exactly two players (the `rawPlayers.length !== 2` check above) and
    // `full_name` is `z.string().min(1)` (api-v1/schemas/), so players[1] is
    // always present and non-empty here. Kept so that loosening either rule
    // degrades to the old name instead of to `contact.name`; its own test
    // pins the 422 that makes it unreachable.
    const partnerFromRoster = players[1]?.full_name?.trim();
    // The shared create-time join (`lib/entrant-roster-name.ts`): a roster
    // edit later recognises — and follows — only a name built by it.
    const composed = rosterDerivedName([players[0]?.full_name, partnerFromRoster || entry.partner_name]);
    return composed || contact.name;
  }
  return players[0]?.full_name?.trim() || contact.name;
}

/** Two typed person names are the same name: trimmed, inner whitespace collapsed, case-insensitive. Blank is never a match. */
function sameName(a: string | null | undefined, b: string | null | undefined): boolean {
  const norm = (v: string | null | undefined) => (v ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return norm(a) !== "" && norm(a) === norm(b);
}

/** The consent one typed-in roster row is written with at submit. The registrant's own row (or a solo sign-up's one row) is consented
 *  here by the registrant, with their guardian named on it only when that row is a minor (`submitRegistrationGroup`'s guardian gate
 *  demanded one; re-review m-1: an adult's own row never carries one). Any other
 *  row waits for that player to claim it (`'pending'`, design §2 ruling 4), unless `guardianFor` names the adult registrant who
 *  ticked `guardian_for_minors` (`guardianForMinorsName`) and the row's dob is under 18 today (`isMinor`, the gate's own threshold):
 *  then the registrant consents for that child, as their guardian, in that name (Addendum 2b). A row with no dob is never taken for a
 *  minor. Consent is stamped `now()` unless pending; a guardian row also carries the privacy consent it was given under (as the join
 *  path stamps one). */
function rowConsentAtSubmit(
  isSelf: boolean,
  player: SubmitGroupPlayerInput,
  contact: SubmitGroupInput["contact"],
  guardianFor: string | null,
  now: Date,
): { status: "granted" | "guardian" | "pending"; guardianName: string | null } {
  // The contact's guardian is written only onto a self row that IS a minor (the join path's `minor ? guardian_name : null`): the hub
  // and the CSV read guardian_name, and a name left in the contact (an adult who once typed a minor dob, an API caller) is no one's.
  if (isSelf) return { status: "granted", guardianName: player.dob && isMinor(player.dob, now) ? (contact.guardian_name ?? null) : null };
  if (guardianFor !== null && player.dob && isMinor(player.dob, now)) return { status: "guardian", guardianName: guardianFor };
  return { status: "pending", guardianName: null };
}

/** Who consents, as guardian, for the typed-in minors of this submit, or null when nobody does (Addendum 2b; fix round 1, review
 *  I-1 and m-4). Only an ADULT registrant who ticked `guardian_for_minors` can: a registrant under 18 by any date the cart holds for
 *  them — a self-linked row's own dob (`selfDobs`), the contact's dob, or a typed-in row carrying the contact's own name (`sameName`:
 *  that row is them) — is nobody's guardian, and a blank contact name (API only; the form requires one) names nobody. Either way the
 *  tick is ignored, every other row stays pending, the same forgiving way as a tick with no minor: never a refusal. */
function guardianForMinorsName(input: SubmitGroupInput, selfDobs: readonly string[], rows: readonly SubmitGroupPlayerInput[], now: Date): string | null {
  if (input.guardian_for_minors !== true) return null;
  const name = input.contact.name.trim();
  if (name === "") return null;
  const registrantDobs = [
    ...selfDobs,
    input.contact.dob,
    ...rows.filter((p) => sameName(p.full_name, input.contact.name)).map((p) => p.dob),
  ];
  return registrantDobs.some((dob) => dob && isMinor(dob, now)) ? null : name;
}

// ---------------------------------------------------------------------------
// submitRegistrationGroup
// ---------------------------------------------------------------------------

interface PreparedEntry {
  input: SubmitGroupEntryInput;
  settings: SubmitSettingsRow;
  players: SubmitGroupPlayerInput[];
  /** The row whose consent this submit gives (the registrant's own, or a solo sign-up's one row - P5 ruling). */
  selfIndex: number | null;
  /** The row that IS the registrant (final review m4): it alone takes the contact's dob/gender/email and the signed-in account.
   *  Equal to `selfIndex` except on a solo sign-up entered for someone else. */
  ownRowIndex: number | null;
  displayName: string;
  answers: Record<string, unknown>;
}

/**
 * Public group submit (design §4 step 5). One transaction:
 *  - per entry: window open, settings enabled, kind matches the division,
 *    `free_agent` only when `allow_free_agents`
 *  - eligibility for every player row (`rosterIssues`, including the self
 *    row — it is just one more row in `players`)
 *  - guardian consent when the CONTACT is a minor registering themselves;
 *    privacy consent required, versioned
 *  - `guardian_for_minors`: the typed-in minors who are not the registrant
 *    are consented by the registrant as their guardian (`rowConsentAtSubmit`),
 *    only when the registrant is an adult (`guardianForMinorsName`)
 *  - capacity: row-lock per division (`FOR UPDATE` on `registration_settings`,
 *    same row and same reason old `submitRegistration` locked it — it always
 *    exists once registration is open, unlike the possibly-empty counted
 *    set) + plan cap via `getLimit`; over-capacity -> `waitlisted`, else
 *    `pending`, then `confirmed` inline when `approval='auto'` and the entry
 *    is free (a NEW shortcut `approval` makes possible — RS002 introduces
 *    `approval` itself, so there is no "old" behaviour to mirror here beyond
 *    the shape of the ladder)
 *  - payable subtotal = sum of non-waitlisted entries' fees only, stored on
 *    the group; per-entry `amount_cents` stays (owner ruling 7)
 *  - the submitter's own player row carries `user_id` via `deriveLinkUserId`,
 *    unchanged semantics
 *
 * Free agents (design §5) never auto-materialise here regardless of approval
 * mode or fee — there is no team yet to attach an entrant to; RS009 owns
 * assignment. Checkout-session minting, the confirmation email and analytics
 * stay OUT of this function (design §4 step 5 frames session-minting as the
 * ENDPOINT's job) — this usecase stays payment- and notification-agnostic,
 * returning a plain `SubmitGroupResult` for the caller to act on. RS003
 * built the checkout minting on top (`mintGroupCheckout`, called by the
 * public register route); RS005 W4 wires the confirmation email the same
 * way, from that same route, via `registrations/mail.ts`'s `notifySubmitted` —
 * it is no longer unimplemented, just still not this function's concern.
 *
 * `timer` (registration redesign B0) is the public register route's stage
 * timer (server/timing.ts): the pre-transaction reads are timed under
 * `pre_tx` and the transaction as `tx`. Every other caller passes none, and
 * nothing is timed.
 */
export async function submitRegistrationGroup(
  ctx: SubmitGroupCtx,
  input: SubmitGroupInput,
  timer?: StageTimer,
): Promise<SubmitGroupResult> {
  if (input.entries.length === 0) throw new HttpError(422, "At least one entry is required");

  const now = new Date();

  // Everything before the transaction - the reads that resolve the cart and the checks that refuse it - is one `pre_tx` stage
  // when the register route passes its timer (registration redesign B0), each read inside it a sub-stage. No timer: no timing.
  const { distinctDivisionIds, first, orgId, competitionId, prepared, planLimit, seatGates, leadCtx, guardianFor } = await timed(timer, "pre_tx", async () => {
    // Resolve every distinct division touched by the cart, sorted — the SAME
    // order is used below for both settings validation and lock acquisition,
    // so two concurrent carts touching an overlapping division set can never
    // deadlock against each other.
    const distinctDivisionIds = [...new Set(input.entries.map((e) => e.division_id))].sort();
    // Every division's context and settings, read at once (registration redesign B1 T4): one batch of round trips, not two per
    // division. The answers are then checked exactly as the serial loops checked them - every context first, then every setting,
    // each in sorted id order - so a refused cart is told what it was always told (`settleEach`). A settings read for a division
    // the context check then refuses is read and dropped: it changes nothing and is never shown.
    const [ctxSettled, settingsSettled] = await Promise.all([
      timed(timer, "division_ctx", () => settleEach(distinctDivisionIds, loadEntryDivisionCtx)),
      timed(timer, "settings", () => settleEach(distinctDivisionIds, loadSubmitSettings)),
    ]);
    const divisionCtxById = valuesInOrder(ctxSettled);

    const first = divisionCtxById.get(distinctDivisionIds[0]!)!;
    for (const dc of divisionCtxById.values()) {
      // A cart is scoped to ONE competition (route: /live/[org]/[comp]/register)
      // — cross-competition/cross-org division ids are rejected the same way
      // old submitRegistration 404'd an org/comp slug mismatch.
      if (
        dc.org_id !== first.org_id ||
        dc.competition_id !== first.competition_id ||
        dc.org_slug !== ctx.orgSlug ||
        dc.comp_slug !== ctx.compSlug ||
        !["public", "unlisted"].includes(dc.comp_visibility)
      ) {
        throw new HttpError(404, "division not found");
      }
    }
    const orgId = first.org_id;
    const competitionId = first.competition_id;
    const seasonYear = seasonStartYearFrom(first.starts_on);

    const settingsById = new Map<string, SubmitSettingsRow>();
    // One division at a time, as the serial loop went: its read's own failure, then its window, before the next division's.
    for (const [id, read] of settingsSettled) {
      if (read.status === "rejected") throw read.reason;
      const s = read.value;
      if (!s || !windowOpen(s, now)) throw new HttpError(422, "Registration is not open for this division");
      settingsById.set(id, s);
    }

    // One Stripe checkout per cart is the design (§4 step 5) — a cart whose
    // PAID divisions disagree on how to collect payment cannot be paid in one
    // session, so it must not be creatable at all (review MAJOR 1). Checked
    // structurally here, before any waitlist outcome is known: a cart that can
    // never be charged coherently 422s regardless of which entries end up
    // waitlisted. Re-checked again under the lock below (paymentMethodsSeen)
    // against LIVE settings — a concurrent edit could change which method a
    // division charges between this read and the lock.
    assertUniformPaymentMethod(settingsById.values());

    // Per-entry structural + eligibility validation — pure, no writes, so a bad
    // cart 422s before any transaction opens.
    const prepared: PreparedEntry[] = [];
    let registeringSelfAnywhere = false;
    for (const entry of input.entries) {
      const settings = settingsById.get(entry.division_id)!;
      const divCtx = divisionCtxById.get(entry.division_id)!;
      if (entry.entrant_kind !== settings.entrant_kind) {
        throw new HttpError(422, `This division only accepts ${settings.entrant_kind} entries`);
      }
      // FU1 ruling 4: and the division itself must take that kind (its Entrant kinds) - the settings row can hold a kind the
      // division has since stopped taking. The public panel does not open such a division; this refuses a stale page.
      assertDivisionTakesKind(entrantShapeOf(divCtx), entry.entrant_kind);
      if (entry.free_agent && (entry.entrant_kind !== "team" || !settings.allow_free_agents)) {
        // "Solo sign-ups" is the organiser-facing name for this since
        // 2026-08-25; `allow_free_agents` stays the column and the API field.
        throw new HttpError(422, "Solo sign-ups are not accepted for this division");
      }

      // Polish wave P5 (H-1): a solo sign-up carries ONE player row - the person an organiser later places on a team (Assign has
      // nothing to place without it). The form sends it; an entry sent without one (an older cart, an API caller) gets it from the
      // contact - the name the panel already shows for it (`entryDisplayName`).
      const rawPlayers = entry.free_agent && (entry.players ?? []).length === 0 ? [{ full_name: input.contact.name }] : (entry.players ?? []);
      if (!entry.free_agent) {
        if (entry.entrant_kind === "individual" && rawPlayers.length !== 1) {
          throw new HttpError(422, "An individual entry needs exactly one player");
        }
        if (entry.entrant_kind === "pair" && rawPlayers.length !== 2) {
          throw new HttpError(422, "A pair entry needs exactly two players");
        }
      } else if (rawPlayers.length > 1) {
        throw new HttpError(422, "A free-agent entry takes at most one player");
      }

      let selfIndex: number | null = null;
      let ownRowIndex: number | null = null;
      if (entry.free_agent) {
        // A solo sign-up is the registrant looking for a team: its one row's consent is given at this submit (a minor needs a guardian) -
        // `assignSoloSignUp` carries that consent onto the team's roster (P5 ruling).
        selfIndex = 0;
        registeringSelfAnywhere = true;
        // Final review m4: but the row is the REGISTRANT only when it is theirs - the API said so (`registering_self`), no row was sent
        // (it is made from the contact, above), or it carries the contact's own name (the form seeds the solo's row from the contact;
        // a different name is somebody else, e.g. a secretary entering a player). Only then does it take the contact's dob, gender and
        // email and the signed-in account: copying them onto "Sam" gave Sam the secretary's dob, email and account.
        const sentNoRow = (entry.players ?? []).length === 0;
        const contactsName = sameName(rawPlayers[0]?.full_name, input.contact.name);
        ownRowIndex = entry.registering_self || sentNoRow || contactsName ? 0 : null;
      } else if (entry.registering_self) {
        const idx =
          entry.self_player_index ??
          (entry.entrant_kind === "individual" && rawPlayers.length === 1 ? 0 : undefined);
        if (idx !== undefined && rawPlayers[idx]) {
          selfIndex = idx;
          ownRowIndex = idx;
          registeringSelfAnywhere = true;
        }
      }

      // The self row's dob/gender/email fall back to the contact's cart-level
      // values (design §4 step 1: "collected once") when the row itself didn't
      // repeat them; any other row is untouched. `email` added for #22 — the
      // captain's OWN email (`contact.email`, always present) is exactly the
      // identity signal that lets a LATER registration for the same captain
      // dedupe instead of minting a fresh person every time they self-link.
      const players = rawPlayers.map((p, i) =>
        i === ownRowIndex
          ? {
              ...p,
              dob: p.dob ?? input.contact.dob ?? null,
              gender: p.gender ?? input.contact.gender ?? null,
              email: p.email ?? input.contact.email ?? null,
            }
          : p,
      );

      // Before the age rules, which would call a year typed as "15" too old: the date itself is what is wrong. The contact's own counts
      // when they said they play (a contact who did not may carry one from a box the form no longer shows).
      for (const dob of [...players.map((p) => p.dob), entry.registering_self ? input.contact.dob : null]) assertPlausibleDob(dob, now);
      const issues = rosterIssues(
        {
          category: divCtx.category,
          age_min: divCtx.age_min,
          age_max: divCtx.age_max,
          age_cutoff_month: divCtx.age_cutoff_month,
          age_cutoff_day: divCtx.age_cutoff_day,
        },
        players.map((p) => ({ full_name: p.full_name, dob: p.dob, gender: p.gender })),
        seasonYear,
        // H-1: a solo sign-up is ONE person - their own eligibility applies; a roster's composition (a mixed team) is the team's.
      ).filter((issue) => !entry.free_agent || issue.playerIndex != null);
      if (issues.length > 0) throw eligibilityError(issues);
      // A solo sign-up for oneself needs a date of birth, like a ticked "I'm one of the players" (which PublicRegisterGroupRequest
      // refuses without one): the guardian gate below and the person record both rest on it. Asked here because WHOSE row it is is
      // decided here. A solo entered for somebody else, and a captain's teammates, stay optional unless the division has an age rule.
      if (entry.free_agent && ownRowIndex !== null && !players[ownRowIndex]?.dob) {
        throw new HttpError(422, "A date of birth is required when you're registering yourself");
      }

      // T20: the Lichess link is demanded only while the club is offered online chess (the PostHog flag
      // `online-chess`): with it off, nobody is asked to link an account for a feature they cannot see.
      // M7 (T16 fix round 1): asked AS THE CLUB (`userId: null`), exactly as the entries step's public read
      // (registrations/settings.ts publicRegistrationInfo) asked when it told this registrant a link is needed — so the notice
      // and this demand cannot disagree. The person is still the one whose link is checked.
      if (divisionPlaysOnline(divCtx) && (await timed(timer, "online", () => onlineChessOffered({ orgId: divCtx.org_id, userId: null })))) {
        // Walk-fix F3: an online entry is personal - the seat gate seats the account that registered - so an entry made for
        // SOMEONE ELSE is refused as that, with its own code, whatever the caller's own link: telling a linked player to link
        // Lichess (the old LICHESS_LINK_REQUIRED here) was a remedy that changed nothing. The client says it in the visitor's
        // language off the code (register-stepper.tsx), never this English.
        if (!entry.registering_self) {
          throw new HttpError(
            422,
            "Online chess entries are personal: tick \"I'm one of the players\", or ask the player to register with their own account",
            "LICHESS_SELF_ENTRY_REQUIRED",
          );
        }
        await timed(timer, "online", () => assertUserHasLichessForOnlinePlay(ctx.sessionUserId ?? null));
      }

      const answers = validateAnswers(settings.form_fields ?? [], entry.answers ?? {});
      const displayName = entryDisplayName(entry, players, input.contact);
      prepared.push({ input: entry, settings, players, selfIndex, ownRowIndex, displayName, answers });
    }

    // Guardian consent — the EFFECTIVE self dob decides minority, not
    // `input.contact.dob` alone (guardian-consent-bypass fix, HIGH,
    // 2026-08-26): `prepared[i].players[selfIndex].dob` already carries the
    // SAME `p.dob ?? contact.dob` fallback applied above (~line 412-416), so
    // a self-linked roster row's own dob — client-editable with no
    // readOnly/disabled once a division requires_dob (roster-table.tsx:
    // 116-118) — can no longer be masked by an adult `contact.dob` from step
    // 1. A captain-entered OTHER player's own consent is still deferred to
    // their claim/join moment (design §4 step 4) — this only widens the
    // check to the CONTACT'S OWN row on every self-linked entry, which never
    // gets a later claim moment.
    const selfDobs = prepared
      .map((p) => (p.selfIndex !== null ? p.players[p.selfIndex]?.dob : null))
      .filter((dob): dob is string => Boolean(dob));
    if (registeringSelfAnywhere && selfDobs.some((dob) => isMinor(dob, now))) {
      if (!input.contact.guardian_consent || !input.contact.guardian_name?.trim()) {
        throw new HttpError(422, "A guardian's name and consent are required for players under 18");
      }
    }

    // GDPR privacy consent (RS002 entry condition 2 — reinstated; nothing in
    // the tree fails without this check today).
    if (!input.privacy_consent) throw new HttpError(422, "Please agree to the privacy policy to register");

    // Addendum 2b: the adult registrant's name when they consent for the typed-in minors, else null (a minor registrant is nobody's guardian).
    const guardianFor = guardianForMinorsName(input, selfDobs, prepared.flatMap((p) => p.players), now);

    // Card-payment entitlement gate, mirrors old submitRegistration exactly - asked ONCE per submit (registration redesign B1 T4):
    // both questions are about the org and the competition, never the division, so the per-division loop asked the same thing
    // again for every paid card division. Same order as before: Connect first (503), then the plan (402).
    if ([...settingsById.values()].some((s) => s.fee_cents > 0 && s.payment_method === "stripe")) {
      if (!first.charges_enabled) {
        throw new HttpError(
          503,
          "Card payments are temporarily unavailable for this event — try again shortly or contact the organiser",
        );
      }
      await timed(timer, "entitlements", () => requireFeature(orgId, "registration.paid", competitionId));
    }

    // Plan cap resolved OUTSIDE the transaction on purpose (lib/entitlements.ts
    // `assertWithinLimit` doc, entrants.ts:231 precedent): `getLimit` queries
    // the pooled `sql` proxy, and issuing that from inside an open transaction
    // that already pins a connection is the self-deadlock class that hung
    // production twice (lib/db.ts's nesting-guard comment). Only the LOOKUP
    // moves out — the count and every insert stay inside one transaction.
    const planLimit = await timed(timer, "entitlements", () => getLimit(orgId, "entrants.per_division.max", competitionId));

    // The online-play SEAT GATE (online-seat-gate.ts) for every online division in the cart, opened out here for the same reason as the plan cap:
    // its flag question is a remote call and its probes run on the pooled `sql`. It asks about the people the inline confirm below SEATS - the
    // submitter was asked above, by their own session link, and a teammate the captain typed in has no account to be asked about.
    // The online divisions' gates open together (registration redesign B1 T4); a gate that fails to open refuses the cart as the
    // serial loop did, earliest division id first.
    const onlineIds = distinctDivisionIds.filter((id) => divisionPlaysOnline(divisionCtxById.get(id)!));
    const seatGates: Map<string, RegistrationSeatGate> =
      onlineIds.length === 0
        ? new Map()
        : valuesInOrder(
            await timed(timer, "seat_gate", () =>
              settleEach(onlineIds, (id) => openRegistrationSeatGate({ divisionId: id, auth: { orgId, userId: null } })),
            ),
          );
    const leadCtx = divisionCtxById.get(input.entries[0]!.division_id)!;
    return { distinctDivisionIds, first, orgId, competitionId, prepared, planLimit, seatGates, leadCtx, guardianFor };
  });

  const secret = mintRegistrationToken();
  const linkUserId = ctx.sessionUserId ?? null;

  const txResult = await timed(timer, "tx", () => sql.begin(async (tx) => {
    // Deterministic lock order (sorted division ids, acquired sequentially)
    // — the ONLY safe way two transactions that both need several of the
    // same locks can never deadlock against each other.
    //
    // RE-SELECTS the locked row's live columns rather than a throwaway
    // `select 1` (review MAJOR 3): `capacity`/`fee_cents`/`payment_method`/
    // `approval` and the window were all read ABOVE, before this lock — a
    // concurrent settings edit (capacity lowered, price changed,
    // registration closed) between that read and this lock would otherwise
    // be silently ignored, the exact class of bug the lock exists to
    // prevent, one level up. The hardCap/fee/window/approval decisions below
    // all read from `liveSettingsById`, never from the pre-lock `settingsById`
    // snapshot (which stays in scope only for the pre-tx structural checks
    // above, which do not need transactional freshness).
    //
    // The online chess cap (owner ruling 2026-11-21; review C1 / I2 / M2): the `division:` advisory lock of every cart division, sorted,
    // BEFORE the settings rows below (the global order is advisory -> row; materialise's late entry already took `division:` after the
    // settings lock, which this order makes a no-wait re-take), so the count under it cannot move; and whether a division plays online
    // is read HERE, under that lock, never from the pre-transaction snapshot - an organiser switching a division online between the
    // two would otherwise be admitted past the cap on a stale answer.
    // A division takes the lock when something is counted under it (`takesCapLock`): a sport that CAN play online (`sport_key` is fixed
    // at creation, so that needs no lock to read), or a plan cap that applies to a division that has not started. A sign-up for any
    // other division never queues behind a fixture writer for a count it does not make. A started division is read here (`status`)
    // and exempt from the plan's cap below, so its late sign-ups are judged by the division's capacity and the format alone.
    const divisionRows = new Map(
      (await tx<{ id: string; sport_key: string; status: string }[]>`select id, sport_key, status from divisions where id in ${tx(distinctDivisionIds)}`).map((r) => [r.id, r]),
    );
    const planCapOf = (divisionId: string): number | null => planCapIn(divisionRows.get(divisionId)?.status ?? "", planLimit);
    const locked = distinctDivisionIds.filter((id) => takesCapLock(divisionRows.get(id) ?? { sport_key: "", status: "" }, planLimit));
    for (const id of locked) await lockDivisionForCap(tx, id);
    const onlineCapable = locked.filter((id) => supportsOnlinePlay(divisionRows.get(id)?.sport_key ?? ""));
    const onlineDivisionIds = new Set<string>();
    if (onlineCapable.length > 0) {
      for (const row of await tx<{ id: string; sport_key: string; config: unknown }[]>`
        select id, sport_key, config from divisions where id in ${tx(onlineCapable)}`) {
        if (divisionPlaysOnline(row)) onlineDivisionIds.add(row.id);
      }
    }
    // A started division with no stage left to take anyone: refused before anything is written (the panel closes it too).
    const lateEntries = await divisionLateEntries(tx, [...divisionRows.values()]);
    const liveSettingsById = new Map<string, SubmitSettingsRow>();
    for (const id of distinctDivisionIds) {
      const [live] = await tx<SubmitSettingsRow[]>`
        select division_id, enabled, entrant_kind, opens_at, closes_at, capacity,
               fee_cents, refund_lock_at, form_fields, payment_method,
               payment_instructions, updated_at, approval, allow_free_agents,
               free_agent_fee_cents
        from registration_settings where division_id = ${id} for update`;
      if (!live || !windowOpen(live, now)) {
        throw new HttpError(422, "Registration is not open for this division");
      }
      if (lateEntries.get(id) === "closed") {
        throw new HttpError(422, "This event has already started and is not taking new entries", LATE_ENTRY_CLOSED);
      }
      liveSettingsById.set(id, live);
    }

    // BUG 6: a TEAM name already held in its division - by an entrant still in the field, by a sign-up still live and not yet
    // seated (it becomes an entrant later, with no check there), or by an earlier entry of this cart - is refused, so no
    // fixture is drawn "Gold Stars vs Gold Stars". Under the settings `for update` above, so two carts cannot both find the
    // name free. Solo sign-ups, pairs and individuals are people, and two people may share a name.
    const teamEntries = prepared.filter((p) => p.input.entrant_kind === "team" && !p.input.free_agent);
    for (const divisionId of new Set(teamEntries.map((p) => p.input.division_id))) {
      const held = await tx<{ display_name: string }[]>`
        select display_name from entrants
        where division_id = ${divisionId} and session_pair = false and status not in ${tx([...DEPARTED_STATUS_KEYS])}
        union all
        select display_name from registrations
        where division_id = ${divisionId} and free_agent = false and entrant_id is null
          and status in ${tx([...SPOT_HOLDERS, "waitlisted"])}`;
      const taken = new Set(held.map((r) => entrantNameKey(r.display_name)));
      for (const p of teamEntries) {
        if (p.input.division_id !== divisionId) continue;
        const key = entrantNameKey(p.displayName);
        if (taken.has(key)) throw duplicateNameError(p.displayName, 422);
        taken.add(key);
      }
    }

    // The group row first (registrations FK to it) — amount_cents/payment
    // fields are placeholders here, corrected once every entry's waitlist
    // outcome is known below (still inside this one transaction).
    let refCode: string | null = null;
    let groupId: string | undefined;
    for (let attempt = 0; attempt < 5 && !groupId; attempt++) {
      const candidate = generateRefCode();
      try {
        groupId = await tx.savepoint(async (sp) => {
          const [g] = await sp<{ id: string }[]>`
            insert into registration_groups
              (competition_id, contact_name, contact_email, user_id, locale,
               ref_code, access_token_hash, amount_cents, currency,
               privacy_consent_at, privacy_consent_version,
               media_consent_at, media_consent_version)
            values (
              ${competitionId}, ${input.contact.name}, ${input.contact.email},
              ${linkUserId}, ${input.locale ?? null}, ${candidate},
              ${hashRegistrationToken(secret)}, 0, ${first.org_currency},
              now(), ${LEGAL_VERSION},
              ${input.media_consent ? sp`now()` : null}, ${input.media_consent ? LEGAL_VERSION : null}
            )
            returning id`;
          refCode = candidate;
          return g!.id;
        });
      } catch (err) {
        const pg = err as { code?: string; constraint_name?: string };
        if (pg.code !== "23505" || !String(pg.constraint_name ?? "").includes("ref_code")) throw err;
      }
    }
    if (!groupId) throw new HttpError(503, "could not allocate a reference — please retry");

    let subtotal = 0;
    const paymentMethodsSeen = new Set<SubmitSettingsRow["payment_method"]>();
    const entryResults: SubmitGroupEntryResult[] = [];
    // RS008 gap (code-review fix, 2026-08-30): this cart-level auto-confirm
    // is the one materialise() convergence point that never fired the
    // post-commit claim-invite sweep — every OTHER confirm path
    // (confirmRegistration/confirmPaidRegistration/markRegistrationPaidOffline/
    // confirmRegistrationWaived, joinTeamEntry's own two branches) already
    // does. Collected here (inside the tx, alongside entryResults) rather
    // than swept per-entry immediately after materialise(), so the sweep
    // itself only ever runs once the whole transaction has actually
    // committed — see the `void inviteUnclaimedMembers(...)` call below.
    const autoConfirmedEntrantIds: string[] = [];

    // Polish wave J: each entry is stamped `created_at = clock_timestamp()` at its own insert (below), not the column's `now()`
    // default, which is the TRANSACTION's start and so the same for every entry of this cart. The status page and the cart mail
    // read entries `order by r.created_at, r.id`; with one shared moment the tie fell to the random row id and a cart read back in
    // an order the person never chose. Inserted in `prepared` order (the cart's own), the moments now carry that order.
    // The same insert order IS each entry's `cart_position`, the "-<n>" of its quoted reference: the database numbers every
    // insert into a cart 1, 2, 3… (V519 trigger, the only writer) — never reorder this loop or insert an entry elsewhere.
    // W5 B4 (stress F8; owner 2026-11-21): each division's FORMAT max entrants (its first stage's), read under the settings
    // locks above with the live settings - the third term of the cap, the same on every plan (./registrations/places-left.ts).
    const formatMaxes = await divisionFormatMaxes(tx, distinctDivisionIds);
    for (const p of prepared) {
      // LIVE settings (fetched under the lock above), never the pre-lock
      // `p.settings` snapshot — review MAJOR 3.
      const live = liveSettingsById.get(p.input.division_id)!;
      // The division's own capacity and the format's max entrants count REGISTRATIONS (the team slots); the plan's per-division limit
      // counts the places the division HOLDS (below), and is none once the division has started (`planCapOf`). `hardCap` is the three
      // together, the bound the solo pool is derived from.
      const planCap = planCapOf(p.input.division_id);
      const slotCap = Math.min(live.capacity ?? Number.POSITIVE_INFINITY, formatMaxes.get(p.input.division_id) ?? Number.POSITIVE_INFINITY);
      const hardCap = Math.min(slotCap, planCap ?? Number.POSITIVE_INFINITY);
      // A free-agent entry never competes for a TEAM slot at all — it draws
      // against its own derived pool bound instead, and is REFUSED outright
      // rather than queued: "you cannot sign up solo when there is no
      // possible place for you" (ruling 1). Never waitlisted, ever. The
      // `taken` count (review fix: moved inside this branch, `/code-review
      // high` finding 5) is only ever read on the non-free-agent side below,
      // so a free-agent submission no longer pays for a wasted round trip
      // inside this open, row-locked transaction.
      let waitlisted: boolean;
      if (p.input.free_agent) {
        if (await soloPoolIsFull(tx, p.input.division_id, hardCap)) {
          throw new HttpError(422, "This division's solo sign-up pool is full");
        }
        waitlisted = false;
      } else {
        // Counting happens INSIDE the lock, after every earlier entry in
        // THIS SAME cart is already inserted (same transaction sees its own
        // uncommitted writes) — two entries in one cart for the same
        // division correctly contend for the same slots.
        //
        // RS012 ruling 1: `capacity` counts TEAM entries — `free_agent =
        // false` excludes every solo sign-up from this count, regardless of
        // its status, so one never eats a team slot at submit time and
        // never keeps eating one after RS009 assigns it onto a team (that
        // assignment deliberately leaves this row confirmed/free_agent=true
        // forever).
        const [{ n: taken }] = await tx<{ n: number }[]>`
          select count(*)::int as n from registrations
          where division_id = ${p.input.division_id} and status in ${tx([...SPOT_HOLDERS])}
            and free_agent = false`;
        waitlisted = taken >= slotCap;
        // The plan's limit, and for a division that plays online min(plan limit, 256) (owner ruling 2026-11-21, 256 since 2026-11-23;
        // online-entrant-cap.ts), judge the places HELD - live entrants plus sign-ups let in, `heldPlaces` - under the `division:` lock
        // taken above, with this cart's own earlier entries already in. Past it the entry waits. Every door counts the same places, so
        // direct adds and sign-ups share one allowance (re-review N2) on every plan and sport, not only online.
        // The size the organiser bought is a third line for an online division (spec §5.2, §7.6): min(plan limit, size, 256), the size
        // read here under the same lock. A full size waits on the ORDINARY waitlist - the registrant is never told about a size, a plan
        // or a credit.
        const online = onlineDivisionIds.has(p.input.division_id);
        if (!waitlisted && (planCap !== null || online)) {
          const cap = effectiveEntrantCap(online, planCap, online ? await sizeForDoor(tx, p.input.division_id) : null);
          waitlisted = cap !== null && (await heldPlaces(tx, p.input.division_id)) >= cap;
        }
      }
      // On a TEAM division `fee_cents` is the price of a team. Someone
      // entering that division alone is buying one place, not a team, so they
      // pay `free_agent_fee_cents` when the organiser has set one (RS009).
      //
      // `?? live.fee_cents`, never `||`: NULL means "no separate price, use
      // the team price" and is the default on every division, while 0 is a
      // real price meaning free. `||` would collapse the two and charge the
      // full team fee to a registrant the public page told was free.
      // The ONE definition (lib/registration-status.ts), shared with every organiser money gate (polish wave P5, H-2).
      const entryFeeCents = entryPriceCents(live, p.input.free_agent === true);
      const feeCents = waitlisted ? 0 : entryFeeCents;
      if (!waitlisted && feeCents > 0) paymentMethodsSeen.add(live.payment_method);
      const status: RegistrationRow["status"] = waitlisted ? "waitlisted" : "pending";

      let regRow: RegistrationRow;
      if ((p.input.entrant_kind === "team" || p.input.entrant_kind === "pair") && !p.input.free_agent) {
        // join_code is minted for every NON-free-agent team OR pair entry
        // regardless of waitlist outcome — a waitlisted team can still grow
        // its roster (or a pair's partner still claim their spot) while it
        // waits (only money/status are gated by waitlisting, not the link).
        // Widened to `pair` (RS007 "found while using the shipped RS006
        // flow", 2026-08-27): a pair's roster is fixed at exactly two
        // (structural check above, and rosterIssues at submit), so its
        // join_code only ever lets the partner CLAIM their already-typed-in
        // row — `joinTeamEntry` 422s a pair's insert-a-new-person path (see
        // its own `entrant_kind === "pair"` guard). `free_agent` cannot be
        // true for a `pair` (the structural check above only allows it for
        // `team`), so the `!p.input.free_agent` guard is a no-op for pairs
        // today — kept for symmetry with the team branch rather than special-
        // cased away. A free agent is `entrant_kind: "team"` at the division
        // level but represents ONE unassigned person (design §5) — minting a
        // join_code for it would let other players "join" and grow it into
        // an ad hoc roster, bypassing RS009's assignment flow entirely
        // (review MAJOR 4). `joinTeamEntry` also refuses a free-agent row
        // directly, as defense in depth.
        let row: RegistrationRow | undefined;
        for (let attempt = 0; attempt < 5 && !row; attempt++) {
          const candidate = generateRefCode();
          try {
            row = await tx.savepoint(async (sp) => {
              const [r] = await sp<RegistrationRow[]>`
                insert into registrations
                  (group_id, division_id, display_name, status, answers,
                   amount_cents, join_code, free_agent, created_at)
                values (
                  ${groupId}, ${p.input.division_id}, ${p.displayName}, ${status},
                  ${sp.json(p.answers as never)}, ${feeCents}, ${candidate},
                  ${p.input.free_agent ?? false}, clock_timestamp()
                )
                returning *`;
              return r;
            });
          } catch (err) {
            const pg = err as { code?: string; constraint_name?: string };
            if (pg.code !== "23505" || !String(pg.constraint_name ?? "").includes("join_code")) throw err;
          }
        }
        if (!row) throw new HttpError(503, "could not allocate a join code — please retry");
        regRow = row;
      } else {
        const [r] = await tx<RegistrationRow[]>`
          insert into registrations
            (group_id, division_id, display_name, status, answers, amount_cents, free_agent, created_at)
          values (
            ${groupId}, ${p.input.division_id}, ${p.displayName}, ${status},
            ${tx.json(p.answers as never)}, ${feeCents}, ${p.input.free_agent ?? false}, clock_timestamp()
          )
          returning *`;
        regRow = r!;
      }

      let selfPlayerId: string | null = null;
      for (let i = 0; i < p.players.length; i++) {
        const player = p.players[i]!;
        const isSelf = i === p.selfIndex;
        // The signed-in account links to the row that IS the registrant only (final review m4), never to a solo entered for someone else.
        const isOwnRow = i === p.ownRowIndex;
        // The RESOLVED self row's own dob (review MINOR 6) — not
        // `input.contact.dob` directly. They usually agree (the self row
        // falls back to the contact's cart-level dob when it carries none of
        // its own, above), but a self row that DOES carry an explicit dob
        // while `contact.dob` is null must still link: reading
        // `input.contact.dob` here silently failed to link an eligible adult
        // in that case, the #402/#404 dedupe producer going dormant.
        const playerUserId = isOwnRow
          ? deriveLinkUserId(
              ctx.sessionUserId ?? null,
              {
                registering_self: true,
                guardian_name: input.contact.guardian_name,
                guardian_consent: input.contact.guardian_consent,
                dob: player.dob,
              },
              now,
            )
          : null;
        const consent = rowConsentAtSubmit(isSelf, player, input.contact, guardianFor, now);
        const byGuardian = consent.status === "guardian";
        const [written] = await tx<{ id: string }[]>`
          insert into registration_players
            (registration_id, full_name, dob, gender, email, source, consent_status,
             consent_at, guardian_name, user_id, squad_number, is_captain,
             privacy_consent_at, privacy_consent_version)
          values (
            ${regRow.id}, ${player.full_name}, ${player.dob ?? null}, ${player.gender ?? null},
            ${player.email ?? null},
            'captain_entered', ${consent.status},
            ${consent.status === "pending" ? null : tx`now()`}, ${consent.guardianName},
            ${playerUserId}, ${player.squad_number ?? null}, ${player.is_captain ?? false},
            ${byGuardian ? tx`now()` : null}, ${byGuardian ? LEGAL_VERSION : null}
          )
          returning id`;
        if (isSelf) selfPlayerId = written!.id;
      }

      // Free entries under auto-approval confirm INLINE — a shortcut RS002's
      // new `approval` column makes possible (old code never auto-confirmed
      // at submit; `approval` did not exist before this redesign). Never for
      // a waitlisted entry.
      //
      // RS009 REMOVED the free-agent exclusion that used to sit here. Its
      // reason — "there is no team yet to materialise into (design §5)" — was
      // correct while `materialise` would have minted a phantom one-person
      // entrant for a solo sign-up. It no longer does: it seats no entrant
      // for a free agent and confirms them anyway. The exclusion outlived its
      // justification and became harmful, because a solo sign-up on a FREE
      // division then sat at `pending` forever, and RS009's own
      // confirmed-or-paid guard hid the Assign control from it — making the
      // whole assignment feature unreachable on exactly the divisions most
      // likely to want it. Two individually-correct changes; the defect lived
      // in the gap. Found by e2e, not by any unit test.
      let finalStatus = regRow.status;
      if (!waitlisted && live.approval === "auto" && feeCents === 0) {
        const entrantId = await materialise(tx, regRow, p.input.entrant_kind);
        const seatGate = seatGates.get(p.input.division_id);
        // An online division: everyone the confirm just SEATED must be able to play, not only the submitter. A refusal rolls the whole
        // submit back - the cart, the entry, the roster - exactly as `approveRegistration` refuses the same entry; nothing is half-written.
        if (entrantId && seatGate) {
          const mates = await tx<{ person_id: string }[]>`
            select em.person_id from entrant_members em
             where em.entrant_id = ${entrantId}
               and not exists (
                 select 1 from registration_players rp where rp.id = ${selfPlayerId} and rp.person_id = em.person_id
               )`;
          // The gate is never `load`ed here (see openRegistrationSeatGate): a teammate has no account to read, so it answers 'no link'.
          if (mates.length > 0) await seatGate.assertRoster(tx, p.input.division_id, mates.map((m) => m.person_id));
        }
        finalStatus = "confirmed";
        // The filter is LIVE, not forward-compatible spare capacity. RS008.1
        // added it ahead of RS009 with a note that it was a no-op "because
        // this branch already excludes free agents above" — true then, and
        // no longer: RS009 removed that exclusion (see the block comment on
        // the condition above), so a solo sign-up now reaches here and
        // `materialise` hands back null for it.
        //
        // Skipping is correct, not defensive: a solo sign-up seats no
        // entrant, so there is no roster to invite anyone onto. A `!` here
        // would compile and feed null into inviteUnclaimedMembers, whose
        // parameter is `string` — the same shape RS009 had to fix in
        // confirmPaidRegistration, where an `as unknown as` cast was
        // suppressing exactly that.
        if (entrantId) autoConfirmedEntrantIds.push(entrantId);
      }

      subtotal += waitlisted ? 0 : feeCents;
      entryResults.push({
        registration_id: regRow.id,
        division_id: p.input.division_id,
        status: finalStatus,
        amount_cents: feeCents,
        join_code: regRow.join_code,
        free_agent: p.input.free_agent ?? false,
      });
    }

    // Backstop re-check against LIVE data (review MAJOR 1 + MAJOR 3
    // together): the pre-tx `assertUniformPaymentMethod` call already
    // rejected a structurally-mixed cart, but a concurrent settings edit
    // between that read and the lock above could in principle create a
    // mismatch the pre-check never saw. `paymentMethodsSeen` was built from
    // `liveSettingsById` and already excludes waitlisted/free entries, so
    // >1 distinct method here is the same guarantee, made off fresh data —
    // and this throw rolls back cleanly like any other in-tx failure.
    if (paymentMethodsSeen.size > 1) {
      throw new HttpError(
        422,
        "This cart mixes payment methods across divisions — submit these registrations separately",
      );
    }
    const groupPaymentMethod = [...paymentMethodsSeen][0] ?? null;
    const anyPendingStripe =
      groupPaymentMethod === "stripe" && entryResults.some((e) => e.status === "pending" && e.amount_cents > 0);

    await tx`
      update registration_groups
      set amount_cents = ${subtotal}, payment_method = ${groupPaymentMethod},
          expires_at = ${anyPendingStripe ? tx`now() + interval '48 hours'` : null},
          updated_at = now()
      where id = ${groupId}`;

    // The cart as just written, for the register route's mint (B1 T5): the method above, the payable entries in cart order.
    const knownCart: KnownCart = {
      paymentMethod: groupPaymentMethod,
      payableIds: entryResults.filter((e) => e.status === "pending" && e.amount_cents > 0).map((e) => e.registration_id),
      ctx: knownCtxOf(leadCtx),
    };
    return { groupId: groupId!, refCode, subtotal, entryResults, autoConfirmedEntrantIds, knownCart };
  }));

  // RS008 gap (code-review fix, 2026-08-30): fire-and-forget, strictly AFTER
  // the transaction above has committed — see confirmRegistration's
  // identical wiring (registrations/) for why. One call per auto-confirmed
  // entry: a cart can hold more than one free/auto-approval division at
  // once, each materialising its own entrant.
  for (const entrantId of txResult.autoConfirmedEntrantIds) {
    void inviteUnclaimedMembers(orgId, entrantId);
  }

  // Logged AFTER `sql.begin` resolves (review MINOR 7) — inside the callback
  // this fired before commit was guaranteed; a rollback after the log line
  // (the ref/join-code retry loops both throw past it on exhaustion) would
  // have logged a submission that was never actually persisted.
  log.info(
    {
      event: "registration.group_submitted",
      group_id: txResult.groupId,
      org_id: orgId,
      competition_id: competitionId,
      entries: txResult.entryResults.length,
      waitlisted: txResult.entryResults.filter((e) => e.status === "waitlisted").length,
      confirmed: txResult.entryResults.filter((e) => e.status === "confirmed").length,
      amount_cents: txResult.subtotal,
    },
    "registration group submitted",
  );

  return {
    group_id: txResult.groupId,
    ref_code: txResult.refCode,
    access_token: secret,
    currency: first.org_currency,
    amount_cents: txResult.subtotal,
    entries: txResult.entryResults,
    known_cart: txResult.knownCart,
  };
}
