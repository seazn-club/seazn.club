import "server-only";
import { sql, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import {
  rosterCapExpr,
  rosterCapsOf,
  type RegistrationSettingsRow,
} from "../registrations";
import {
  formatEligibilityIssues,
  type EligibilityIssue,
} from "../registration-eligibility";

/** Bare `extends`, no redeclared fields — `approval`/`allow_free_agents`
 *  now live on the base `RegistrationSettingsRow` itself (registrations/types.ts,
 *  RS004 wave 1's SETTINGS_COLS extension), so retyping them here would
 *  only add a hazard: a redeclared literal union does NOT inherit a future
 *  widening of the base, so this file could silently drift out of sync
 *  with a base type change (RS004 review finding 3). Still kept as its own
 *  name, rather than using `RegistrationSettingsRow` directly, because
 *  `loadSubmitSettings` below hand-writes its own SELECT instead of
 *  calling the shared `loadSettings` — this wave's file ownership still
 *  keeps `registrations/` to export-only edits. An alias of
 *  `RegistrationSettingsRow`, so it satisfies `windowOpen`'s
 *  parameter type unchanged. */
export type SubmitSettingsRow = RegistrationSettingsRow;

export async function loadSubmitSettings(divisionId: string): Promise<SubmitSettingsRow | null> {
  const [row] = await sql<SubmitSettingsRow[]>`
    select division_id, enabled, entrant_kind, opens_at, closes_at, capacity,
           fee_cents, refund_lock_at, form_fields, payment_method,
           payment_instructions, updated_at, approval, allow_free_agents,
           free_agent_fee_cents
    from registration_settings where division_id = ${divisionId}`;
  return row ?? null;
}

/** Division + competition + org context for ONE entry. A local shape rather
 *  than extending `registrations/types.ts`'s `DivisionCtx` (not exported, and that
 *  file's own comment earmarks the org-currency reader for RS002/RS003 to
 *  add — but this wave's ownership keeps `registrations/` to export-only
 *  edits, so it is read here instead). */
interface EntryDivisionCtx {
  id: string;
  competition_id: string;
  org_id: string;
  category: string | null;
  age_min: number | null;
  age_max: number | null;
  age_cutoff_month: number | null;
  age_cutoff_day: number | null;
  /** RS007/V380 — the retired jsonb "custom rule" note, now a first-class
   *  column `previewJoinEntry` surfaces to the join page (design: "manual,
   *  shown as a warning"). Organiser-authored free text: render as TEXT,
   *  never as HTML/markdown. */
  eligibility_note: string | null;
  /** division_name/comp_name/org_name added for `previewJoinEntry`'s
   *  "division and competition/org context" read — the same bundle
   *  `publicRegistrationStatus`/`publicRegistrationStatusByRef`
   *  (registrations/public-status.ts) already return for every other public context
   *  view, reused here for consistency rather than inventing a second
   *  shape. Purely additive; every existing caller ignores them. */
  division_name: string;
  comp_slug: string;
  comp_name: string;
  comp_visibility: string;
  starts_on: string | null;
  org_slug: string;
  org_name: string;
  org_currency: string;
  charges_enabled: boolean;
  /** The rest of `DivisionCtx` (registration redesign B1 T5), read in the same statement so the submit can hand the register route's
   *  mint the context it would otherwise read again (`knownCtxOf`). */
  div_slug: string;
  ends_on: string | null;
  default_locale: string | null;
  payment_instructions: string | null;
  org_timezone: string | null;
  sport_key: string;
  config: unknown;
  /** FU1 - with sport_key and config, resolves the division's allowed entrant kinds (entrant-shape.ts). */
  module_version: string;
}

export async function loadEntryDivisionCtx(divisionId: string): Promise<EntryDivisionCtx> {
  const [row] = await sql<EntryDivisionCtx[]>`
    select d.id, d.competition_id, d.org_id, d.category, d.age_min, d.age_max,
           d.age_cutoff_month, d.age_cutoff_day, d.eligibility_note,
           d.sport_key, d.config, d.module_version,
           d.name as division_name,
           c.slug as comp_slug, c.name as comp_name, c.visibility as comp_visibility, c.starts_on,
           o.slug as org_slug, o.name as org_name, o.currency as org_currency,
           o.stripe_charges_enabled as charges_enabled,
           d.slug as div_slug, c.ends_on, o.default_locale, o.payment_instructions, o.timezone as org_timezone
    from divisions d
    join competitions c on c.id = d.competition_id
    join organizations o on o.id = c.org_id
    where d.id = ${divisionId}`;
  if (!row) throw new HttpError(404, "division not found");
  return row;
}

export function eligibilityError(issues: EligibilityIssue[]): HttpError {
  return new HttpError(422, formatEligibilityIssues(issues).join(" "), "ELIGIBILITY", { violations: issues });
}

// ---------------------------------------------------------------------------
// joinTeamEntry
// ---------------------------------------------------------------------------

/** Roster headcount vs the division's configured cap (design "squad-size config
 *  where defined, else unlimited") — the division's lineup size + bench
 *  (`rosterCapOf`, P2 #230) via the shared `rosterCapExpr` (registrations/list.ts; RS005 W1b
 *  re-pointed the squad-cap check at it — one source instead of two hand-
 *  copies). `null` cap reads as unlimited. Shared by `previewJoinEntry`'s
 *  `allow_new_player` and `joinTeamEntry`'s insert path so the two can never
 *  drift apart (this repo's parallel-vocab-lookup trap).
 *
 *  Parameterised on the connection (matching `divisionCtx`/`rosterCapExpr`
 *  themselves, registrations/list.ts) — RS007: `joinTeamEntry`'s insert path
 *  calls this a SECOND time from inside its own `sql.begin`, on `tx`, as the
 *  authoritative re-check right before the INSERT it guards. */
export async function rosterAtCap(db: Tx | typeof sql, divisionId: string, registrationId: string): Promise<boolean> {
  const caps = await rosterCapsOf(db, db`d.id = ${divisionId}`);
  const [cap] = await db<{ max: number | null }[]>`
    select ${rosterCapExpr(db, caps)} as max
    from divisions d join sports sp on sp.key = d.sport_key
    where d.id = ${divisionId}`;
  if (cap?.max == null) return false;
  const [{ n }] = await db<{ n: number }[]>`
    select count(*)::int as n from registration_players where registration_id = ${registrationId}`;
  return n >= cap.max;
}
