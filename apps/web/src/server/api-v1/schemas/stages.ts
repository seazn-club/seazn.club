// /api/v1 contracts — stages: take/progression rules (+ engine twins), stage config, court tags, stage and fixture rules, table-stage rules, standings, templates.
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`, types come in through `import type`.
import { z } from "zod";
import { isoInstant } from "../../../lib/iso-instant.ts";
// Type-only (erased under strip-types, so openapi-gen.ts still loads this
// file bare): the TakeRuleSchema tie below compares against it.
import type { OutcomeKey, TableRulesSource, TakeRule, TieBreakNote } from "@seazn/engine/competition";
import type { PartialScheduleKey, TiebreakerKey } from "@seazn/engine/sport";
// W2c Task 13: a stage's own points ARE the engine's PointsRule (the owner of the shape), reused rather than restated —
// `@seazn/engine/competition` loads bare under strip-types, as `@seazn/engine/core` does above.
import { PointsRule } from "@seazn/engine/competition";
// W3 T18 (RB3-7(c)): the sentence a requested half/zero bye is refused with — the table's own constant (client-safe and
// strip-types-safe: its only import is `import type`), so this schema, `http.ts`'s reader and the table row say one thing.
import { SWISS_REQUESTED_BYES_DEFERRED_MESSAGE } from "../../../lib/swiss-refusals.ts";
// W4 T7 (RB4-D9, X-SD-10): the same pattern for a country-separation request — the knockout table owns the sentence.
import { COUNTRY_SEPARATION_NOT_OFFERED_MESSAGE } from "../../../lib/knockout-refusals.ts";
// Match Day D1: the format fields' bounds, shared with the division builder and the Format dialog (FMT5). Import-free,
// so the standalone generator loads it like the files above.
import { FORMAT_BOUNDS, POOL_COUNT_MAX } from "../../../lib/format-bounds.ts";
import { ADJUST_DELTA_MAX } from "../../../lib/points-adjustment-offer.ts";
// Online knockout extra games: the setting's own values. Import-free, so it loads bare like the files above.
import { EXTRA_GAMES_SETTINGS } from "../../../lib/extra-games.ts";
import { DEPARTED_STATUS_KEYS } from "../../../lib/departed-status-keys.ts";
// W7a app PR B Task 7 (RB7-E3, E8): an americano's court count and rounds refused by name at create - import-free, so it loads bare.
import { AMERICANO_COURTS_INVALID_EN, AMERICANO_MAX_COURTS, AMERICANO_NEEDS_COURT_EN, AMERICANO_ROUNDS, AMERICANO_ROUNDS_INVALID_EN } from "../../../lib/americano-setup-refusals.ts";
// W2c Task 13b finish-up (R-13b-1) — the deciders a stage config refuses at its top level, the engine's own set (shared
// with the create door). RELATIVE with `.ts`; the module's only imports are the bare engine packages, which load under
// strip-types as the engine imports above do.
import { TOP_LEVEL_STAGE_DECIDERS } from "../../../lib/top-level-stage-deciders.ts";
import { AMERICANO_ROUND_MINUTES_REQUIRED_EN, ROUND_MINUTES } from "../../../lib/round-minutes.ts";
import { LADDER_SETTINGS, ladderSettingBounds, type LadderSettingKey } from "../../../lib/ladder/settings.ts";
import { unionArm } from "../../../lib/union-arm.ts";
import { Uuid, StageKind, RequiredCourtTags, VenueId, CourtId, Visibility, Slug, TiebreakerKeyS } from "./common.ts";
import { checkDateOrder, PublicQuotaDegraded } from "./competitions.ts";

// ---------------------------------------------------------------------------
// Stages
// ---------------------------------------------------------------------------

// F2 (unified progression field) — one ProgressionSchema replaces the two
// prior vocabularies: QualificationSpecSchema (topN | bestOfRank |
// losersOfRound | take/picks | combine, auto-seed-on-complete only) and
// StageSeedingSchema (rankRange | topNPerGroup | bestNth, source/take/
// placement/map, TBD-at-setup + propose/confirm). Mirrors the plain-TS shape
// in @seazn/engine/competition (TakeRule/ProgressionSource/SeededMapEntry)
// field-for-field — usecases import THOSE types, not these zod schemas, so a
// shape drift here would 400 at the edge. TakeRule is no longer kept in step
// by hand: the compile-time tie under TakeRuleSchema fails tsc on a drift in
// either direction (ruling 55, CL-R2).
//
// Collapse (owner ruling 4, F2 plan Decision 2): `rankRange` survives `topN`
// (topN:n IS rankRange{from:1,to:n}); `bestNth` survives `bestOfRank`,
// absorbing its `normaliseUnequalPools` field (Decision 2b — the merged rule
// still refuses unequal pool sizes by default; setting the flag silences the
// refusal, carried forward as a documented, production-unreachable gap, not
// newly closed here). `picks`/`roundLosers` are qualification's
// TakePicks/RoundLosers, unchanged in meaning, given the kind-tagged shape
// the rest of this union already uses. `take[].pool` / `picks[].pool` match
// the pool KEY ("A"); the display name ("Pool A") is also accepted — the
// engine normalises.
const PoolRankPickS = z.object({ pool: z.string().min(1), rank: z.number().int().min(1) }).strict();
const RankRangeTakeS = z
  .object({ kind: z.literal("rankRange"), from: z.number().int().min(1), to: z.number().int().min(1) })
  .strict()
  .refine((t) => t.to >= t.from, { message: "rankRange: to must be >= from", path: ["to"] });
const TopNPerGroupTakeS = z.object({ kind: z.literal("topNPerGroup"), n: z.number().int().min(1).max(16) }).strict();
const BestNthTakeS = z
  .object({
    kind: z.literal("bestNth"),
    nth: z.number().int().min(1),
    count: z.number().int().min(1),
    normaliseUnequalPools: z.boolean().optional(),
  })
  .strict();
const PicksTakeS = z.object({ kind: z.literal("picks"), picks: z.array(PoolRankPickS).min(1) }).strict();
// L3/#414 — losers of a completed bracket round (KO->plate, qualifying-KO
// wildcards). `round` is a bracket-wiring label, never an arithmetic
// quantity (rounds number sparsely — see progression.ts's roundLosers).
// `count` is REQUIRED, mirroring the engine exactly: `progressionSize` reads
// `roundLosers.count` unconditionally, so an optional count here would let a
// malformed spec 400 loudly at create time only to 500 later, deep inside a
// read path that must never throw.
const RoundLosersTakeS = z
  .object({ kind: z.literal("roundLosers"), round: z.number().int().min(1), count: z.number().int().min(1) })
  .strict();
// X-PL-6 — the plate takes EVERY first-match loser: no count, no round (the engine reads neither). `.strict()` so a
// stray `count: 4` is refused rather than silently becoming the old "Top N" cut (PL-1).
const FirstLossesTakeS = z.object({ kind: z.literal("firstLosses") }).strict();
export const TakeRuleSchema = z.union([
  RankRangeTakeS,
  TopNPerGroupTakeS,
  BestNthTakeS,
  PicksTakeS,
  RoundLosersTakeS,
  FirstLossesTakeS,
]);

// The single-source tie (ruling 55, CL-R2): what this schema parses and the
// engine's TakeRule must be assignable BOTH ways. One direction alone is not
// enough — wire→engine fails only for a schema that is too LOOSE (a wider
// field, an extra kind); engine→wire fails only for one that is too STRICT
// (a missing kind, a required field the engine has as optional).
//
// Compared twice. (1) Deep-readonly on both sides, because zod infers
// mutable arrays where the engine declares `readonly PoolRankPick[]` —
// mutability is not a wire property. (2) Additionally with every optional
// made required, because plain assignability cannot see an OPTIONAL field
// that exists on one side only (`normaliseUnequalPools` dropped from the
// schema would pass (1) in both directions).
//
// Value-level rules (min/max/int, .strict(), the rankRange refine) are
// runtime and invisible here; __tests__/take-rule-schema.test.ts parses every
// shipped template's take rules through this schema for that half.
type WireDeepReadonly<T> = T extends readonly (infer E)[]
  ? readonly WireDeepReadonly<E>[]
  : T extends object
    ? { readonly [K in keyof T]: WireDeepReadonly<T[K]> }
    : T;
type WireDeepRequired<T> = T extends readonly (infer E)[]
  ? readonly WireDeepRequired<E>[]
  : T extends object
    ? { readonly [K in keyof T]-?: WireDeepRequired<Exclude<T[K], undefined>> }
    : T;
type MutuallyAssignable<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type AssertTrue<T extends true> = T;
type TakeRuleWire = z.infer<typeof TakeRuleSchema>;
export type TakeRuleSchemaMatchesEngine = AssertTrue<
  MutuallyAssignable<WireDeepReadonly<TakeRuleWire>, WireDeepReadonly<TakeRule>>
>;
export type TakeRuleSchemaMatchesEngineFields = AssertTrue<
  MutuallyAssignable<WireDeepRequired<TakeRuleWire>, WireDeepRequired<TakeRule>>
>;

// W2d (m8): the API's tie-break vocabularies are the engine's declared ones, exactly — a key or note added to the
// engine's `TiebreakerKey`, `PartialScheduleKey` or `TieBreakNote` that the wire cannot name fails `tsc`. It binds the
// declarations, not each writer: a standings row's `tieBreak.key` is typed `string` in the engine (`markTieBreak`).
export type TiebreakerKeySchemaMatchesEngine = AssertTrue<MutuallyAssignable<z.infer<typeof TiebreakerKeyS>, TiebreakerKey>>;
export type TieBreakKeySchemaMatchesEngine = AssertTrue<MutuallyAssignable<z.infer<typeof TieBreakKeyS>, PartialScheduleKey>>;
export type TieBreakNoteSchemaMatchesEngine = AssertTrue<MutuallyAssignable<z.infer<typeof TieBreakNoteS>, TieBreakNote>>;
export type TableRulesSourceSchemaMatchesEngine = AssertTrue<MutuallyAssignable<z.infer<typeof TableRulesSourceS>, TableRulesSource>>;
export type OutcomeKeySchemaMatchesEngine = AssertTrue<
  MutuallyAssignable<(typeof FIXED_OUTCOME_KEYS)[number], Exclude<OutcomeKey, `set:${number}-${number}`>>
>;

const SeededMapEntryS = z.object({ slot: z.string().min(1).max(20), source: z.string().min(1).max(40) }).strict();

const ProgressionSourceS = z
  .object({
    stage: z.union([z.literal("previous"), z.object({ stageId: Uuid }).strict()]),
    take: z.array(TakeRuleSchema).min(1).max(8),
  })
  .strict();

// Decision 1 (F2 plan) — `timing` is the axis the design doc's own proposed
// shape omitted: whether this stage's fixtures appear at setup, as TBD
// placeholders (old `.seeding`), or only once every source stage completes
// (old `.qualification`). Required, no default — ruling 5's "strict
// constraints from day one, no permissive interim state". Multi-source
// `sources[]` (new capability — Finding 1: it never actually worked
// server-side before F2) is enforced for dedupe at RESOLUTION time
// (resolveProgression), not at parse time — two sources are both
// independently well-formed here even if they could later name the same
// entrant.
export const ProgressionSchema = z
  .object({
    sources: z.array(ProgressionSourceS).min(1).max(8),
    placement: z.enum(["seeded_map", "snake", "rank_order"]),
    map: z.array(SeededMapEntryS).max(64).optional(),
    timing: z.enum(["setup", "on_complete"]),
    // Carry prior points/metrics into the qualified stage's opening
    // standings (Jul3/05 §3) — like `timing`, an apps/web/DB-orchestration
    // concept the engine's pure ProgressionSpec has no notion of (take-rule
    // expansion/placement/resolution math never reads it). Restored from
    // the old QualificationSpec.carry: this plan's own grounding said no
    // shipped writer sets it (true for format-templates.ts/the catalogue),
    // but custom-points.test.ts exercises it end to end against a
    // hand-built stage graph, and it backs a MARKETED entitlement
    // (standings.carry_over — feature-copy.ts's paywall copy,
    // pricing.matrix.standings.carry_over in all 4 marketing dictionaries;
    // free on every plan since V471). Deleting it would silently break an
    // advertised feature.
    // Accepted on BOTH timings as of F6. Applied in seedNextStage for
    // `on_complete` and in confirmSeedProposal for `setup`. computeSeedProposal
    // refuses a non-real source at propose time (HttpError 422
    // SEEDING_CARRY_SOURCE_INVALID); confirm re-checks the same belt before
    // writing `carry_deltas` + one `standings_carried` event.
    // A refine here used to reject the pair outright, because carry was
    // read only under `on_complete` and the entitlement gate
    // (`progression?.carry`, timing-agnostic) would otherwise have charged
    // the org's `standings.carry_over` for a silent no-op.
    carry: z.enum(["none", "points", "full"]).optional(),
  })
  .strict()
  .refine((s) => s.placement !== "seeded_map" || (s.map !== undefined && s.map.length > 0), {
    message: "seeded_map placement needs a non-empty map",
    path: ["map"],
  });
export type ProgressionInput = z.infer<typeof ProgressionSchema>;

/**
 * A stage's `config`, with the KEY SET closed.
 *
 * `CreateStage` below has been `.strict()` since F2 Task 5, but `config` was
 * `z.record(z.string(), z.unknown())` — so the very bug that strictness was
 * added to stop survived one level down. A misspelled `byes`, `slotOrder` or
 * `legs` inside `config` parsed fine, was stored, was never read by anything,
 * and the product then seeded its own draw and returned 201. No error, no log.
 * The organiser sees a draw they did not ask for and has nothing to go on.
 *
 * Two deliberate halves:
 *
 * KEYS are closed. That is the defect, and only `.strictObject` fixes it.
 * Every key below has a real reader; omitting one would make it permanently
 * unreachable, because `CreateStage` is the ONLY client write path (there is
 * no PatchStage/UpdateStage) and the server's own later writes —
 * `config.ladder_order` at `usecases/ladder/` (a client's is refused), and `qualified` /
 * `cross_feeds` / `rank_overrides` / `carry_deltas` / `rngSeed` — round-trip
 * through rows this schema has to be a superset of. The list was derived by
 * enumerating every reader and every writer, not typed from memory.
 *
 * VALUES are typed only where THIS file is the authority. `points` belongs to
 * the engine's `PointsRule`, `rules` to each sport module's `configSchema`
 * (`packages/engine/src/sport/module.ts`), and `cross_feeds` /
 * `placements` / `rank_overrides` / `carry_deltas` to the usecases that read
 * them. Restating those shapes here would create a second copy of a fact that
 * already has an owner — which is exactly how two shapes of one fact drift
 * apart, and exactly why `tools/bench/lib/pack-schema.ts:456` deliberately
 * declined to copy this vocabulary. `z.unknown()` means "this key is real,
 * its shape is someone else's to enforce".
 *
 * Net effect for the bench: a pack no longer needs its own copy of this
 * vocabulary to catch a typo, because the product now rejects one at the
 * door — which is the guarantee `pack-schema.ts` wanted and could not give
 * itself.
 */
/** The refusal a top-level stage decider gets (W2c Task 12): the key moved, it is not a typo. */
export const STAGE_DECIDER_MOVED = "moved to config.rules: a stage's deciders are its match rules";

/** W2c Task 13b finish-up (R-13b-1; D3, greenfield: no shim): every whole decider any sport declares is refused at the
 *  top level of a stage's config LOUDLY, saying where it went (`http.ts` turns the message into a named 400), rather than
 *  as an unrecognised key a client would read as a typo. The set is the create door's own (`lib/top-level-stage-
 *  deciders.ts`, from the engine's declarations), so a decider a sport adds is refused here the day it is declared.
 *  Spread FIRST in each shape: a real config key of a decider's name would then win the shape, and the guard in
 *  usecases/__tests__/stage-defaults.test.ts would see a decider that is not refused. The cast names only the two keys
 *  the type has always carried (the rest are `never` too, so the inferred types lose nothing a client could send). */
const TOP_LEVEL_DECIDER_REFUSALS = Object.fromEntries(
  TOP_LEVEL_STAGE_DECIDERS.map((key) => [key, z.never({ error: STAGE_DECIDER_MOVED }).optional()]),
) as Record<"shootout" | "extraTime", z.ZodOptional<z.ZodNever>>;

/** The refusal a client's `ladder_order` gets: the key is real and is not theirs to set. */
export const LADDER_ORDER_NOT_SETTABLE = "set by the server: a ladder starts in the order of its seeds, and its results move it";

/** The refusal a client's `ladder_away` gets: who is Away is switched at its own address, which cancels their open challenges with it. */
export const LADDER_AWAY_NOT_SETTABLE = "set by the server: POST /stages/{id}/ladder/away marks a player Away, or back";

/** The refusal of a value a ladder's limit cannot have (`http.ts` turns it into a 400 that names the limit). */
export const ladderSettingRefusal = (key: LadderSettingKey): string => `must be ${ladderSettingBounds(key)}`;

const ladderSetting = (key: LadderSettingKey, what: string) => {
  const { min, max, default: byDefault } = LADDER_SETTINGS[key];
  const error = ladderSettingRefusal(key);
  return z.number({ error }).int({ error }).min(min, { error }).max(max, { error }).optional()
    .meta({ description: `Ladder: ${what}. Must be ${ladderSettingBounds(key)}; not set, it is ${byDefault}. Locked at the ladder's first challenge (409 LADDER_SETTINGS_LOCKED).` });
};
/** W7b (RB7-D14 to D18, D21): a ladder's challenge limits, as `StageConfig` stores them and `PatchLadderStage` changes them. */
export const LADDER_SETTING_FIELDS = {
  challengeRange: ladderSetting("challengeRange", "how many places up a challenge reaches, counting only players still in the field"),
  maxOpenSent: ladderSetting("maxOpenSent", "how many open challenges a player may have sent"),
  maxOpenReceived: ladderSetting("maxOpenReceived", "how many open challenges a player may have received"),
  replyDays: ladderSetting("replyDays", "how many days the player challenged has to reply"),
  playDays: ladderSetting("playDays", "how many days the two players have to play once the challenge is accepted"),
  rematchCooldownDays: ladderSetting("rematchCooldownDays", "how many days the same two players wait after a result before they can meet again (0 is no wait)"),
};

