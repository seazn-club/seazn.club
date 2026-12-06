// Americano and mexicano (one stage kind, `americano`, its `config.mode` telling them apart) rotate INDIVIDUAL players into
// pairs and rank them by the points their matches record (W7 design §5.1; rulebook RB7-R1, R2, R3/S5, R4). This is the
// PREDICATE half of what a division must be to play them, in one function every door asks: the stage create and the Format
// dialog's replace (usecases/stages/stage-graph.ts), the template path (usecases/templates.ts), Generate's backstop for a
// stage stored before the refusal (usecases/stages/generators.ts americanoGen), the division save that would change the
// answer for a stage that stands (usecases/divisions/patch.ts) and the stage-rules save (usecases/stage-rules.ts).
//
// Its one import is ./chess-individual-only-rule.ts, by a relative `.ts` path and nothing else (pre-flight F4), so plain node
// loads it: the format matrix (tools/matrix, `node --experimental-strip-types`) reads the same rule as the product
// (tools/matrix/__tests__/boundary.test.ts pins the edge). The refusal itself (an HttpError, 422, its sentence) lives in
// pair-format-refusal.ts, which re-exports this file: the two files are one statement of the rule.
import { PAIR_MINTING_STAGE_KINDS, entrantKindsRefuseStageKind, sportRefusesStageKind } from "./chess-individual-only-rule.ts";

/** A division whose entrant model holds no INDIVIDUAL kind (a team-only sport: football, cricket, hockey, ice hockey,
 *  volleyball; or a division narrowed to pairs) cannot be rotated into pairs. */
export const PAIR_FORMAT_NEEDS_INDIVIDUALS = "PAIR_FORMAT_NEEDS_INDIVIDUALS";
/** A division whose matches record only a winner (generic `win_loss`) has no points to rank by. */
export const PAIR_FORMAT_NEEDS_SCORE = "PAIR_FORMAT_NEEDS_SCORE";
/** W7a app PR B Task 4 (RB7-S3): a sport with no entry in the engine's per-sport points table (`americanoRefusal` reason
 *  `no_points_unit`) has no points to rank a pair format by. The server asks it LAST (pair-format-refusal.ts, which reads the
 *  module), so this pure rule never answers it; it is here for its UI key (`pairFormatRefusalKey`). */
export const PAIR_FORMAT_NO_POINTS_UNIT = "PAIR_FORMAT_NO_POINTS_UNIT";
/** chess-individual-only.ts's CHESS_INDIVIDUAL_ONLY, restated because that file imports `@/` (plain node cannot load it);
 *  pair-format-rule.test.ts pins the two equal. */
const CHESS_INDIVIDUAL_ONLY = "CHESS_INDIVIDUAL_ONLY";

export type PairFormatRefusal =
  | typeof CHESS_INDIVIDUAL_ONLY
  | typeof PAIR_FORMAT_NEEDS_INDIVIDUALS
  | typeof PAIR_FORMAT_NEEDS_SCORE
  | typeof PAIR_FORMAT_NO_POINTS_UNIT;

/** Every code `pairFormatRefusal` can answer, in the order it asks them (the server's last check, PAIR_FORMAT_NO_POINTS_UNIT, is not
 *  this pure rule's). */
export const PAIR_FORMAT_REFUSALS: readonly PairFormatRefusal[] = Object.freeze([CHESS_INDIVIDUAL_ONLY, PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE]);

/** What a division refused PAIR_FORMAT_NEEDS_INDIVIDUALS takes instead of individual players, so the refusal names it (RB7-R4:
 *  a Pairs division is not told it "takes teams"). Rides on the refusal as `extra.takes`. */
export type PairFormatTakes = "teams" | "pairs" | "teamsPairs" | "none";
export const PAIR_FORMAT_TAKES: readonly PairFormatTakes[] = Object.freeze(["teams", "pairs", "teamsPairs", "none"]);

/** The division's non-individual kinds as one of `PAIR_FORMAT_TAKES`; `none` when it holds neither teams nor pairs (an empty
 *  model). */
export function pairFormatTakes(entrantKinds: readonly string[]): PairFormatTakes {
  const team = entrantKinds.includes("team");
  const pair = entrantKinds.includes("pair");
  return team && pair ? "teamsPairs" : team ? "teams" : pair ? "pairs" : "none";
}

