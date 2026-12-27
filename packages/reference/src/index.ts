// @seazn/reference — independent oracles written FROM THE RULEBOOK, never from
// engine code (design §7.2), by a different agent than the one fixing the
// engine in that wave. W1b ships it EMPTY of families; each wave adds the
// families its signed rulebooks cover, before fixing anything. Imports:
// relative within src, and `import type { … } from "@seazn/engine/core"`
// statements only (ruling 27) — scripts/reference-boundary.ts.
// W2a adds the first family, bracket-finish (packages/engine/rules/*.md). W2b extends it with the forfeit and the
// double walkover, and adds walkover-credit — exported here, not held in FAMILIES: its domain is a forfeited match,
// not a stage kind × sport pair, so it is never resolved by requireFamily (T15-R5 keeps one oracle per pair).
import type { StageKind } from "@seazn/engine/core";
import { bracketFinish, type BracketFinishFamily } from "./families/bracket-finish.ts";

export {
  BRACKET_STAGE_KINDS,
  DOUBLE_ELIM_RULED_OUT,
  DoubleElimRuledOut,
  FORFEIT_REASONS,
  GF1_STATES,
  LEVEL_KINDS,
  OUT_OF_SCOPE,
  OutOfScope,
  RESET_SETTINGS,
  RULED_OUT,
  RULED_SPORTS,
  RuledOut,
  bracketFinish,
  expectBracketFinish,
  gf1AfterForfeitRB6,
  gf1CorrectionRefusedRB6,
  loserDropsRB6,
  placesRB6,
  resetOwedRB6,
  stageCompleteRB6,
  vacatedLbRoundRB6,
} from "./families/bracket-finish.ts";
export type {
  Action,
  BracketCase,
  BracketExpect,
  BracketFinishFamily,
  DoubleElimRuledOutReason,
  DoubleElimTitle,
  ForfeitReason,
  Gf1State,
  LevelKind,
  LoserReason,
  OutOfScopeReason,
  PlayResult,
  RefusalCode,
  ResetSetting,
  ResetState,
  Rung,
  RuledOutReason,
  SettleMethod,
  Side,
  Status,
  WinMethod,
} from "./families/bracket-finish.ts";

export {
  CREDIT_METRIC_RULES,
  CREDIT_REASONS,
  CREDIT_REFUSALS,
  CREDIT_SPORTS,
  CreditRefused,
  enumerateCreditCases,
  walkoverCredit,
  walkoverCreditFamily,
} from "./families/walkover-credit.ts";
export type { CreditAnswer, CreditCase, CreditMetricRule, CreditReason, CreditRefusal, WalkoverCreditFamily } from "./families/walkover-credit.ts";
export { WALKOVER_CREDIT_DATA } from "./families/walkover-credit-cfgs.ts";
export type { CreditCfgEntry, PlayedScenario, SportCreditData } from "./families/walkover-credit-cfgs.ts";

// W3 adds the Swiss legality and existence checker (rulebook-W3-swiss.md §2.3, RB3-24) — exported here, not held in
// FAMILIES: it judges one paired round against its history, not a stage kind × sport pair's final answer.
export { SWISS_ROUND1_MODES, checkSwissRound } from "./families/swiss-legality.ts";
export type { SwissColour, SwissHistoryIn, SwissRound1Mode, SwissRoundIn, SwissRule, SwissVerdict, SwissViolation } from "./families/swiss-legality.ts";
export {
  BLOSSOM_MAX_N,
  BRUTE_FORCE_MAX_N,
  SwissOutOfScope,
  blossomMatching,
  bruteForceMaximumMatching,
  bruteForcePerfectMatching,
} from "./families/swiss-matching.ts";

// W4 app B (Task 14) adds the knockout progression family (rulebook-W4-knockout.md): draw, late entry, plate field, lucky loser,
// final ranks and ladder seats. Exported here, not held in FAMILIES: its domain is a bracket's progression and places, not a
// stage kind x sport pair's finish (T15-R5 keeps one oracle per pair, and bracket-finish owns knockout).
export {
  PROGRESSION_OUT_OF_SCOPE,
  PROGRESSION_RULED_OUT,
  ProgressionOutOfScope,
  ProgressionRuledOut,
  bracketProgression,
  doubleElimFeeds,
  dropSeatRB6,
  earliestRematchRound,
  earliestRematchRoundOf,
  favouriteWinsRematches,
  simulateDoubleElim,
} from "./families/bracket-progression.ts";
export type {
  BracketProgressionFamily,
  DrawAnswer,
  EntrantKey,
  Feed,
  FeedLine,
  FirstMatch,
  LadderAnswer,
  LadderDecision,
  LadderInput,
  LadderMatch,
  LateEntryCase,
  LateLine,
  LbMatch,
  LuckyAnswer,
  LuckyCandidate,
  Place,
  PlateFieldAnswer,
  PlayoffResult,
  ProgressionOutOfScopeReason,
  ProgressionRuledOutReason,
  RankInput,
  RankTitle,
  Simulation,
} from "./families/bracket-progression.ts";