export const StageConfig = z
  .strictObject({
    ...TOP_LEVEL_DECIDER_REFUSALS,
    // League / group shape.
    // Floor from FORMAT_BOUNDS (Match Day D1). The ceiling stays 8 on the server, the generator's own clamp (usecases/stages/,
    // "Jul3/08 §2: legs > 2 allowed"), by owner ruling Option A (2026-11-01) and RB5-G1: the builder offers 1-2 only
    // (LegsChoice). The three-leg format itself is gone (ruling 287: a league with legs 3 has no template of its own and
    // reads back as a league), but the legs VALUE is not: the door must not refuse a count a stored division already holds.
    legs: z.number().int().min(FORMAT_BOUNDS.legs.min).max(8).optional(),
    // W5 stress fix F7: one pool per key letter A-Z (`POOL_COUNT_MAX`). The ceiling is NOT this schema's: a whole count past it is
    // a well-formed request the product refuses, by name (RR_TOO_MANY_POOLS, 422), in the stage writers' shared gate
    // (usecases/stages/stage-graph.ts `assertStageBatchGates`) - so the ZodError branch keeps answering 400 only (the matrix
    // harness's `zodBranchFlaws` pin).
    pools: z.strictObject({ count: z.number().int().min(1).meta({ description: `One pool per key letter, A to Z: at most ${POOL_COUNT_MAX}. Past it the write is refused 422 RR_TOO_MANY_POOLS.` }) }).optional(),
    // Knockout shape. `byes` are entrant ids; `slotOrder` is a draw order with
    // `null` for an empty slot — the two fields §18.2 was raised about.
    // RB6-M4: a double elimination plays no third-place match (3rd is the losers-bracket final's loser), so a write that names the key on one - either
    // value - is refused by name in the stage writers' shared gate (DE_THIRD_PLACE_NOT_OFFERED, 422), like the two keys below.
    thirdPlace: z.boolean().optional().meta({ description: "Knockout only: whether the stage plays a third-place match. Not offered on a double elimination, whatever the value: the write is refused 422 DE_THIRD_PLACE_NOT_OFFERED." }),
    // RB4-D6: API-only, a knockout's override. A double elimination reads neither (its winners' bracket is drawn by the seeds and the stage's own
    // draw seed), so a write that names either on one is refused by name in the stage writers' shared gate (DE_DRAW_OVERRIDE_NOT_OFFERED, 422).
    byes: z.array(z.string()).optional().meta({ description: "Knockout only: the entrant ids that take the byes. Not offered on a double elimination: the write is refused 422 DE_DRAW_OVERRIDE_NOT_OFFERED." }),
    slotOrder: z.array(z.number().int().nullable()).optional().meta({ description: "Knockout only: an explicit slot map (seed numbers, `null` for an empty slot) that overrides the draw. Not offered on a double elimination: the write is refused 422 DE_DRAW_OVERRIDE_NOT_OFFERED." }),
    // W6 app PR B Task 9 (X-DE-9, ruling 293): a double elimination's grand-final reset. A NEW stage created with no `bracketReset` is stored
    // `true` ("Reset if needed"); `false` is "Single match". Stages stored before that default carry no key and stay a single match.
    bracketReset: z.boolean().optional().meta({ description: "Double elimination only: whether a second grand final (the reset) is played when the losers' champion wins the first. A double elimination created with no value is stored `true` (\"Reset if needed\"); `false` is \"Single match\" (whoever wins the grand final is champion). A stage stored before this default has no value and stays a single match. Change it later with `PATCH /stages/{id}` `{ \"bracketReset\": boolean }`, until the first grand final has a result." }),
    // Online knockout extra games (owner, 2026-12-22): written `two` at create (`usecases/stage-defaults.ts`), changed by the stage's rules PUT.
    extraGames: z.enum(EXTRA_GAMES_SETTINGS).optional().meta({ description: "Online chess only, on a stage that needs a winner (`knockout`, `double_elim`, `page_playoff`, `stepladder`): the games played on Lichess after a draw. `two` is a 5+3 game, then a 3+2 game if that one is drawn too; `one` is a 3+2 game; `none` leaves the pick to the organiser. Such a stage created with no value is stored `two`. On any other stage it is refused 400 RULE_NOT_SETTABLE (`field`). A stage stored before the setting has no value, and the organiser picks. Change it later with `PUT /stages/{id}/rules`, until the stage's first round is opened or its first match starts (409 STAGE_FORMAT_LOCKED after that)." }),
    // W4 T7 (RB4-D9, X-SD-10): country separation is not offered — Seazn holds no country for a player or a team — so the
    // one key a client would reach for refuses by NAME (`http.ts` answers 400 COUNTRY_SEPARATION_NOT_OFFERED). Any value
    // fails: the key accepts nothing. Club separation (RB4-D7/D8) is deferred (ruling 272) and has no key at all.
    countrySeparation: z.never({ error: COUNTRY_SEPARATION_NOT_OFFERED_MESSAGE }).optional(),
    // Americano / Mexicano.
    mode: z.enum(["americano", "mexicano"]).optional(),
    // W7a app PR B Task 7 (RB7-E3): fewer than one court is refused by NAME (`http.ts` reads this sentence as 422 AMERICANO_NEEDS_COURT).
    // App PR B Task 10 fix round 1 (I-3): at most AMERICANO_MAX_COURTS (⌊32 players ÷ 4⌋) - the PATCH door's bound too.
    courtCount: z.number().int().min(1, { error: AMERICANO_NEEDS_COURT_EN }).max(AMERICANO_MAX_COURTS, { error: AMERICANO_COURTS_INVALID_EN }).optional()
      .meta({ description: `Americano / mexicano: the courts in play, a whole number from 1 to ${AMERICANO_MAX_COURTS}. Fewer is refused 422 AMERICANO_NEEDS_COURT, more 422 AMERICANO_COURTS_INVALID.` }),
    // W7a Task 6 (RB7-B4, RB7-T1): the session settings. A new americano or mexicano stage created with none is stored `byeCredit: "average"`,
    // `matchLength: "game_out"` (`usecases/stage-defaults.ts`); a stage stored before that reads the same defaults (`lib/americano-settings.ts`).
    // App PR B Task 9: `timed` needs its round length (`roundMinutes`, here or already stored on the slot), else 422
    // AMERICANO_ROUND_MINUTES_REQUIRED at every door. Changed later with `PATCH /stages/{id}`.
    byeCredit: z.enum(["average", "none"]).optional().meta({ description: "Americano / mexicano: what a player who sits a round out is credited — `average` (their own average points per game, the default) or `none`. Locked once a fixture of the stage starts." }),
    matchLength: z.enum(["game_out", "timed"]).optional().meta({ description: "Americano / mexicano: the round format — `game_out` (each match is played out, the default) or `timed` (each match ends at its target or when the scorer calls Time, whichever comes first; needs `roundMinutes`, else 422 AMERICANO_ROUND_MINUTES_REQUIRED). Locked once a fixture of the stage starts (its first event)." }),
    roundMinutes: z.number().int().min(ROUND_MINUTES.min, { error: AMERICANO_ROUND_MINUTES_REQUIRED_EN }).max(ROUND_MINUTES.max, { error: AMERICANO_ROUND_MINUTES_REQUIRED_EN }).optional().meta({ description: "Americano / mexicano: a timed round's length in minutes (5-120), shown to the scorer (no clock ends a match). Required with `matchLength: \"timed\"`; read only then. Out of 5-120 is refused 422 AMERICANO_ROUND_MINUTES_REQUIRED `{min, max}`." }),
    // Swiss (also `rounds`). Floor from FORMAT_BOUNDS (Match Day D1); no ceiling here, because Americano's `rounds`
    // is this same key and is not bounded by the Swiss rounds field. W7a app PR B Task 7 (RB7-E8): on an americano stage a count under one
    // is refused by NAME too (`CreateStage`'s check below, 422 AMERICANO_ROUNDS_INVALID); a Swiss keeps the plain floor.
    rounds: z.number().int().min(FORMAT_BOUNDS.swissRounds.min).optional()
      .meta({ description: "Swiss: the rounds (at least 1). Americano: the rotation's rounds, a whole number from 1 to 60 - any other is refused 422 AMERICANO_ROUNDS_INVALID `{min, max}`." }),
    // P1 G3 (#76): set by the "Swiss" template. While the stage has no match, `rounds` is a placeholder: the first draw stores
    // the default for its field and keeps the flag (an Undo back to no matches recomputes); saving a number ends it.
    roundsAuto: z.boolean().optional().meta({ description: "Swiss: the round count follows the number of players. While the stage has no matches, `rounds` is a placeholder and the first draw stores the default for the field; changing the count with `PATCH /stages/{id}` stores `false`." }),
    chess: z.boolean().optional(),
    // W3 T18 (RB3-7(c), signed 252; X-SW-18): a requested half-point or zero-point bye is DEFERRED — no path, and the one
    // key a client would reach for refuses by name (`http.ts` answers 400 SWISS_REQUESTED_BYES_DEFERRED with the guidance).
    // Any value fails: the key accepts nothing, and the spec documents it as the never-schema it is.
    requestedByes: z.never({ error: SWISS_REQUESTED_BYES_DEFERRED_MESSAGE }).optional(),
    // Which pairing model the swiss generator uses. Mirrors the engine's
    // `SwissConstraints.pairing` (packages/engine/src/scheduling/swiss.ts) —
    // spelled out rather than imported because this file may not reach into
    // `@/` or the engine (see the import-boundary note at the top). OMITTED
    // is the fold default: every swiss stage that predates Swiss Playoff
    // carries no `pairing` key and must keep folding top-vs-bottom, so this
    // deliberately has NO `.default()`.
    pairing: z.enum(["fold", "rank_adjacent"]).optional(),
    // Ladder.
    ...LADDER_SETTING_FIELDS,
    // W7b T4: the cache of the ladder's log, written by the server alone (`usecases/ladder/`). One sent by a client would become the order
    // the ladder starts in, so the key accepts nothing.
    ladder_order: z.never({ error: LADDER_ORDER_NOT_SETTABLE }).optional(),
    ladder_away: z.never({ error: LADDER_AWAY_NOT_SETTABLE }).optional(),
    // Seeding / standings, any kind.
    qualified: z.array(z.string()).optional(),
    h2h_scope: z.literal("overall").optional(),
    rngSeed: z.number().optional(),
    // Shapes owned elsewhere — key allowed, value left to its own authority.
    points: z.unknown().optional(),
    carry_deltas: z.unknown().optional(),
    rank_overrides: z.unknown().optional(),
    // W5 T2 (FX-G21): who sits out which round of which leg - written by the server at every round-robin draw, read back through
    // the stage's own config (a replace round-trips it). `pool` is the pool's id (null for a league or a one-pool group); `entrant_id`
    // is an entrant's id, or the seat id (`slot:N`) of a setup stage drawn before its seeds are filled.
    round_byes: z
      .array(
        z
          .object({
            pool: z.string().nullable(),
            round_no: z.number().int().min(1),
            leg: z.number().int().min(1).max(8),
            entrant_id: z.string().min(1),
          })
          .strict(),
      )
      .optional(),
    cross_feeds: z.unknown().optional(),
    placements: z.unknown().optional(),
    // W2c Task 12 (D3): a stage's deciders are its match RULES, written at create as its kind's preset under
    // `config.rules`; one at the top level is refused by `TOP_LEVEL_DECIDER_REFUSALS`, spread at the head of this shape.
    /** Per-stage match rules (design 2026-09-17 §T3; W2c Task 12, SC-P8). Deliberately LOOSE here: which keys a stage
     *  may set, and their values, depend on the stage's sport, kind and variant, none of which this schema knows. A
     *  create lays this fragment over the stage kind's preset and validates it as `PUT /stages/{id}/rules` validates a
     *  save (`usecases/stage-defaults.ts`): the engine's per-sport, per-kind allowlist, then the merged parse with the
     *  division's config. A key sent as null removes that preset key (the stage inherits the division's value). */
    rules: z.record(z.string(), z.unknown()).nullish(),
  })
  .default({});