/** The organiser UI's message key for a refusal (`dictionaries/<locale>/ui.json`), from its code and, for the individuals one,
 *  `extra.takes`: every save surface says the CODE in the reader's language, never the server's English (RB7-R4;
 *  lib/config-issue-copy.ts `settingsSaveErrorText`). Null for any other code. A missing or unknown `takes` reads `none`. */
export function pairFormatRefusalKey(code: unknown, extra?: unknown): string | null {
  if (code === CHESS_INDIVIDUAL_ONLY) return "divset.err.chessIndividualOnly";
  if (code === PAIR_FORMAT_NEEDS_SCORE) return "divset.err.pairFormatNeedsScore";
  if (code === PAIR_FORMAT_NO_POINTS_UNIT) return "divset.err.pairFormatNoPointsUnit";
  if (code !== PAIR_FORMAT_NEEDS_INDIVIDUALS) return null;
  const takes = isObj(extra) ? extra.takes : undefined;
  const known = PAIR_FORMAT_TAKES.find((t) => t === takes) ?? "none";
  return `divset.err.pairFormatNeedsIndividuals.${known}`;
}

/** The one sport whose matches can record a winner and no score: the engine's generic module declares `resultMode`
 *  `win_loss | score` (its `win_loss` variant refuses `{p1Score, p2Score}`, generic.ts). pair-format-rule.test.ts pins
 *  that it is the only module in the registry declaring a `win_loss` result mode. */
const GENERIC_SPORT_KEY = "generic";
const WIN_LOSS = "win_loss";

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

/** Does a division of this sport, recording under this config, have no points to rank a pair format by? True iff the
 *  sport is generic and the config's `resultMode` is `win_loss`. A config that names no result mode is "no": generic's
 *  schema requires one, so a config without it was not read from a generic division. */
export function pairFormatNeedsScore(sportKey: string | null | undefined, divisionConfig: Readonly<Record<string, unknown>> | null): boolean {
  return sportKey === GENERIC_SPORT_KEY && divisionConfig !== null && divisionConfig.resultMode === WIN_LOSS;
}

/** The config a stage's matches record under, as far as the result mode goes: the division's, with the stage's own
 *  `config.rules.resultMode` over it (generic declares `resultMode` stage-scoped, `ruleKeys.resultMode.scope: "stage"`,
 *  so the stage-rules editor can set it per stage; a null or absent key inherits, as the resolver's overlay reads it). */
export function stageResultConfig(
  divisionConfig: Readonly<Record<string, unknown>> | null,
  stageConfig: unknown,
): Readonly<Record<string, unknown>> | null {
  const rules = isObj(stageConfig) ? stageConfig.rules : undefined;
  const own = isObj(rules) ? rules.resultMode : undefined;
  if (own === undefined || own === null) return divisionConfig;
  return { ...(divisionConfig ?? {}), resultMode: own };
}

/** Why this division cannot hold these stage kinds as a pair format, or null when it can. Null unless a kind mints pairs
 *  (`PAIR_MINTING_STAGE_KINDS`); then, in this order, one refusal at a time: chess (`sportRefusesStageKind`, owner ruling
 *  2026-10-26), an entrant model with no individual kind (`entrantKindsRefuseStageKind`; an empty model has none), and a
 *  config that records no points (`pairFormatNeedsScore`). */
export function pairFormatRefusal(input: {
  sportKey: string | null | undefined;
  entrantKinds: readonly string[];
  divisionConfig: Readonly<Record<string, unknown>> | null;
  stageKinds: readonly string[];
}): PairFormatRefusal | null {
  const minting = input.stageKinds.filter((k) => PAIR_MINTING_STAGE_KINDS.includes(k));
  if (minting.length === 0) return null;
  if (minting.some((k) => sportRefusesStageKind(input.sportKey, k))) return CHESS_INDIVIDUAL_ONLY;
  if (minting.some((k) => entrantKindsRefuseStageKind(input.entrantKinds, k))) return PAIR_FORMAT_NEEDS_INDIVIDUALS;
  if (pairFormatNeedsScore(input.sportKey, input.divisionConfig)) return PAIR_FORMAT_NEEDS_SCORE;
  return null;
}
