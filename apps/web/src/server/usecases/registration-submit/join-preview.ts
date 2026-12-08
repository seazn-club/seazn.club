import "server-only";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import {
  playerPersonConsentsByEmail,
  anyOptedOutByRegistration,
} from "../registrations";
import { anyOptedOut, resolvePersonDisplayName } from "@/lib/name-display";
import {
  requiresDob,
  requiresGender,
} from "../registration-eligibility";
import { loadEntryDivisionCtx, rosterAtCap } from "./helpers";
import type { JoinPreviewResult } from "./types";

// ---------------------------------------------------------------------------
// previewJoinEntry
// ---------------------------------------------------------------------------

async function seatedInStartedAmericano(reg: { division_id: string; entrant_id: string | null }): Promise<boolean> {
  const entrantId = reg.entrant_id;
  if (entrantId === null) return false;
  const { americanoRosterLocked } = await import("../americano-roster");
  return sql.begin((tx) => americanoRosterLocked(tx, reg.division_id, entrantId)) as Promise<boolean>;
}

/**
 * Join-link preview — the join page's first read, before it asks anyone to
 * type anything (design §4 "Join flow"). Resolves the SAME way
 * `joinTeamEntry` does (global `join_code` lookup, no org/competition
 * scoping needed) and applies the SAME dead-entry gates (free agent,
 * withdrawn/rejected/expired) so a link `joinTeamEntry` would refuse never
 * previews as live either — and, like that lookup, an unknown OR dead code
 * returns the identical 404-shape: never leak whether a code once existed.
 */