// F2 Task 5 — .strict(): before this, an unknown key (the old
// .qualification/.seeding shape, or any typo) parsed successfully with the
// key silently STRIPPED — stages-panel.tsx's live "Add stage" POST
// (qualification: {topN}) created a stage with progression: null, returned
// 201, and generated nobody. No error, no log, ever. Strict converts that
// whole class of bug from silent to loud: the same POST now 400s, naming the
// offending key (zod's unrecognized_keys issue). `config` carries the same
// guarantee one level down since 2026-09-10 — see StageConfig above.
const StageBody = z
  .object({
    seq: z.number().int().min(1),
    kind: StageKind,
    name: z.string().min(1).max(200),
    config: StageConfig,
    progression: ProgressionSchema.nullish(),
  })
  .strict();

export const CreateStage = StageBody
  // W7a app PR B Task 7 (RB7-E8), T15 F9: an americano's rounds under one or past `AMERICANO_ROUNDS.max`, refused by name (`http.ts`: 422 AMERICANO_ROUNDS_INVALID) - asked even when
  // the config's own floor already failed (`when`), so the named issue sits beside zod's and the reader finds it. `rounds` is the Swiss's key
  // too, so only the stage's kind can say which sentence is owed. `when` also hands the predicate a body that failed the type check, so it reads
  // through `?.`: a `null` stage is zod's own 400, never a TypeError.
  .refine((v) => !(v?.kind === "americano" && typeof v.config?.rounds === "number" && (v.config.rounds < AMERICANO_ROUNDS.min || v.config.rounds > AMERICANO_ROUNDS.max)), {
    error: AMERICANO_ROUNDS_INVALID_EN,
    path: ["config", "rounds"],
    when: () => true,
  });