// W6 app PR B (Task 1) extends the two modules above for the double elimination (rulebook-W6-double-elim.md; rows X-DE-2..X-DE-15, X-FR-6..X-FR-9,
// X-CH-9, X-CH-10): the drop table and who can meet whom (bracket-progression), the reset, the forfeit seating and the places (bracket-finish).
// bracket-finish's `rows` cite those rows; the registered list stays ["bracket-finish"] (T15-R5: one oracle per stage kind x sport pair).
// W6 app PR A (Task 2) adds the double-elimination dead-seat table (rulebook-W6-double-elim.md §3 to §5): exported here, not held in
// FAMILIES. It is an unregistered module with no rule id; its domain is a draw's dead losers'-bracket seats, not a stage kind x sport pair.
export { NoDoubleElimBracket, doubleElimDeadLines } from "./draw-dead-seats.ts";
export type { DeadLine } from "./draw-dead-seats.ts";

// W7a app PR B (Task 3) adds the americano / mexicano family, models 1–4 of design §6.6 (rulebook-W7-americano-mexicano-ladder.md
// §4, §5, §7, §8; rulings 325, 326, 328): rotation coverage, bye fairness, the credit and the one order, mexicano seating. Exported
// here, not held in FAMILIES: each judges a schedule, a table or a round it is handed, not a stage kind x sport pair's finish.
export {
  BRUTE_FORCE_MAX_PLAYERS,
  EXACT_WHIST_SIZES_RB7,
  MAX_PLAYERS_RB7,
  RotationRefused,
  courtsUsed,
  fullLength,
  isExact,
  minPartnerRepeats,
  noRepeatBar,
  rotationVerdict,
} from "./families/americano-rotation.ts";
export type { BruteForceInput, Pair, RefRound, RotationRefusal, RotationVerdict } from "./families/americano-rotation.ts";
export { ByeRefused, byeVerdict, expectedByes, joinerBaseline } from "./families/americano-byes.ts";
export type { ByeRefusal, ByeVerdict } from "./families/americano-byes.ts";
export { OrderRefused, referenceCredit, referenceOrder } from "./families/americano-order.ts";
export type { ByeCredit, RefRow } from "./families/americano-order.ts";
export { MexicanoRefused, referenceMexicanoSeating } from "./families/mexicano-seating.ts";
export type { MexicanoRefusal, MexicanoSeating, MexicanoSeatingInput } from "./families/mexicano-seating.ts";

// W7b PR 1 (Task 10) adds model 5 of design §6.6, the ladder order (the same rulebook, §10 RB7-D1–D5, D22–D26, D30, D31): the
// replay of a ladder's confirmed events, and the permutation it must stay. Exported here, not held in FAMILIES, as models 1–4.
export { LadderRefused, ladderInvariant, ladderOrder } from "./families/ladder-order.ts";
export type { LadderEvent, LadderOutcome, LadderRefusal, LadderVerdict } from "./families/ladder-order.ts";

export type StageKindName = StageKind;

/** What every family declares: where it answers from, and which stage kind × sport pairs it answers. */
export interface ReferenceFamilyScope {
  readonly id: string;
  /** The signed rulebook section this family answers from. */
  readonly rulebook: string;
  readonly stageKinds: readonly StageKindName[];
  readonly sports: readonly string[] | "any";
}

/** Every family FAMILIES holds — a union discriminated by `id`, so `requireFamily(kind, sport).expect(c)` is typed by
 *  the family it resolves to (W2a: bracket-finish alone). */
export type ReferenceFamily = BracketFinishFamily;

export const FAMILIES: readonly ReferenceFamily[] = Object.freeze([bracketFinish]);

export class NoReferenceFamily extends Error {
  constructor(stageKind: string, sport: string) {
    super(`reference: no reference family for ${stageKind} × ${sport} — no oracle, so no exact check`);
    this.name = "NoReferenceFamily";
  }
}

/** Controller ruling T15-R5: more than one family for a pair is refused, never resolved to the first match. */
export class AmbiguousReferenceFamily extends Error {
  constructor(stageKind: string, sport: string, ids: readonly string[]) {
    super(`reference: ${ids.length} reference families for ${stageKind} × ${sport} (${ids.join(", ")}) — one pair, one oracle`);
    this.name = "AmbiguousReferenceFamily";
  }
}

/** The families answering a pair: FAMILIES, or an injected list (its test). */
export function familiesFor(stageKind: StageKindName, sport: string): ReferenceFamily[];
export function familiesFor<F extends ReferenceFamilyScope>(stageKind: StageKindName, sport: string, families: readonly F[]): F[];
export function familiesFor(stageKind: StageKindName, sport: string, families: readonly ReferenceFamilyScope[] = FAMILIES): ReferenceFamilyScope[] {
  return families.filter((f) => f.stageKinds.includes(stageKind) && (f.sports === "any" || f.sports.includes(sport)));
}

/** The ONE family answering a pair: none is `NoReferenceFamily`, more than one `AmbiguousReferenceFamily`. */
export function requireFamily(stageKind: StageKindName, sport: string): ReferenceFamily;
export function requireFamily<F extends ReferenceFamilyScope>(stageKind: StageKindName, sport: string, families: readonly F[]): F;
export function requireFamily(stageKind: StageKindName, sport: string, families: readonly ReferenceFamilyScope[] = FAMILIES): ReferenceFamilyScope {
  const found = familiesFor(stageKind, sport, families);
  if (found.length > 1) throw new AmbiguousReferenceFamily(stageKind, sport, found.map((f) => f.id));
  const [f] = found;
  if (f === undefined) throw new NoReferenceFamily(stageKind, sport);
  return f;
}
