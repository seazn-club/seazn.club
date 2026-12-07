import "server-only";
import type { EntryStanding } from "@/lib/registration-status";
import type {
  RegistrationRow,
  KnownCart,
} from "../registrations";

// ---------------------------------------------------------------------------
// Input / output shapes
// ---------------------------------------------------------------------------

export interface SubmitGroupContact {
  name: string;
  email: string;
  /** Collected once, cart-wide (design §4 step 1) — only when some division
   *  needs it or the contact plays themselves on at least one entry. Feeds
   *  BOTH the guardian-consent gate below and, per entry, the self player
   *  row's own dob (a player row need not retype it). */
  dob?: string | null;
  gender?: string | null;
  guardian_name?: string | null;
  guardian_consent?: boolean;
}

export interface SubmitGroupPlayerInput {
  full_name: string;
  dob?: string | null;
  gender?: string | null;
  email?: string | null;
  squad_number?: number | null;
  is_captain?: boolean;
}

export interface SubmitGroupEntryInput {
  division_id: string;
  /** Must match the division's configured `registration_settings.entrant_kind`
   *  — a confirmation the caller already knows this, not a free choice. */
  entrant_kind: "team" | "individual" | "pair";
  team_name?: string | null;
  /** Cosmetic only for a pair's display name — see `pairDisplayName` below
   *  for why it does not mint a second player row on its own. */
  partner_name?: string | null;
  /** Only ever accepted when the division's `allow_free_agents` is on AND
   *  `entrant_kind` is `team` — an entry with no team of its own yet
   *  (design §5; materializes nothing until RS009's assign flow). */
  free_agent?: boolean;
  players?: SubmitGroupPlayerInput[];
  answers?: Record<string, unknown>;
  /** True when the CONTACT themselves is one of this entry's players. */
  registering_self?: boolean;
  /** 0-based index into `players` identifying which row IS the contact.
   *  Defaults to 0 for a solo `individual` entry with exactly one player. */
  self_player_index?: number;
}

export interface SubmitGroupInput {
  contact: SubmitGroupContact;
  locale?: string | null;
  /** GDPR — required, versioned (LEGAL_VERSION). Reinstated: this rule went
   *  out with `submitRegistration` and nothing in the tree fails without it
   *  (RS002 entry condition 2). */
  privacy_consent: boolean;
  /** Optional, versioned the same way (RS006 §A) — never blocks submit.
   *  Undefined/false both mean "not given"; the group row's
   *  media_consent_at/media_consent_version stay null either way. */
  media_consent?: boolean;
  /** Guardian consent for minors (owner 2026-11-14, final-fix-brief Addendum 2b): the registrant says they are the parent or
   *  guardian of the players under 18 they are entering. Ticked, every typed-in row that is not the registrant's own and whose dob
   *  is under 18 today is consented at this submit (`'guardian'`, in the contact's name) instead of waiting on a claim; every other
   *  row is unchanged. Ticked with no such row, by a registrant under 18, or with a blank contact name it changes nothing (never a
   *  refusal; `guardianForMinorsName`). Undefined/false: pending as before. */
  guardian_for_minors?: boolean;
  entries: SubmitGroupEntryInput[];
}

export interface SubmitGroupCtx {
  orgSlug: string;
  compSlug: string;
  /** Server-resolved session identity — NEVER client input. Distinct from
   *  `SubmitGroupContact` on purpose: the trust boundary between "what the
   *  registrant typed" and "who the server knows is signed in" must stay
   *  explicit, the same way old `submitRegistration`'s `opts.sessionUserId`
   *  (a separate parameter, never part of the request body) kept it. */
  sessionUserId?: string | null;
}

export interface SubmitGroupEntryResult {
  registration_id: string;
  division_id: string;
  status: RegistrationRow["status"];
  amount_cents: number;
  join_code: string | null;
  free_agent: boolean;
}

export interface SubmitGroupResult {
  group_id: string;
  ref_code: string | null;
  access_token: string;
  currency: string;
  /** The payable subtotal — sum of NON-waitlisted entries' fees only (owner
   *  ruling 7: a waitlisted entry is never charged at submit). */
  amount_cents: number;
  entries: SubmitGroupEntryResult[];
  /** The cart as committed, for the register route's mint only (registration redesign B1 T5) — the route strips it from the 201:
   *  it carries the org's payment instructions and Connect state. */
  known_cart: KnownCart;
}

export interface JoinTeamEntryCtx {
  sessionUserId?: string | null;
}