/** POST /divisions/{id}/stages — the stage graph, one or many (doc 08 §3). */
export const CreateStages = z.union([unionArm(CreateStage), unionArm(z.array(CreateStage).min(1).max(20))]);

/** PUT /divisions/{id}/stages: the same graph, but for an americano's rounds past the cap (T15 fix round 2, B-5). A stage stored past it before
 *  the cap existed may be sent back as it stands, and only the stored stage can say so: `replaceStages` asks, and refuses any other with the
 *  same 422 AMERICANO_ROUNDS_INVALID. Under one is refused here, as at the create. */
const ReplaceStage = StageBody.refine((v) => !(v?.kind === "americano" && typeof v.config?.rounds === "number" && v.config.rounds < AMERICANO_ROUNDS.min), {
  error: AMERICANO_ROUNDS_INVALID_EN,
  path: ["config", "rounds"],
  when: () => true,
});
export const ReplaceStages = z.union([unionArm(ReplaceStage), unionArm(z.array(ReplaceStage).min(1).max(20))]);

/** POST /stages/{id}/fixtures — ad-hoc single fixture (PROMPT-66).
 *
 *  P9 pass 3c-2: this was the one writer the venues/courts cutover missed —
 *  it still took a free-text `venue`. Real venue/court by id now, same as
 *  `PatchFixture`. `.strict()` for the same reason that schema documents: a
 *  client still sending `venue` gets a loud 400 instead of a silent no-op. */