export async function previewJoinEntry(joinCode: string): Promise<JoinPreviewResult> {
  const [reg] = await sql<
    {
      id: string;
      division_id: string;
      display_name: string;
      status: string;
      free_agent: boolean;
      entrant_id: string | null;
      entrant_kind: "team" | "individual" | "pair";
    }[]
  >`
    select r.id, r.division_id, r.display_name, r.status, r.free_agent, r.entrant_id, rs.entrant_kind
    from registrations r
    join registration_settings rs on rs.division_id = r.division_id
    where r.join_code = ${joinCode}`;
  if (!reg || reg.free_agent || ["withdrawn", "rejected", "expired"].includes(reg.status)) {
    throw new HttpError(404, "This join link is not valid");
  }

  const divCtx = await loadEntryDivisionCtx(reg.division_id);
  // RS008 review fix #1: this join-page HEADING's own consent rule — see
  // `entryDisplayName`'s doc comment (register/status/view-model.ts) for why
  // a team's own name is exempt but this can be a person's (individual) or
  // a pair's compound name.
  const [divPolicy] = await sql<{ youth: boolean; player_name_display: string | null }[]>`
    select youth, player_name_display from divisions where id = ${reg.division_id}`;

  const slots = await sql<{ id: string; full_name: string; email: string | null }[]>`
    select id, full_name, email from registration_players
    where registration_id = ${reg.id} and source = 'captain_entered' and consent_status = 'pending'
    order by squad_number nulls last, created_at`;

  // #24 — a `pending` slot's own consent is genuinely undecided, so ordinarily
  // it previews raw. But #22's email dedupe means a captain-typed row CAN
  // already match an EXISTING person elsewhere in the org's directory who has
  // separately opted out — that person's own choice, already on record, must
  // not be overridden just because THIS particular row hasn't been claimed
  // yet. Read-only lookup: unlike materialise time (which needs the
  // EXACT-ONE identity guarantee findOrCreatePlayerPerson relies on), this is
  // a masking decision — RS008 review fix #8 — so an AMBIGUOUS match (2+
  // persons sharing one email; duplicates exist per the merge feature) must
  // not fail OPEN into "preview raw." playerPersonConsentsByEmail returns
  // every match's consent; anyOptedOut masks if ANY of them opted out, same
  // "stricter wins" rule applied everywhere else in this session. Zero
  // matches (or no email at all) means no CONSENT-based opt-out was found —
  // that alone no longer decides the outcome: `resolvePersonDisplayName`
  // below also applies the DIVISION's youth/safeguarding policy (code review
  // fix, 2026-08-30), the same second axis the join page's own HEADING
  // already applies via `divPolicy.youth` a few lines further down. A youth
  // division masks every slot regardless of consent; the consent check here
  // only ever ADDS masking on top, never removes youth's.
  const unclaimedSlots = await Promise.all(
    slots.map(async (s) => {
      const trimmedEmail = s.email?.trim() || null;
      const consents = trimmedEmail
        ? await playerPersonConsentsByEmail(sql, divCtx.org_id, trimmedEmail)
        : [];
      const optedOut = anyOptedOut(consents);
      return {
        player_id: s.id,
        full_name: resolvePersonDisplayName(
          s.full_name,
          optedOut ? { public_name: false } : null,
          divPolicy?.player_name_display ?? null,
          divPolicy?.youth ?? false,
        ),
      };
    }),
  );

  // Never for a `pair` (fixed at two — claim only), and never once the
  // sport's cap is already met. Short-circuited so a pair never even issues
  // the cap query.
  // T15 fix round 2: nor onto the entry of a player a started americano or mexicano seats (the join would be refused, AMERICANO_ROSTER_LOCKED).
  const allowNewPlayer = reg.entrant_kind !== "pair" && !(await rosterAtCap(sql, reg.division_id, reg.id)) && !(await seatedInStartedAmericano(reg));

  // Deliberately a SEPARATE count query from rosterAtCap's own (registered_
  // players where registration_id = ...) rather than threading its result
  // out — rosterAtCap is called conditionally (short-circuited for a pair)
  // and returns a boolean, and this preview needs the WHOLE roster's size
  // unconditionally, including for a pair. Cheap: covered by the same
  // registration_players_registration_idx either query already uses.
  const [{ n: totalPlayers }] = await sql<{ n: number }[]>`
    select count(*)::int as n from registration_players where registration_id = ${reg.id}`;

  // RS008 review fix #6 (Minor) — this heading was reg.display_name raw; for
  // a `pair` (a `team`'s never takes the consent axis) this is a compound
  // person name. Masked the same way /r/[ref] (publicRegistrationStatusByRef)
  // already does for the identical field: anyOptedOutByRegistration reuses
  // the SAME aggregate this session's other compound-string sites use.
  const isTeam = reg.entrant_kind === "team";
  const optedOutRegs = isTeam ? new Set<string>() : await anyOptedOutByRegistration(sql, [reg.id]);
  const displayName = resolvePersonDisplayName(
    reg.display_name,
    optedOutRegs.has(reg.id) ? { public_name: false } : null,
    divPolicy?.player_name_display ?? null,
    divPolicy?.youth ?? false,
  );

  return {
    registration_id: reg.id,
    display_name: displayName,
    division_name: divCtx.division_name,
    competition_name: divCtx.comp_name,
    competition_slug: divCtx.comp_slug,
    org_slug: divCtx.org_slug,
    org_name: divCtx.org_name,
    entrant_kind: reg.entrant_kind,
    entry_confirmed: reg.status === "confirmed",
    unclaimed_slots: unclaimedSlots,
    allow_new_player: allowNewPlayer,
    requires_dob: requiresDob({
      age_min: divCtx.age_min,
      age_max: divCtx.age_max,
    }),
    // eligibility_note passed through for compatibility only — requiresGender
    // (RS007 review fix M2) never reads it: a free-text note must never make
    // a field mandatory (registration-eligibility.ts's own doc comment on
    // requiresGender has the full account).
    requires_gender: requiresGender({ category: divCtx.category, eligibility_note: divCtx.eligibility_note }),
    total_players: totalPlayers,
    eligibility_note: divCtx.eligibility_note,
  };
}