export interface JoinTeamEntryInput {
  join_code: string;
  /** Identifies ONE existing `captain_entered`/`pending` `registration_players`
   *  row to CLAIM — a captain's per-slot share link naming one specific
   *  roster spot (design §2 ruling 4: "join/claim link is the consent
   *  moment for players someone else entered"). Omitted (or the id doesn't
   *  resolve to a claimable row on THIS entry) falls back to the legacy
   *  insert-a-new-player path below, which now refuses a `pair` outright
   *  (its roster is fixed at two — see `joinTeamEntry`'s own doc comment)
   *  and is otherwise unchanged. */
  player_id?: string | null;
  player: SubmitGroupPlayerInput;
  guardian_name?: string | null;
  guardian_consent?: boolean;
  /** RS007 review defect #4 — per-player GDPR consent, persisted on THIS
   *  player's own registration_players row (privacy_consent_at/.version,
   *  V384), never on registration_groups: that column pair belongs to the
   *  CAPTAIN's cart-wide submit, and reusing it here would silently apply
   *  the captain's own choice to every later joiner. Contractually REQUIRED
   *  — `joinTeamEntry` throws 422 on a falsy value unconditionally (mirrors
   *  `submitRegistrationGroup`'s own gate, `:547`) before either the claim
   *  or insert branch ever writes. Typed optional anyway (like
   *  `guardian_consent` below, whose own enforcement is conditional on
   *  minority rather than unconditional): `PublicJoinRequest.privacy_consent`
   *  IS required at the wire (api-v1/schemas/) and is this field's only
   *  real-traffic source, so the type gap here can never be reached through
   *  the route — it exists only so hand-built call sites (this module's own
   *  test suites) keep compiling while each is updated to pass the field
   *  explicitly, rather than a required-field edit here forcing every one
   *  of them into the same commit, including ones this task does not own. */
  privacy_consent?: boolean;
  /** Per-player media consent — optional, never blocks (mirrors
   *  SubmitGroupInput.media_consent's own "optional, never blocks"
   *  contract). THE point of this field: a deliberate `false` must persist
   *  as a recorded refusal (media_consent_at stays null) and must never
   *  silently inherit the group's own media_consent_at from the captain's
   *  earlier submit. */
  media_consent?: boolean;
}

export interface JoinTeamEntryResult {
  registration_id: string;
  player_id: string;
  consent_status: "granted" | "guardian";
  /** Where the entry the joiner just joined STANDS (polish wave P3, W4/W13): confirmed, waitlisted, or still waiting on payment and/or the
   *  organiser's approval. The join page says "you're in, your spot is confirmed" ONLY for `confirmed`; a team awaiting payment is not
   *  confirmed because one more teammate arrived. `null` = nothing nameable (a pending entry with no fee under auto-approval), which the
   *  page words neutrally and never as confirmed. Read under the same row lock the join writes under. */
  entry_state: EntryStanding | null;
}

export interface JoinPreviewSlot {
  player_id: string;
  full_name: string;
}

/** The join page's first read (design §4 "Join flow"), before it asks
 *  anyone to type anything: who/where the link joins, which captain-entered
 *  slots are still unclaimed, and whether the page may offer an "add
 *  someone new" option at all. */
export interface JoinPreviewResult {
  registration_id: string;
  display_name: string;
  division_name: string;
  competition_name: string;
  competition_slug: string;
  org_slug: string;
  org_name: string;
  /** What kind of entry this link joins (polish wave P3, W3): lets the join page say "this PAIR is full" only for a pair, and the
   *  generic roster-full copy for a team. */
  entrant_kind: "team" | "individual" | "pair";
  /** Whether the entry is confirmed (final fix round G, the V7 rule): a full entry's page says its players "have already joined" only then;
   *  an entry still waiting on payment or approval says its places are taken. */
  entry_confirmed: boolean;
  unclaimed_slots: JoinPreviewSlot[];
  /** True only when this entry can still grow by adding someone NEW — never
   *  for a `pair` (fixed at two, claim-only) and never once the sport's
   *  roster cap is already met. */
  allow_new_player: boolean;
  /** Whether the JOIN page's WHO-equivalent fields need to collect a
   *  dob/gender before joinTeamEntry's own eligibility gate can evaluate
   *  this joiner — same derivation publicRegistrationInfo's
   *  PublicDivisionInfo.requires_dob/requires_gender uses
   *  (@/lib/registration-rules via this module's re-export), so the join
   *  page asks for exactly what the division needs, never more (RS007). */
  requires_dob: boolean;
  requires_gender: boolean;
  /** This entry's WHOLE roster size (every consent_status, not just the
   *  unclaimed ones above) — lets the join page render a fill meter after a
   *  successful join ("2 of 4 confirmed") purely from arithmetic on this
   *  preview, with no second round-trip: claimed_before = total_players -
   *  unclaimed_slots.length (RS007). */
  total_players: number;
  /** RS007/V380 — the retired jsonb "custom rule" note, now a first-class
   *  column the join page renders as an organiser notice, same treatment as
   *  the main register page's DivisionCard. Organiser-authored free text:
   *  render as TEXT, never as HTML/markdown. */
  eligibility_note: string | null;
}
