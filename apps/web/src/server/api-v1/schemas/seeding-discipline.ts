// /api/v1 contracts — seed proposals (D4a), ladder challenge, discipline and suspensions, official marks, match reports.
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`, types come in through `import type`.
import { z } from "zod";
import { Uuid } from "./common.ts";
import { RoundRoleKey } from "./stages.ts";
import { Fixture } from "./scoring.ts";
import { LadderSettingsInForce } from "./generation.ts";

// ---------------------------------------------------------------------------
// Seed proposals (D4a design doc, P5) — propose + confirm cross-stage fill.
// API contracts & error codes section, verbatim shape; error CODES are
// ALL_CAPS_SNAKE per repo convention (ruling already made for D2/P1's
// CAPACITY_IMPOSSIBLE — the design doc's dotted-lowercase codes here
// (`seeding.source_stage_incomplete` etc.) are i18n-key-shaped, not the
// convention typed codes use anywhere in this tree; see usecases/stages/ for the
// SEEDING_* HttpError codes this route surface actually throws).
// ---------------------------------------------------------------------------

/** W5 app PR B T4 (RB5-U1/U3, X-UP-3; engine 10 `ComparisonBasis`): how a best-Nth qualifier was compared across pools - the nth,
 *  the matches every candidate was compared on, each larger pool's bottom entrants whose results were left out (pool KEY, entrant
 *  ids in rank order), and the other candidates the cross-pool order left level with this one. */
const ComparisonBasisS = z.object({
  nth: z.number().int(),
  matchesCounted: z.number().int(),
  dropped: z.array(z.object({ pool: z.string(), against: z.array(Uuid) })),
  levelWith: z.array(Uuid),
});
const QualifierOutS = z.object({
  rank: z.number().int(),
  source: z.object({ stageId: Uuid, group: z.string().optional(), rank: z.number().int() }),
  entrantId: Uuid,
  /** `"<fixtureId>:home" | "<fixtureId>:away"` — resolvable straight back to
   *  a fillSlot(tx, fixtureId, slot, entrantId) call at confirm time. */
  destinationSlot: z.string(),
  /** W5 app PR B T4: the source pool's key (a group_rank or best_nth qualifier). */
  pool: z.string().optional(),
  /** W5 app PR B T4: a best_nth qualifier's comparison basis. */
  basis: ComparisonBasisS.optional(),
});
const TieOutS = z.object({
  slots: z.array(z.string()),
  entrantIds: z.array(Uuid),
  reason: z.string(),
});
export const SeedProposalComputed = z.object({
  qualifiers: z.array(QualifierOutS),
  ties: z.array(TieOutS),
  standingsHash: z.string(),
  /** A plate asked for a third-place match and its field gave under two real semi-finals: it was drawn without (RB4-E5/T4). */
  thirdPlaceDropped: z.literal(true).optional(),
});
export type SeedProposalComputed = z.infer<typeof SeedProposalComputed>;

export const SeedProposal = z.object({
  id: Uuid,
  stageId: Uuid,
  status: z.enum(["draft", "confirmed", "stale"]),
  computed: SeedProposalComputed,
});
export type SeedProposal = z.infer<typeof SeedProposal>;

/** POST /stages/{id}/seed-proposal. The body is optional, and so is its one field. */
export const ComputeSeedProposal = z.object({
  /** Keep a live draft that offers the same slate (qualifiers, ties, third-place note) instead of replacing it. Sent by the
   *  Fixtures tab's one-press start, which may be working from an older page than that draft. Default false: a new draft. */
  keep_same_slate: z.boolean().optional(),
});
export type ComputeSeedProposal = z.infer<typeof ComputeSeedProposal>;

/** POST /stages/{id}/seed-proposal/confirm. */
export const ConfirmSeedProposal = z.object({
  proposalId: Uuid,
  edits: z.array(z.object({ destinationSlot: z.string(), entrantId: Uuid })).max(200).optional(),
  tiePicks: z.array(z.object({ slots: z.array(z.string()).min(1), order: z.array(Uuid).min(2) })).max(50).optional(),
});
export type ConfirmSeedProposal = z.infer<typeof ConfirmSeedProposal>;

export const ConfirmSeedProposalResult = z.object({
  proposalId: Uuid,
  filled: z.number().int(),
  fixtures: z.array(Fixture),
});
export type ConfirmSeedProposalResult = z.infer<typeof ConfirmSeedProposalResult>;

// Format extensions (Jul3/08, PROMPT-28) --------------------------------------

export const LadderChallenge = z.object({
  challenger_id: Uuid,
  opponent_id: Uuid,
});

/** The answer of `POST /stages/{id}/challenges`. */
export const LadderChallengeReply = z.object({
  fixture_id: Uuid,
  ladder_order: z.array(z.string()).meta({ description: "The ladder as it stood when the challenge was sent: entrant ids, top rung first." }),
  reply_due_at: z.string().meta({ description: "The last moment of the day the reply is due, on the club's clock (ISO 8601, UTC). Not accepted by then, the challenger wins by walkover within the hour, if the player challenged was told of the challenge a day or more before. Otherwise the organiser decides (`no_reply` in the ladder's queue)." }),
});

/** `POST /stages/{id}/ladder/place` (W7b, RB7-D23, D25). */
export const LadderPlace = z.object({
  entrant_id: Uuid,
  rung: z.number().int().min(1).meta({ description: "The rung to put them on, 1 at the top. Everybody from it down moves one rung." }),
});
export const LadderPlaceReply = z.object({
  ladder_order: z.array(Uuid).meta({ description: "The ladder after it: entrant ids, top rung first." }),
});

/** `POST /stages/{id}/ladder/away` (W7b, RB7-D19). */
export const LadderAway = z.object({ entrant_id: Uuid, away: z.boolean() });
export const LadderAwayReply = LadderAway.extend({
  cancelled_fixture_ids: z.array(Uuid).meta({ description: "The matches of the challenges this cancelled." }),
});

/** `POST /stages/{id}/ladder/challenges/{fixtureId}/cancel` (W7b, RB7-D12). */
export const LadderChallengeCancelled = z.object({ fixture_id: Uuid, status: z.literal("cancelled") });

export const LadderBlock = z.object({
  code: z.string().meta({ description: "The code the write would refuse it with, e.g. LADDER_OPPONENT_AWAY." }),
  extra: z.record(z.string(), z.unknown()).nullable().meta({ description: "What goes with the code, as on the refusal: `max`, `range`, `until`, `days`." }),
  side: z.enum(["challenger", "opponent"]).nullable().meta({ description: "The player the reason is about, when it is one of the two." }),
});
const LadderSeat = z.object({
  entrant_id: Uuid.nullable(),
  name: z.string().nullable(),
  rung: z.number().int().nullable().meta({ description: "Where they stand now; null once they have left the ladder." }),
});

/** `GET /stages/{id}/ladder` (W7b): mirrors `OrganiserLadder` (usecases/ladder/view.ts), which the ladder tests parse strictly against it. */
export const OrganiserLadder = z.object({
  stage_id: Uuid,
  started: z.boolean().meta({
    description: "It has had its first challenge, or somebody was placed by hand. Until then a player who comes back returns to the place their seed gives; from then on they join on the bottom rung.",
  }),
  finished: z.boolean(),
  schedule_locked: z.boolean().meta({ description: "The division's schedule is locked: a challenge, a cancel, a placement and an Away change are refused until it is unlocked." }),
  settings: LadderSettingsInForce,
  settings_locked: z.boolean().meta({ description: "The ladder has had its first challenge, so its settings no longer change." }),
  rungs: z.array(
    z.object({
      entrant_id: Uuid,
      name: z.string(),
      rung: z.number().int(),
      away: z.boolean(),
      newcomer: z.boolean().meta({ description: "They joined after the ladder started, or came back to it, and have had no result since." }),
      place_blocked: LadderBlock.nullable().meta({ description: "Null when the organiser may put them on another rung now." }),
      reach: z.array(z.object({ entrant_id: Uuid, blocked: LadderBlock.nullable() })).meta({
        description: "Everybody within reach above them, nearest first; `blocked` is null for one they may challenge now.",
      }),
    }),
  ),
  challenges: z.array(
    z.object({
      fixture_id: Uuid,
      challenger: LadderSeat,
      opponent: LadderSeat,
      status: z.enum(["open", "accepted"]),
      match_status: z.string().meta({ description: "The match's own status: `scheduled`, `in_play`, `needs_decision` or `abandoned`." }),
      live_stale: z.boolean().meta({ description: "In play, but nothing has been scored for 24 hours: it is not being played now." }),
      issued_at: z.string().nullable(),
      reply_due_at: z.string().nullable(),
      reply_overdue: z.boolean().meta({ description: "The reply date has passed and nobody has accepted, or begun to play." }),
      play_due_at: z.string().nullable().meta({ description: "The last moment to play it, on the club's clock (ISO 8601, UTC); null until it is accepted." }),
      reported_by_entrant_id: Uuid.nullable().meta({
        description: "The side that reported a result the other side has not answered yet; null when none waits. A disputed one is on `GET /stages/{id}/ladder/queue`.",
      }),
    }),
  ).meta({ description: "Every challenge with no result yet: the late replies first, then by the date a reply is due." }),
  left: z.array(z.object({ entrant_id: Uuid, name: z.string(), status: z.string(), left_at: z.string().nullable() })).meta({
    description: "The players who have left, the latest first; `left_at` is null for one who left before the ladder started.",
  }),
});

// Discipline & suspensions (SPEC-1 / PROMPT-78) -------------------------------
// Colours are validated against the sport module's declared keys at the
// usecase (SPEC-1), not here — zod only enforces shape.

export const SuspensionStatus = z.enum(["pending", "active", "served", "waived"]);

const AccumulationRule = z.object({
  key: z.string().min(1),
  color: z.string().min(1),
  count: z.number().int().positive(),
  ban_matches: z.number().int().positive(),
  // S4 (#428) — scope the rule to one DisciplineCard.reason ("three cards for
  // dissent"), not just the colour. Optional: a plain `z.object` here already
  // STRIPS an unrecognized key on parse rather than rejecting it, so without
  // this the usecase's new reason-scoped rule would be silently unreachable
  // from the real PUT endpoint.
  reason: z.string().min(1).optional(),
});
const DismissalRule = z.object({
  key: z.string().min(1),
  color: z.string().min(1),
  ban_matches: z.number().int().positive(),
});
export const DisciplineRulesDoc = z.object({
  accumulation: z.array(AccumulationRule),
  dismissal: z.array(DismissalRule),
});

export const PutDisciplineRules = z.object({
  enabled: z.boolean(),
  rules: DisciplineRulesDoc,
});

export const DisciplineRulesResponse = z
  .object({
    enabled: z.boolean(),
    rules: DisciplineRulesDoc,
    sportColors: z.array(z.object({ key: z.string(), label: z.string() })),
    /** True when no plan or Event Pass covers the competition any more and the division already uses suspensions: the rules are shown and
     *  cannot be changed until a plan is back (C4b). */
    locked: z.boolean(),
  })
  .nullable();

export const CreateSuspension = z.object({
  person_id: Uuid,
  matches_total: z.number().int().min(1),
  reason: z.string().min(1).max(300),
});

export const DecideSuspension = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("confirm") }),
  z.object({ kind: z.literal("waive") }),
  z.object({
    kind: z.literal("adjust"),
    matches_total: z.number().int().min(1).optional(),
    reason: z.string().min(1).max(300).optional(),
  }),
]);

export const Suspension = z.object({
  id: Uuid,
  divisionId: Uuid,
  personId: Uuid,
  personName: z.string(),
  entrantId: Uuid.nullable(),
  entrantName: z.string().nullable(),
  status: SuspensionStatus,
  source: z.enum(["auto_accumulation", "auto_dismissal", "manual", "report"]),
  reason: z.string(),
  matchesTotal: z.number().int(),
  matchesServed: z.number().int(),
  fixtureId: Uuid.nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
  triggerVoided: z.boolean(),
  /** The matches the ban still covers, in the order they will be missed (owner-approved 4A): an active ban's next
   *  `matchesTotal - matchesServed`, a pending one's next `matchesTotal` were it confirmed now — computed by the same
   *  rule that serves it. A null `fixtureId` is a placeholder: the team has fewer fixtures left than the ban has
   *  matches. Empty for a served or waived ban. */
  coveredMatches: z.array(
    z.object({
      fixtureId: Uuid.nullable(),
      /** A `roundRoleKey()` of the fixture's round in its own stage (`plain_round_4`, `semi_final`); null for a placeholder. */
      roundRole: RoundRoleKey.nullable(),
      /** The other side's entrant name; null while that seat is undecided, and for a placeholder. */
      opponentName: z.string().nullable(),
      scheduledAt: z.string().nullable(),
    }),
  ),
});

// Official marks & match reports (SPEC-3 / PROMPT-80) --------------------------

export const PutMarkBody = z.object({
  mark: z.number().int().min(1).max(5),
  comment: z.string().max(2000).optional(),
});

export const MarkSummary = z.object({
  average: z.number().nullable(),
  count: z.number().int(),
  recent: z.array(
    z.object({
      mark: z.number().int(),
      comment: z.string().nullable(),
      fixtureLabel: z.string(),
      createdAt: z.string(),
    }),
  ),
});

export const IncidentKind = z.enum(["red_card", "misconduct", "injury", "other"]);

export const ReportIncident = z.object({
  kind: IncidentKind,
  person_id: Uuid.optional(),
  entrant_id: Uuid.optional(),
  note: z.string().min(1).max(2000),
});

export const PutReportBody = z.object({
  body: z.string().max(5000),
  incidents: z.array(ReportIncident).max(50),
});

export const MatchReport = z.object({
  id: Uuid,
  fixtureOfficialId: Uuid,
  status: z.enum(["draft", "submitted"]),
  body: z.string(),
  incidents: z.array(ReportIncident),
  submittedAt: z.string().nullable(),
});

export const FixtureReport = MatchReport.extend({ officialName: z.string() });

export const FixtureSquadMember = z.object({
  person_id: Uuid,
  full_name: z.string(),
  entrant_id: Uuid,
  entrant_name: z.string(),
});
