// /api/v1 contracts — stage actions: generate, rebuild and unpair results, Swiss reshape and rounds, open round, check-in extension, complete.
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`, types come in through `import type`.
import { z } from "zod";
import { isoInstant } from "../../../lib/iso-instant.ts";
import { SWISS_REQUESTED_BYES_DEFERRED_MESSAGE } from "../../../lib/swiss-refusals.ts";
// T19 (D12): the Open round vocabulary — one list, shared with the organiser control.
import { OPEN_ROUND_REFUSALS, OPEN_ROUND_SKIP_REASONS } from "../../../lib/open-round.ts";
import { INVITE_GROUP_STATES, INVITE_PROBLEM_KINDS } from "../../../lib/invite-progress.ts";
import { AMERICANO_ROUND_MINUTES_REQUIRED_EN, ROUND_MINUTES } from "../../../lib/round-minutes.ts";
import { AMERICANO_COURTS_INVALID_EN, AMERICANO_MAX_COURTS, AMERICANO_NEEDS_COURT_EN, AMERICANO_ROUNDS, AMERICANO_ROUNDS_INVALID_EN } from "../../../lib/americano-setup-refusals.ts";
import { unionArm } from "../../../lib/union-arm.ts";
import { Uuid } from "./common.ts";
import { Fixture } from "./scoring.ts";
import { LADDER_SETTING_FIELDS, Stage } from "./stages.ts";
import { OnlinePackagePayInput } from "./online-package.ts";

// ---------------------------------------------------------------------------
// Generate (fixtures) response
// ---------------------------------------------------------------------------

/** Swiss only: what a Generate/Pair-next press MOVED in the shell set, so the
 *  organiser can be told. Optional and omitted entirely when nothing moved —
 *  the ordinary Pair must not report four zeroes. Matches and byes are counted
 *  apart because only a match needs a court and a slot. */
export const SwissReshapeResult = z.object({
  matches_added: z.number().int(),
  matches_removed: z.number().int(),
  byes_added: z.number().int(),
  byes_removed: z.number().int(),
});

/** W3 T11 (X-SW-16; rulebook-W3-swiss.md §3.1/§3.2): a Swiss round count against the field a Generate minted or paired
 *  for — the field's recommended count, safe maximum ⌊n/2⌋ and hard maximum (n − 1 even, n odd). On a Generate's answer
 *  only as a warning: `warn` (above the safe maximum), or `shrunk` (fix round 1: a running Swiss's field shrank under its
 *  count while this round still pairs — it can reach at most `hardMax` rounds; `rounds`, `field` and `canFinish` ride
 *  with it, `canFinish` false for round 1, where nothing is played yet). Above the hard maximum otherwise the Generate is refused (SWISS_ROUNDS_ABOVE_MAX). */
export const SwissRoundsJudgementResult = z.object({
  verdict: z.enum(["warn", "shrunk"]),
  recommended: z.number().int(),
  safeMax: z.number().int(),
  hardMax: z.number().int(),
  rounds: z.number().int().optional(),
  field: z.number().int().optional(),
  canFinish: z.boolean().optional(),
});

export const GenerateResult = z.object({
  created: z.number().int(),
  existing: z.number().int(),
  fixtures: z.array(Fixture),
  reshaped: SwissReshapeResult.optional(),
  swiss_rounds: SwissRoundsJudgementResult.optional(),
  /** W3 app-B T7 (X-SW-10; rulebook-W3-swiss.md §3.3 "Prevention"): the Swiss one-round look-ahead's verdict on the round AFTER
   *  the one just seated, ABSENT unless it was asked for (a stage above its safe maximum, never the last round) and the answer
   *  was not "pairable". `unpairable`: every legal pairing of the round just seated leaves the next one with none (the next
   *  Pair will be refused SWISS_NO_LEGAL_PAIRING). `unknown`: the search ran out of budget before the engine could tell. The
   *  round is seated either way; `swiss_paired_round` names it. */
  swiss_next_round: z.enum(["unpairable", "unknown"]).optional(),
  /** The round this Pair seated, sent with `swiss_next_round` so a client names both rounds from one number. */
  swiss_paired_round: z.number().int().optional(),
  /** W4 T8 (FX-G2; spec 2026-11-04 §6.5): a root knockout's or double elimination's Generate (W6 Task 12) over a bracket that already has its lines — ABSENT
   *  on a first Generate and on every other kind. `noop`: nothing changed. `in_place`: each entrant id in `placed` took a
   *  bye, each in `vacated` left and their opponent now holds a bye; no line was inserted or deleted. `regenerated`: the
   *  field crossed a power of two (or a change in place could not express the departures), so the bracket was drawn again,
   *  slots carried by bracket role (`slots`, as Rebuild reports them) — refused 409 KO_REDRAW_WOULD_CLEAR_SETUP when its
   *  lines carry any match setup (usecases/stages/roster-drift.ts `stageAttachmentCounts`). After Start an arrival is refused 409 KO_GENERATE_AFTER_START.
   *  W5 T2 (X-CU-6): a ROOT league's or group's Generate over existing lines reports the same shape, ABSENT on a first Generate.
   *  `noop`: nothing changed. `in_place`: the pairs the newcomers owe were inserted and the departed's removed, every other line
   *  untouched (`placed` = newcomers, `vacated` = departed). `regenerated`: a pool changed parity or a group re-snaked, so the
   *  stage was drawn again in this transaction with each PAIR's time and court carried (`slots`). After Start an arrival is refused
   *  409 RR_GENERATE_AFTER_START and anything else is `noop`. */
  reconcile: z
    .object({
      kind: z.enum(["noop", "in_place", "regenerated"]),
      placed: z.array(z.string()),
      vacated: z.array(z.string()),
      /** Every seat emptied: a departed entrant's, and one whose entrant was deleted (no id left to list). */
      vacated_seats: z.number().int(),
      slots: z.object({ kept: z.number().int(), freed: z.number().int(), unscheduled: z.number().int() }).optional(),
      /** W5 T2 fix round 3: a `noop` that is not "up to date" - a group whose live field is below what its pools need cannot be
       *  snaked again, so its draw stands. `groups` x 2 is `required`; `entrants` is the live field. Absent on every other answer. */
      reason: z.literal("pools_below_minimum").optional(),
      groups: z.number().int().optional(),
      entrants: z.number().int().optional(),
      required: z.number().int().optional(),
      /** W5 T12 (X-BD-1, PO-1): the largest pool count that leaves every pool 2 strong, null when none does. Present with `reason`. */
      suggested: z.number().int().nullable().optional(),
      /** W5 T2 fix round 3: an `in_place` patch dropped lines that carried setup; the rows removed and whose fixtures they were. */
      setups_removed: z.object({ count: z.number().int(), names: z.array(z.string()) }).optional(),
      /** W5 T13 fix round 1: a `regenerated` redraw dropped this many rank pins (their pool's membership changed). Absent when none. */
      pins_cleared: z.number().int().optional(),
    })
    .optional(),
});

/** POST /stages/{id}/generate body. `pairing` = a ROUND-1-ONLY Swiss override
 *  (spec 2026-09-22); never stored. `pairRoundOne` (P1 G3 #75): a Swiss stage with
 *  no matches also pairs round 1 in the same press. Absent body ≡ {}. */
export const GenerateStageInput = z
  .object({ pairing: z.enum(["fold", "rank_adjacent"]).optional(), pairRoundOne: z.boolean().optional() })
  .strict();
export type GenerateStageInput = z.infer<typeof GenerateStageInput>;

/** F3 Task 5 (5b) — POST /stages/{id}/rebuild's response: GenerateResult plus
 *  how many stale fixtures were deleted before regenerating, and (W3 T1, X-RB-1)
 *  what became of the stage's slots (a time, a court, a venue or a pin): `kept`
 *  by a rebuilt fixture at the same (pool, round, seq) — a shrinking Swiss round
 *  keeps the boards that hold the most — `freed` because no rebuilt fixture
 *  inherits them, and the rebuilt fixtures left `unscheduled` at a new position
 *  (counted only when the stage had a layout). */
export const RebuildResult = GenerateResult.extend({
  removed: z.number().int(),
  slots: z.object({
    kept: z.number().int(),
    freed: z.number().int(),
    unscheduled: z.number().int(),
  }),
  /** W5 T23 (Task 18 review): the manual ranks (rank overrides) this Rebuild dropped because their pool's membership changed.
   *  Absent when none was — the same field Generate's redraw reports as `reconcile.pins_cleared`. */
  pins_cleared: z.number().int().optional(),
});

/** POST /stages/{id}/unpair — clears the latest seated Swiss round onto kept shells. */
export const UnpairResult = z.object({
  cleared: z.number().int(),
  round: z.number().int(),
});

/** PATCH /stages/{id} (W3 T12, SW-M10 / #838, X-SW-17 and BG-SW-1) — a Swiss stage's round count and chess colours,
 *  editable until the stage's first start. At least one key; an unknown key is refused (strict). */
export const PatchSwissStage = z
  // `requestedByes` (W3 T18, RB3-7(c)): deferred — refused by name on this door as on `StageConfig`.
  .object({ rounds: z.number().int().min(1), chess: z.boolean(), requestedByes: z.never({ error: SWISS_REQUESTED_BYES_DEFERRED_MESSAGE }) })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, "empty patch");
export type PatchSwissStage = z.infer<typeof PatchSwissStage>;

/** PATCH /stages/{id} (W4 B4 T9; X-TP-1/2/6/7) - a knockout stage's third-place setting: Shared (the two semi-final losers
 *  share 3rd) or Play-off match. Exactly this one key; an unknown key is refused (strict). Editable until the stage starts. */
export const PatchKnockoutStage = z.object({ thirdPlace: z.enum(["shared", "playoff"]) }).strict();
export type PatchKnockoutStage = z.infer<typeof PatchKnockoutStage>;

/** PATCH /stages/{id} (W6 app PR B Task 9; X-DE-9, owner rulings 293, 305(a), 306(a)) - a double elimination's grand-final reset: `true` ("Reset if
 *  needed": a second grand final is played when the losers' champion wins the first) or `false` ("Single match"). Exactly this one key (strict); a
 *  boolean, never a string. Editable until the first grand final has a result. */
export const PatchDoubleElimStage = z.object({ bracketReset: z.boolean() }).strict();
export type PatchDoubleElimStage = z.infer<typeof PatchDoubleElimStage>;

/** PATCH /stages/{id} (W7a app PR A Task 6; RB7-B4, RB7-T1, owner rulings 309, 312) - an americano or mexicano session's settings: the bye
 *  credit, the round format (`matchLength`; `timed` needs its minutes, app PR B Task 9: 422 AMERICANO_ROUND_MINUTES_REQUIRED) and a timed
 *  round's minutes (`ROUND_MINUTES`, 5-120). Any
 *  of the three; an unknown key is refused (strict). No `.refine` for "at least one key" (pre-flight F16(b)): the route's dispatcher refuses
 *  an empty body itself, 400, before any arm is asked — this arm alone would otherwise take `{}`. Editable until a fixture of the stage starts. */
export const PatchAmericanoStage = z
  .object({
    byeCredit: z.enum(["average", "none"]).optional(),
    matchLength: z.enum(["game_out", "timed"]).optional(),
    roundMinutes: z.number().int().min(ROUND_MINUTES.min, { error: AMERICANO_ROUND_MINUTES_REQUIRED_EN }).max(ROUND_MINUTES.max, { error: AMERICANO_ROUND_MINUTES_REQUIRED_EN }).optional()
      .meta({ description: "Americano / mexicano: a timed round's length in minutes, a whole number from 5 to 120. Out of that range is refused 422 AMERICANO_ROUND_MINUTES_REQUIRED `{min, max}`." }),
    // W7a app PR B Task 10 (RB7-A6, E8; R24 pick 4 "A"): an americano's round count, until its rounds are drawn. Sent beside at least one
    // session key (a lone `{ rounds }` is the Swiss arm's body). Fix round 1 (m9): a count under one beside a session key is refused BY NAME,
    // 422 AMERICANO_ROUNDS_INVALID as at the create door - in the refinement below, so a lone `{ rounds: 0 }` (the Swiss arm's) stays 400.
    rounds: z.number().int().optional().meta({ description: "Americano: the rotation's rounds, a whole number from 1 to 60 - any other is refused 422 AMERICANO_ROUNDS_INVALID `{min, max}`." }),
    // Fix round 1 (I-3): the courts in play, 1 to AMERICANO_MAX_COURTS, until the draw is made. Under one is refused by name (422
    // AMERICANO_NEEDS_COURT, as at the create door). It is a session key: alone it picks this arm.
    courtCount: z.number().int().min(1, { error: AMERICANO_NEEDS_COURT_EN }).max(AMERICANO_MAX_COURTS, { error: AMERICANO_COURTS_INVALID_EN }).optional()
      .meta({ description: `Americano / mexicano: the courts in play, a whole number from 1 to ${AMERICANO_MAX_COURTS}. Fewer than one is refused 422 AMERICANO_NEEDS_COURT, more than ${AMERICANO_MAX_COURTS} 422 AMERICANO_COURTS_INVALID; once anything is drawn the change is refused 409 AMERICANO_COURTS_DRAWN.` }),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.rounds === undefined || (body.rounds >= AMERICANO_ROUNDS.min && body.rounds <= AMERICANO_ROUNDS.max)) return;
    const sessionKey = body.byeCredit !== undefined || body.matchLength !== undefined || body.roundMinutes !== undefined || body.courtCount !== undefined;
    // With a session key this is an americano's count: refused by name, under one and (T15 F9) past the cap. Alone it is no americano body at
    // all (the Swiss arm's floor speaks, and a Swiss has no such cap).
    if (!sessionKey && body.rounds > AMERICANO_ROUNDS.max) return;
    ctx.addIssue({ code: "custom", path: ["rounds"], message: sessionKey ? AMERICANO_ROUNDS_INVALID_EN : "rounds must be at least 1" });
  })
  // Documentation only (a `.refine` would change the arm's parse, pre-flight F16(b)): the contract says at least one key, as the dispatcher enforces.
  .meta({ minProperties: 1 });
export type PatchAmericanoStage = z.infer<typeof PatchAmericanoStage>;

/** PATCH /stages/{id} (W7b; RB7-D14 to D18, D21) - a ladder's challenge limits, any of the six; an unknown key is refused (strict). Editable
 *  until the ladder has its first challenge. An empty body is refused by the route, as for an americano. */
export const PatchLadderStage = z.object(LADDER_SETTING_FIELDS).strict().meta({ minProperties: 1 });
export type PatchLadderStage = z.infer<typeof PatchLadderStage>;

/** A ladder's six limits in force, each one never set reading its default. */
export const LadderSettingsInForce = z.object({
  challengeRange: z.number().int(),
  maxOpenSent: z.number().int(),
  maxOpenReceived: z.number().int(),
  replyDays: z.number().int(),
  playDays: z.number().int(),
  rematchCooldownDays: z.number().int(),
});

/** The answer of `PATCH /stages/{id}` on a ladder. */
export const PatchLadderStageResult = z.object({ stage_id: z.string(), settings: LadderSettingsInForce });
export type PatchLadderStageResult = z.infer<typeof PatchLadderStageResult>;

/** The one body of `PATCH /stages/{id}`: a Swiss stage's `{ rounds?, chess? }`, a knockout stage's `{ thirdPlace }`, a double elimination's
 *  `{ bracketReset }`, an americano's `{ byeCredit?, matchLength?, roundMinutes? }` or a ladder's challenge limits (these two last: every key
 *  of theirs is optional, so they must not take a body an earlier arm owns). The usecase of whichever arm matches refuses a stage of another
 *  kind by name (STAGE_NOT_SWISS / STAGE_NOT_KNOCKOUT / STAGE_NOT_DOUBLE_ELIM / STAGE_NOT_AMERICANO / STAGE_NOT_LADDER). */
export const PatchStage = z.union([unionArm(PatchSwissStage), unionArm(PatchKnockoutStage), unionArm(PatchDoubleElimStage), unionArm(PatchAmericanoStage), unionArm(PatchLadderStage)]);
export type PatchStage = z.infer<typeof PatchStage>;

/** The answer of `PATCH /stages/{id}` `{ byeCredit?, matchLength?, roundMinutes? }`: the session settings as stored now (a key never set
 *  reads its default: `average`, `game_out`, null minutes). */
export const PatchAmericanoStageResult = z.object({
  stage_id: z.string(),
  settings: z.object({
    byeCredit: z.enum(["average", "none"]),
    matchLength: z.enum(["game_out", "timed"]),
    roundMinutes: z.number().int().nullable(),
  }),
});
export type PatchAmericanoStageResult = z.infer<typeof PatchAmericanoStageResult>;

/** T15 F12 (review I10): `GET /stages/{id}/americano`, typed. It documents `AmericanoView` (usecases/americano.ts), whose comments say what each
 *  field means; a test parses real views with every object strict, so a field added there and not here is a red. */
const AmericanoSideReply = z.object({
  entrant_id: z.string(),
  label: z.string(),
  score: z.number().int().nullable(),
  players: z.array(z.object({ person_id: z.string(), name: z.string() })),
});
export const AmericanoViewReply = z.object({
  stage_id: z.string(),
  mode: z.enum(["americano", "mexicano"]),
  settings: PatchAmericanoStageResult.shape.settings,
  settings_locked: z.boolean(),
  rounds: z.array(
    z.object({
      round_no: z.number().int(),
      matches: z.array(
        z.object({
          fixture_id: z.string(),
          fixture_no: z.number().int(),
          href: z.string(),
          expunged: z.boolean(),
          unreadable: z.literal("AMERICANO_COURT_UNREADABLE").nullable(),
          walkover: z.boolean(),
          court: z.number().int(),
          status: z.string(),
          team1: AmericanoSideReply,
          team2: AmericanoSideReply,
        }),
      ),
    }),
  ),
  leaderboard: z.array(
    z.object({
      person_id: z.string(),
      name: z.string(),
      place: z.number().int(),
      shared: z.boolean(),
      points: z.number(),
      credit: z.number(),
      total: z.number(),
      pointsTenths: z.number().int(),
      creditTenths: z.number().int(),
      split: z.boolean(),
      diff: z.number().int(),
      won: z.number().int(),
      drawn: z.number().int(),
      games: z.number().int(),
      byes: z.number().int(),
      credits: z.number().int(),
    }),
  ),
  late_join_round: z.number().int(),
  field_changes: z.array(
    z.object({
      person_id: z.string(),
      joined_before_round: z.number().int(),
      left_after_round: z.number().int().nullable(),
      returned_before_round: z.number().int().nullable(),
    }),
  ),
  planned_rounds: z.number().int().nullable(),
  court_count: z.number().int().nullable(),
  field_size: z.number().int(),
});
export type AmericanoViewReply = z.infer<typeof AmericanoViewReply>;

export const PatchKnockoutStageResult = z.object({
  stage_id: z.string(),
  thirdPlace: z.enum(["shared", "playoff"]),
  /** True when the stage held lines and they were drawn again (nothing changed: false). */
  regenerated: z.boolean(),
});
export type PatchKnockoutStageResult = z.infer<typeof PatchKnockoutStageResult>;

/** The answer of `PATCH /stages/{id}` `{ bracketReset }`: the stage as stored, whether anything was written, the reset row a flip ON inserted (null when it
 *  removed one, or when the stage held no lines yet), and the slot a flip OFF released (the removed reset's time or court; reported once). */
export const PatchDoubleElimStageResult = z.object({
  stage: Stage,
  /** False: the stored value already equalled the request and nothing was written. */
  changed: z.boolean(),
  reset_fixture_id: Uuid.nullable(),
  released_slot: z.object({ fixture_id: Uuid }).nullable(),
});
export type PatchDoubleElimStageResult = z.infer<typeof PatchDoubleElimStageResult>;

export const PatchSwissStageResult = z.object({
  rounds: z.number().int(),
  chess: z.boolean(),
  /** The count against the field its next Pair seats (rulebook §3.1/§3.2); null when `rounds` was not sent or there is
   *  no pairable field yet. Above the hard maximum the PATCH is refused instead (SWISS_ROUNDS_ABOVE_MAX). */
  swiss_rounds: z
    .object({
      verdict: z.enum(["ok", "warn"]),
      recommended: z.number().int(),
      safeMax: z.number().int(),
      hardMax: z.number().int(),
    })
    .nullable(),
  /** Shells deleted for removed rounds (`slots_freed`: how many of them held a laid-out slot) and minted for added ones. */
  shells: z.object({
    added: z.number().int(),
    removed: z.number().int(),
    slots_freed: z.number().int(),
  }),
});

/** POST /stages/{id}/swiss/add-round (W3 T12, X-SW-17) — the new round count and the shells minted for it. */
export const AddSwissRoundResult = z.object({
  rounds: z.number().int(),
  shells_added: z.number().int(),
});

/** POST /stages/{id}/swiss/finish (W3 T13, X-SW-26) — the round whose standings became final, the rows past it deleted
 *  (and how many held a laid-out slot), and the stage's completion (`completeStage`'s own answer). */
export const FinishSwissResult = z.object({
  finished_after: z.number().int(),
  shells_removed: z.number().int(),
  slots_freed: z.number().int(),
  completed: z.boolean(),
  events: z.array(z.record(z.string(), z.unknown())),
  qualified: z.object({ stage_id: Uuid, entrants: z.array(Uuid) }).optional(),
  next_stage_fixtures: z.number().int().optional(),
  division_completed: z.boolean().optional(),
  seed_proposal: z.object({ id: Uuid, status: z.string() }).optional(),
});

/** GET /stages/{id}/swiss-cut (W3 T17, RB3-19, X-SW-25) — who a correction moved across a completed Swiss's cut after its
 *  knockout began. `drift` is null when nothing moved (or there is nothing to compare: a running Swiss, an unseated or
 *  unbegun bracket). `out` held a seat in the bracket and would not make today's cut; `in` would and holds none — entrant
 *  ids, in table order. The bracket itself never moves. */
export const SwissCutDriftResult = z.object({
  drift: z.object({ out: z.array(Uuid), in: z.array(Uuid) }).nullable(),
});

/** POST /stages/{id}/open-round (T19, D12) — the organiser opens one round
 *  of an online-play stage: stamps it and invites its players. `pay` (Online Chess credits §7.6 "Pay and open"): the receipt the
 *  organiser confirmed when the first open answered 402 ONLINE_CHESS_UNPAID - the pay door's own body, paid on the open's
 *  transaction. */
export const OpenRoundInput = z.object({ roundNo: z.number().int().positive(), pay: OnlinePackagePayInput.optional() }).strict();
export type OpenRoundInput = z.infer<typeof OpenRoundInput>;

export const OpenRoundSkip = z.object({ fixtureId: Uuid, reason: z.enum(OPEN_ROUND_SKIP_REASONS) });

/** `invited` counts SEATS whose invite the mail provider accepted (two per
 *  board), never boards; `retrying` counts the seats whose invite is queued and still being tried. Every refusal wrote nothing. */
/** What the `pay` sent with an Open press did (Online Chess credits, pay-and-open). Null on the answer when no `pay` was sent.
 *  `applied` false: the `pay` moved nothing (the package was frozen, or already paid at that size and camera state) and `credits`
 *  is 0. `credits`: what the press took (> 0) or gave back (< 0, a move down). `size`: the package size after the press.
 *  `capacityLoweredTo`: the size, when the payment lowered a stored registration capacity above it to it. */
export const OpenRoundPayment = z.object({
  applied: z.boolean(),
  credits: z.number().int(),
  size: z.number().int(),
  capacityLoweredTo: z.number().int().nullable(),
});

export const OpenRoundResult = z.union([
  z.object({
    opened: z.literal(true), invited: z.number().int(), retrying: z.number().int(), skipped: z.array(OpenRoundSkip),
    payment: OpenRoundPayment.nullable(),
  }),
  z.object({ opened: z.literal(false), reason: z.literal("already_open"), skipped: z.array(OpenRoundSkip) }),
  z.object({ opened: z.literal(false), reason: z.enum(OPEN_ROUND_REFUSALS) }),
]);

/** GET /stages/{id}/open-round: which round's invites. A query value is a string, so the number is coerced. */
export const InviteProgressQuery = z.object({ roundNo: z.coerce.number().int().positive() });

/** How far the newest press of a round's invites has got, with any earlier one it overtook (lib/invite-progress.ts says what each field means). Counts are PLAYERS, by the
 *  newest email of each: `sent + failed + left = total`. `pressedAt` null: no press is on file, and every count is 0. */
export const InviteProgressOut = z.object({
  pressedAt: z.iso.datetime({ offset: true }).nullable(),
  ageMs: z.number().int(),
  opening: z.boolean(),
  total: z.number().int(),
  sent: z.number().int(),
  failed: z.number().int(),
  left: z.number().int(),
  msLeft: z.number().int().nullable(),
  dailyLimit: z.boolean(),
  delayed: z.boolean(),
  groups: z.array(z.object({
    fromBoard: z.number().int(),
    toBoard: z.number().int(),
    total: z.number().int(),
    sent: z.number().int(),
    state: z.enum(INVITE_GROUP_STATES),
    opensAt: z.iso.datetime({ offset: true }),
    closesAt: z.iso.datetime({ offset: true }),
    here: z.number().int(),
    players: z.number().int(),
  })),
  problems: z.array(z.object({
    kind: z.enum(INVITE_PROBLEM_KINDS),
    fixtureId: Uuid,
    boardNo: z.number().int(),
    player: z.string().nullable(),
    closesAt: z.iso.datetime({ offset: true }),
  })),
});

/** POST /fixtures/{id}/external-play/extend-checkin (spec §3.2.2) - the arbiter adds time to ONE board's check-in. No body. */
export const CheckinExtendBoardOut = z.object({
  fixtureId: Uuid,
  /** Presses made on this board, this one included. */
  extensions: z.number().int(),
  extensionsLeft: z.number().int(),
  /** Minutes this press added. */
  addedMinutes: z.number().int(),
  /** The board's new deadline. */
  deadlineAt: isoInstant({ offset: true }),
});

/** POST /stages/{id}/extend-checkin (spec §3.2.2) - the same press on every board of an opened round whose check-in is open now. */
export const ExtendRoundCheckinInput = z.object({ roundNo: z.number().int().positive() }).strict();
export type ExtendRoundCheckinInput = z.infer<typeof ExtendRoundCheckinInput>;
export const CheckinExtendRoundOut = z.object({
  extended: z.number().int(),
  skipped: z.object({ closed: z.number().int(), gameStarted: z.number().int(), capReached: z.number().int() }),
  notOpenYet: z.number().int(),
  ownBoards: z.number().int(),
  failed: z.number().int(),
  addedMinutes: z.number().int(),
});

export const CompleteResult = z.object({
  completed: z.boolean(),
  events: z.array(z.record(z.string(), z.unknown())),
  /** Set when completion resolved the next stage's progression rules. */
  qualified: z.object({ stage_id: Uuid, entrants: z.array(Uuid) }).optional(),
  /** W5 T17 (X-BD-4): present, and true, only on a Complete of a stage that was ALREADY complete (with `completed: false`:
   *  this call completed nothing). Such a call is a no-op: no proposal computed or staled, nothing drawn, nothing published. */
  already_complete: z.boolean().optional(),
  /** The next stage's draft seed proposal: computed by the completion that has just committed, or - on an
   *  `already_complete` answer - the existing draft, `null` when the latest proposal is confirmed or stale, or none. */
  seed_proposal: z.object({ id: Uuid, status: z.string() }).nullable().optional(),
});