// ---------------------------------------------------------------------------
// #622 — stage- and round-scoped required court tags
// ---------------------------------------------------------------------------

/** A `roundRoleKey()` value from `@seazn/engine/competition` — `final`,
 *  `semi_final`, `quarter_final`, `round_of_16`, `losers_round_2`,
 *  `grand_final`, `rung_3`, `plain_round_4`, … The usecase re-validates with
 *  `isRoundRoleKey()`, which is the authoritative vocabulary; this pattern is
 *  the cheap shape gate in front of it, deliberately not a duplicate of the
 *  role list (a second copy would go stale the next time a stage format ships
 *  a new role). */
export const RoundRoleKey = z
  .string()
  .min(1)
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/, "not a round role key");

export const StageRoundCourtTags = z.object({
  round_role: RoundRoleKey,
  required_court_tags: RequiredCourtTags,
});

/** PUT semantics on `rounds`: whole-list replace, so an omitted round is
 *  DELETED. Omitting the KEY itself leaves the stage's round rules untouched —
 *  the two are different, which is why neither field has a default. */
export const PutStageCourtTags = z
  .object({
    required_court_tags: RequiredCourtTags,
    rounds: z.array(StageRoundCourtTags).max(64),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "empty patch");
export type PutStageCourtTags = z.infer<typeof PutStageCourtTags>;

export const StageCourtTags = z.object({
  stage_id: Uuid,
  required_court_tags: z.array(z.string()),
  rounds: z.array(StageRoundCourtTags),
  /** The roles this stage's fixtures currently occupy, in bracket order — a
   *  picker source, never a constraint on what may be written (a stage whose
   *  fixtures are not generated yet occupies none). */
  available_round_roles: z.array(z.string()),
});

/** Per-stage match-format override (design 2026-09-17 §T3; W2c Task 11). The
 *  fragment MERGES into what the stage carries: an omitted key is kept, a key
 *  sent as `null` is removed, and `rules: null` or `{}` clears the stage back to
 *  the division's format. Values are unconstrained HERE for the openapi-gen
 *  reason on `StageConfig.rules` above; `usecases/stage-rules.ts` enforces, for
 *  every sport, the engine's declared stage keys for the stage's kind and
 *  variant (400 UNKNOWN_RULE_KEY / RULE_NOT_SETTABLE), the merged-config parse
 *  (422 CONFIG_INVALID), the per-stage lock (409 STAGE_FORMAT_LOCKED) and an
 *  unstarted match's own format still fitting (409
 *  FIXTURE_OWN_FORMAT_NO_LONGER_FITS).
 *
 *  W2c Task 13 (ST-G8) and W2d Task 13: five arms, `rules`, `points`,
 *  `tiebreakers`, `crossGroupTiebreakers` and `extraGames` (an online
 *  knockout's, never null), each left as stored when omitted, at least one
 *  sent. `points` is the stage's own PointsRule (the
 *  engine's shape), written whole; `null` removes it. The key set is CLOSED: a
 *  misspelled arm was silently stripped before (and answered 200 having saved
 *  nothing), and a top-level decider is refused saying where it goes, as on
 *  `StageConfig`. */
export const PutStageRules = z
  .strictObject({
    ...TOP_LEVEL_DECIDER_REFUSALS,
    rules: z.record(z.string(), z.unknown()).nullable().optional(),
    points: PointsRule.nullable().optional(),
    /** W2d (spec §5.4, §5.5): the stage's own tie-break order, validated on the stage's kind (422 TIEBREAK_KEY_INVALID,
     *  `extra.refusals`); `null` clears it back to the division's order (else the sport's). */
    tiebreakers: z.array(TiebreakerKeyS).meta({ examples: [["points", "h2h_points", "diff", "for", "lots"]] }).nullable().optional(),
    /** W2d (spec §5.9): the stage's own cross-group order (entrants from different groups); `null` derives it again. */
    crossGroupTiebreakers: z.array(TiebreakerKeyS).meta({ examples: [["points", "diff", "for", "lots"]] }).nullable().optional(),
    /** The stage's extra games. Not nullable: "I decide" is the value `none`, and no save takes a stage back to before the setting. */
    extraGames: z.enum(EXTRA_GAMES_SETTINGS).optional().meta({ description: "Online chess only, on a stage that needs a winner (`knockout`, `double_elim`, `page_playoff`, `stepladder`): the games played on Lichess after a draw. `two` is a 5+3 game, then a 3+2 game if that one is drawn too; `one` is a 3+2 game; `none` leaves the pick to the organiser. On any other stage it is refused 400 RULE_NOT_SETTABLE (`field`). On an online stage a changed or new `rules.tiebreakRungs` is refused (400 RULE_NOT_SETTABLE, `reason: online_division`): this setting decides the games there." }),
  })
  .refine(
    (b) => b.rules !== undefined || b.points !== undefined || b.tiebreakers !== undefined || b.crossGroupTiebreakers !== undefined || b.extraGames !== undefined,
    "send `rules`, `points`, `tiebreakers`, `crossGroupTiebreakers`, `extraGames` or any of them together",
  );
export type PutStageRules = z.infer<typeof PutStageRules>;

export const StageRules = z.object({
  rules: z.record(z.string(), z.unknown()).nullable(),
  /** The stage's own points rule as stored, or null when it plays the division's points (W2c Task 13). */
  points: PointsRule.nullable(),
  /** W2d: the stage's own order as stored, or null when it ranks by the division's (else the sport's). */
  tiebreakers: z.array(TiebreakerKeyS).nullable(),
  /** W2d: the stage's own cross-group order as stored, or null when it is derived from the order (§5.9). */
  crossGroupTiebreakers: z.array(TiebreakerKeyS).nullable(),
  /** The stage's extra games as stored, or null: a stage that has no such setting, or one stored before it. */
  extraGames: z.enum(EXTRA_GAMES_SETTINGS).nullable(),
});

/** W2c (X-SR-2, X-SR-5) — one match's own format over its stage's. Values unconstrained HERE for the same openapi-gen
 *  reason as `PutStageRules`; `usecases/fixture-rules.ts` enforces the sport's declared keys (400 UNKNOWN_RULE_KEY),
 *  the match scope and its bounds (400 RULE_NOT_SETTABLE), the merged parse (422 CONFIG_INVALID), the finished lock
 *  (409 FIXTURE_FORMAT_LOCKED) and, for a started match, the fit with the recorded play (409 FORMAT_DOES_NOT_FIT_PLAY). */
export const PutFixtureRules = z.object({
  rules: z.record(z.string(), z.unknown()).nullable(),
});
export type PutFixtureRules = z.infer<typeof PutFixtureRules>;

export const FixtureRulesResult = z.object({
  fixtures: z.array(
    z.object({
      id: Uuid,
      /** The match had a frozen config: the write was a live correction. */
      started: z.boolean(),
      /** Bumped by a correction that changed the frozen config (and by a staff re-freeze) — an open pad compares it. */
      rules_version: z.number().int().min(0),
    }),
  ),
});

/** W2c Task 15 (X-SR-7, owner P-1) — the rules a match plays by NOW, as a scoring pad reloads them after a correction:
 *  the cfg the engine folds its ledger under, its rules version, and its rules line in the reader's language (the
 *  public line: format, how a tied match ends, a changed abandon policy; null when there is none to say for this sport or cfg). */
export const FixtureCurrentRules = z.object({
  cfg: z.unknown(),
  rules_version: z.number().int().min(0),
  format_line: z.string().nullable(),
});
export type FixtureCurrentRules = z.infer<typeof FixtureCurrentRules>;

/** `GET /api/v1/device-link` — the bootstrap a phone's Remote Scoring reads with its `dl_` link (capture design §7.1). The server
 *  usecase (`device-link-bootstrap.ts`) types the same shape; a seat with no entrant yet is null. */
const DeviceLinkSide = z.object({
  entrant_id: z.string(),
  name: z.string(),
  kind: z.string(),
  members: z.array(z.object({ person_id: z.string(), full_name: z.string() })),
  /** S2-5 design §10: each row carries the team sheet (slot, position, order, role(s), shirt number) beside `pair_order`. */
  lineup: z.array(
    z.object({
      person_id: z.string(),
      pair_order: z.number().int().nullable(),
      slot: z.enum(["starting", "bench"]),
      position_key: z.string().nullable(),
      order_no: z.number().int().nullable(),
      role: z.string().nullable(),
      roles: z.array(z.string()),
      squad_number: z.number().int().nullable(),
    }),
  ),
});
export const DeviceLinkBootstrap = z.object({
  fixture_id: z.string(),
  link_id: z.string(),
  sport_key: z.string(),
  module_version: z.string(),
  cfg: z.unknown(),
  rules_version: z.number().int().min(0),
  engine_epoch_required: z.number().int().min(1),
  /** The match is in a bracket that needs a winner (`needsAWinner`; a ladder is not one): no level result stands, whatever `cfg` allows. */
  needs_winner: z.boolean(),
  screen: z.enum(["view_only", "division_not_started", "waiting", "confirm", "pad"]),
  view_only_reason: z.string().nullable(),
  names: z.object({
    competition: z.string(),
    division: z.string().nullable(),
    round_label: z.string().nullable(),
    ref: z.string().nullable(),
  }),
  sides: z.object({ home: DeviceLinkSide.nullable(), away: DeviceLinkSide.nullable() }),
  state: z.object({ status: z.string(), last_seq: z.number().int().min(0) }),
});
export type DeviceLinkBootstrap = z.infer<typeof DeviceLinkBootstrap>;

/** `GET /api/v1/public/fixtures/{id}/realtime-token`. `url` and `apikey` are the public project URL and anon key (null where the
 *  deployment has none), so a phone configures its Realtime client from the server. */
export const RealtimeTokenOut = z.object({
  token: z.string(),
  channel: z.string(),
  url: z.string().nullable(),
  apikey: z.string().nullable(),
});
export type RealtimeTokenOut = z.infer<typeof RealtimeTokenOut>;

export const AddFixture = z
  .object({
    home_entrant_id: Uuid,
    away_entrant_id: Uuid,
    round_no: z.number().int().min(1).optional(),
    scheduled_at: isoInstant({ offset: true }).nullish(),
    venue_id: VenueId.nullish(),
    court_id: CourtId.nullish(),
  })
  .strict();
export type AddFixture = z.infer<typeof AddFixture>;
export type CreateStages = z.infer<typeof CreateStages>;

// F2 — READ-path shape (Task 6): the two old columns this response used to
// expose (qualification/seeding) were dropped by V374; API consumers now
// see the one unified field. Deliberately `z.record(...).nullable()`, not
// `ProgressionSchema.nullable()` — a response schema should not 400 a row
// this API itself wrote (defence-in-depth against a shape ProgressionSchema
// would reject slipping in through a future direct-SQL writer), matching
// this field's pre-F2 precedent (`qualification`/`seeding` were never
// validated on the way OUT either).
export const Stage = z.object({
  id: Uuid,
  division_id: Uuid,
  seq: z.number().int(),
  kind: StageKind,
  name: z.string(),
  config: z.record(z.string(), z.unknown()),
  progression: z.record(z.string(), z.unknown()).nullable(),
  status: z.enum(["pending", "active", "complete"]),
});

// ---------------------------------------------------------------------------
// W2d (spec §7, §10) — a table stage's rules as the loader reads them, and the
// standings rows they rank. Response shapes: documented, never parsed on the
// way out (a row this API wrote is never 400'd by its own reader).
// ---------------------------------------------------------------------------

/** The layer a stage's order or points came from (`TableRulesSource`): its own, its division's, its sport's, or — in a
 *  pin only — what the W2d migration found it ranking by. */
export const TableRulesSourceS = z.enum(["stage", "division", "sport", "migrated"]);

/** One outcome a stage can produce, as its points rule names it (`OutcomeKey`, spec §5.3): a win or loss per way it was
 *  decided, a loss not played, a level result, or a final set score `set:W-L`. */
const FIXED_OUTCOME_KEYS = [
  "win.regulation", "win.ot", "win.so", "loss.regulation", "loss.ot", "loss.so", "loss.unplayed", "draw", "tie", "noResult",
] as const;
export const OutcomeKeyS = z.union([z.enum(FIXED_OUTCOME_KEYS), z.string().regex(/^set:\d+-\d+$/)]);

/** GET /stages/{id} and GET /divisions/{id}/stages — the stage's table rules (spec §7): the order it ranks by, where the
 *  order came from and when the stage was pinned to it (the generate that activates a stage pins it; a pinned stage keeps
 *  its rules while the division's move, `stagesKeptPinned`), the sport's own default for the stage (the editor's Reset,
 *  PS-7b: never the winning order), the cross-group order (§5.9), the points with their source and pin, and every
 *  outcome those points range over (`reachableOutcomes`). */
export const StageTableRules = z.object({
  tiebreakers: z.object({
    keys: z.array(TiebreakerKeyS),
    source: TableRulesSourceS,
    /** When the stage was pinned to its rules (the DB's own stamp); null while it is not. */
    pinnedAt: z.string().nullable(),
    sportDefault: z.array(TiebreakerKeyS),
  }),
  crossGroup: z.object({ keys: z.array(TiebreakerKeyS) }),
  points: z.object({ rule: PointsRule, source: TableRulesSourceS, pinnedAt: z.string().nullable() }),
  reachableOutcomes: z.array(OutcomeKeyS),
});
export type StageTableRules = z.infer<typeof StageTableRules>;

/** A stage with its table rules: null where the stage's rules do not read (a build this server no longer carries, a
 *  cfg its sport cannot read) — the reader shows no order rather than a guessed one. */
export const StageWithTableRules = Stage.extend({ tableRules: StageTableRules.nullable() });

/** FMT5 — `PUT /divisions/{id}/stages?dry_run=1`: what the format change would clear (`FormatChangePreview`,
 *  lib/format-change.ts), every count read from the rows the delete takes. Also the `preview` of a FORMAT_CHANGE_CONFIRM /
 *  FORMAT_CHANGE_STALE refusal. */
export const FormatChangePreview = z.object({
  dry_run: z.literal(true),
  stages: z.array(z.object({ id: Uuid, name: z.string() })),
  fixtures: z.number().int(),
  slots: z.number().int(),
  courts: z.number().int(),
  officials: z.number().int(),
  lineups: z.number().int(),
  device_links: z.number().int(),
  calls: z.number().int(),
  voided_scores: z.number().int(),
  token: z.string().nullable(),
});

/** A tie-break reason on a standings row: a cascade key, or `fewest_played` (a partial schedule's step, IIHF RBG). */
export const TieBreakKeyS = z.enum([...TiebreakerKeyS.options, "fewest_played"]);
/** Why a conditional step left a residual tie unsplit (`TieBreakNote`, W2d §2.3). */
export const TieBreakNoteS = z.enum(["h2h_two_not_applicable", "h2h_incomplete"]);

/** One ranked row of a stage's table (engine `StandingsRow`). `metrics` is the sport's ledger; `won_ot`/`won_so`/
 *  `lost_ot`/`lost_so` (1, only when 1 for a match) count the wins and losses decided beyond regulation (spec §5.7).
 *  `tieBreak` names the step that split the row from the rows it was tied with (`drawnAt`: the date a stored lots draw
 *  was made, §5.8); `level` is true on every row of a table with no counted fixture, and `rank` is then null (D11 b). */
export const StandingsRow = z.object({
  entrantId: z.string(),
  played: z.number(),
  won: z.number(),
  drawn: z.number(),
  lost: z.number(),
  points: z.number(),
  metrics: z
    .object({
      won_ot: z.number().optional(),
      won_so: z.number().optional(),
      lost_ot: z.number().optional(),
      lost_so: z.number().optional(),
    })
    .catchall(z.number()),
  /** The place, 1..n. `null` on every row of a table with no counted fixture (`level`): a level table has no leader, so the
   *  routes serve no place (W2e D11 b, 2026-10-28). Absent when the ranking pass left none. */
  rank: z.number().nullable().optional(),
  rankLocked: z.boolean().optional(),
  tieUnbroken: z.boolean().optional(),
  tieBreak: z
    .object({ key: TieBreakKeyS, with: z.array(z.string()), note: TieBreakNoteS.optional(), drawnAt: z.string().optional() })
    .optional(),
  level: z.boolean().optional(),
  /** W5 T22 (ST-G28): the entrant's name, so a row stands on its own — the public entrants list drops a withdrawn or disqualified
   *  entrant, which left its row an unresolvable id. On the public door it is the division's masked name (youth / consent), never a
   *  raw column. Null only for a row whose entrant is no longer in the division (a delete racing the read). */
  name: z.string().nullable().meta({ examples: ["Riverside"] }),
  /** W5 T22: `active`, or how the entrant left (`withdrawn`, `disqualified` — the one departed vocabulary,
   *  `lib/departed-status-keys.ts`). A departed entrant's row stays while the table counts her results. */
  status: z.enum(["active", ...DEPARTED_STATUS_KEYS]),
  /** W5 T22 (ST-G28): the key (`A`, `B`, …) of the pool this row's `rank` is within — what `GET /stages/{id}/pools` lists as `key`.
   *  Null on a table that names no pool: a league, a Swiss stage, a knockout, and a group of ONE pool (it reads as a league). */
  pool: z.string().nullable().meta({ examples: ["A"] }),
});

/** GET /stages/{id}/standings — one pool's (or the stage's) table as last folded. `computed_through_seq` is the stored
 *  snapshot's bigint watermark, served as the DB prints it (a decimal string), and 0 for a table folded on the read.
 *  W5 T22 (ST-G28): asked for no `pool_id`, a stage with SEVERAL pools answers EVERY pool — `pool_id` null, `rows` the pools' rows in
 *  pool order, each row's `pool` the key it is ranked within; its watermark is the oldest of the pools' (the point every pool is
 *  folded through) and `updated_at` the newest. */
export const StandingsSnapshot = z.object({
  stage_id: Uuid,
  pool_id: Uuid.nullable(),
  rows: z.array(StandingsRow),
  computed_through_seq: z.union([z.string().regex(/^\d+$/).meta({ examples: ["42"] }), z.literal(0)]),
  updated_at: z.string().nullable(),
});

/** GET /stages/{id}/pools — the pools of a stage with SEVERAL pools, in the product's pool order (the key). `id` is what
 *  `GET /stages/{id}/standings?pool_id=` takes; `key` is what a standings row's `pool` carries. A stage whose table names no pool
 *  (a league, a knockout, a group of one pool) lists none. */
export const StagePool = z.object({ id: Uuid, key: z.string(), name: z.string() });
export const StagePools = z.object({ stage_id: Uuid, pools: z.array(StagePool) });

/** GET /public/…/divisions/{divisionSlug}/standings — every published table of the division. */
export const PublicDivisionStandings = z.object({
  division_id: Uuid,
  standings: z.array(
    z.object({ stage_id: Uuid, pool_id: Uuid.nullable(), rows: z.array(StandingsRow), updated_at: z.string().nullable() }),
  ),
});

// ---------------------------------------------------------------------------
// Templates (D1a design doc, P4) — curated built-ins only, v1: no
// user-generated templates, no sharing. `checkDateOrder` is the SAME
// superRefine CreateCompetition uses; a template still needs real dates,
// only the structure comes from the catalog.
// ---------------------------------------------------------------------------

export const CreateFromTemplate = z
  .object({
    template_key: z.string().min(1),
    /** Optional stale-catalog guard: when present, must match the catalog's
     *  CURRENT version for this key, else 409 template.version_retired — a
     *  wizard detail sheet that sat open across a catalog deploy must not
     *  silently instantiate a different shape than what was reviewed. */
    template_version: z.number().int().positive().optional(),
    name: z.string().min(1).max(200),
    starts_on: z.iso.date().nullish(),
    ends_on: z.iso.date(),
    /** Public by default, same ruling and same degrade as CreateCompetition —
     *  the two create paths must not disagree about what an omitted
     *  visibility means. */
    visibility: Visibility.default("public"),
    /** W5 X-BD-3: the choice an any-sport template (`super-groups`) asks for. Required, all three, for such a template and
     *  refused by name (400 `TEMPLATE_CHOICE_REQUIRED` / `TEMPLATE_CHOICE_NOT_OFFERED`) on any other; `entrant_count` is one
     *  of the template's own offered sizes (`TEMPLATE_COUNT_NOT_OFFERED`) and defaults to the template's. */
    sport_key: z.string().min(1).max(64).optional(),
    variant_key: z.string().min(1).max(64).optional(),
    entrant_kind: z.enum(["team", "pair", "individual"]).optional(),
    entrant_count: z.number().int().positive().optional(),
  })
  .superRefine(checkDateOrder);
export type CreateFromTemplate = z.infer<typeof CreateFromTemplate>;

const TemplateStageResultS = z.object({ id: Uuid, fixtureCount: z.number().int().min(0) });
const TemplateDivisionResultS = z.object({ id: Uuid, stages: z.array(TemplateStageResultS) });
export const FromTemplateResult = z.object({
  competitionId: Uuid,
  /** So the wizard can navigate straight to the created competition page —
   *  same pattern the blank-form wizard already uses off its own POST. */
  slug: Slug,
  /** The visibility that was ACTUALLY applied (T20). `createCompetition`
   *  returns the whole row, so its caller could always diff requested against
   *  created; this result carried no visibility at all, which is why the
   *  template gallery — the DEFAULT create path, the one `/competitions/new`
   *  opens on — redirected unconditionally into a silently private
   *  competition whose public link 404s. */
  visibility: Visibility,
  /** Present ONLY when the public-dashboard cap turned this create private —
   *  the same note POST /competitions carries, deliberately the same field
   *  name and the same shape so one concept has one name on both create
   *  paths. */
  public_quota_degraded: PublicQuotaDegraded.optional(),
  divisions: z.array(TemplateDivisionResultS),
  templateKey: z.string(),
  templateVersion: z.number().int(),
});
export type FromTemplateResult = z.infer<typeof FromTemplateResult>;

// W5 app PR B Task 7 (C5; X-ADJ-1..4; R24 pick 15 A): "Adjust points". `delta` is in the stage's RANKING unit (the engine's
// `PointsAdjustment.delta`, RB5-T15): table points in the points rule's stored unit (half-points on a "half" rule), or matches
// won where the cascade ranks wins first - `unit` on every adjustment says which. Zero, a non-finite number, a missing reason or
// an entrant the table does not hold are refused by the engine's own reasons, mapped by name (RR_ADJUST_*).
export const AdjustPointsInput = z.object({
  entrant_id: z.string().uuid(),
  // B3 ruling 4 (m-6): whole steps of the stored unit, at most ADJUST_DELTA_MAX either way (the usecase refuses the same by name).
  delta: z.number().int().min(-ADJUST_DELTA_MAX).max(ADJUST_DELTA_MAX),
  reason: z.string().max(200),
});
export type AdjustPointsInput = z.infer<typeof AdjustPointsInput>;

export const PointsAdjustmentWire = z.object({
  /** The ledger row's seq: what the Undo names. */
  seq: z.number().int(),
  stage_id: z.string(),
  entrant_id: z.string(),
  delta: z.number(),
  reason: z.string(),
  unit: z.enum(["points", "wins"]),
  points_unit: z.enum(["whole", "half"]),
  /** The ledger row's date (ISO). */
  at: z.string(),
  /** C8: the entrant is no member of the table now (unseated), so the fold does not hold it; it comes back when they are. */
  held: z.boolean(),
});
export type PointsAdjustmentWire = z.infer<typeof PointsAdjustmentWire>;

/** One entrant an adjustment can be made for now (C8: a member of the table), with its pool's key on a pooled stage. */
export const PointsAdjustmentMember = z.object({ entrant_id: z.string(), pool: z.string().nullable() });
export const PointsAdjustmentList = z.object({
  /** What `delta` moves on this table (engine `adjustmentUnitOf`) and its points rule's stored unit: the desk's field label. */
  unit: z.enum(["points", "wins"]),
  points_unit: z.enum(["whole", "half"]),
  members: z.array(PointsAdjustmentMember),
  adjustments: z.array(PointsAdjustmentWire),
});
export type PointsAdjustmentList = z.infer<typeof PointsAdjustmentList>;
export const PointsAdjustmentResult = z.object({ adjustment: PointsAdjustmentWire });
export const PointsAdjustmentUndone = z.object({ undone: z.number().int(), voided_by: z.number().int() });
