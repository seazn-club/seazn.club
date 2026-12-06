import "server-only";
// The REFUSAL half of the pair-format rule (pair-format-rule.ts, re-exported below): the HttpError every door throws, with a
// sentence that names the reason and what to do instead (RB7-R4), and the two askers - one over a division row the caller
// already read, one that reads it inside the caller's transaction. The organiser UI localises the CODE
// (`pairFormatRefusalKey`: `divset.err.pairFormatNeedsIndividuals.<takes>`, `divset.err.pairFormatNeedsScore`, `divset.err.chessIndividualOnly`); the English
// here is the API client's.
import type postgres from "postgres";
import { americanoRefusal } from "@seazn/engine/competition";
import { HttpError } from "@/lib/errors";
import { CHESS_INDIVIDUAL_ONLY, chessIndividualOnlyError } from "@/lib/chess-individual-only";
import { PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only-rule";
import { resolveModule } from "@/server/engine-db/registry";
import { entrantShapeOf, type EntrantShapeSource } from "@/server/usecases/entrant-shape";
import {
  PAIR_FORMAT_NEEDS_INDIVIDUALS,
  PAIR_FORMAT_NEEDS_SCORE,
  PAIR_FORMAT_NO_POINTS_UNIT,
  PAIR_FORMAT_TAKES,
  pairFormatRefusal,
  pairFormatTakes,
  stageResultConfig,
  type PairFormatRefusal,
  type PairFormatTakes,
} from "@/lib/pair-format-rule";

export * from "@/lib/pair-format-rule";

/** What the division takes instead, in the individuals sentence (`extra.takes`). */
const TAKES_EN: Readonly<Record<PairFormatTakes, string>> = {
  teams: "this division takes teams",
  pairs: "this division takes pairs",
  teamsPairs: "this division takes teams and pairs",
  none: "this division takes no individual players",
};
/** The individuals sentence for what the division takes (the brief's sentence is the `teams` one). */
export const pairFormatNeedsIndividualsMessage = (takes: PairFormatTakes): string =>
  `Americano and Mexicano rotate individual players into pairs; ${TAKES_EN[takes]}. Choose another format, or a division of individual players.`;
export const PAIR_FORMAT_NEEDS_SCORE_MESSAGE =
  "Americano and Mexicano rank by points; this division records only a winner. Choose the Score rules.";
/** RB7-S3: the sport has no entry in the engine's per-sport points table. */
export const PAIR_FORMAT_NO_POINTS_UNIT_MESSAGE =
  "Americano and Mexicano rank by points; this sport has no points to rank by. Choose another format.";
/** Chess's own sentence names the reason; this says what to do instead (RB7-R4). */
const CHESS_PAIR_FORMAT_ADVICE = "Americano and Mexicano make pairs. Choose another format.";

/** The 422 for a refused pair format. Chess keeps its own code and status (`chessIndividualOnlyError`), its sentence followed
 *  by what to do instead. `extra` merges into the error body. */
export function pairFormatError(code: PairFormatRefusal, extra?: Record<string, unknown>): HttpError {
  if (code === CHESS_INDIVIDUAL_ONLY) {
    const chess = chessIndividualOnlyError(extra);
    return new HttpError(chess.status, `${chess.message}. ${CHESS_PAIR_FORMAT_ADVICE}`, chess.code, chess.extra);
  }
  if (code === PAIR_FORMAT_NEEDS_INDIVIDUALS) {
    const takes = PAIR_FORMAT_TAKES.find((t) => t === extra?.takes) ?? "none";
    return new HttpError(422, pairFormatNeedsIndividualsMessage(takes), code, { ...extra, takes });
  }
  if (code === PAIR_FORMAT_NO_POINTS_UNIT) return new HttpError(422, PAIR_FORMAT_NO_POINTS_UNIT_MESSAGE, code, extra);
  return new HttpError(422, PAIR_FORMAT_NEEDS_SCORE_MESSAGE, code, extra);
}

/** The refusal for `code` in this division: the individuals one names what the division takes (`extra.takes`). */
export function pairFormatErrorFor(division: PairFormatDivision, code: PairFormatRefusal, extra?: Record<string, unknown>): HttpError {
  if (code !== PAIR_FORMAT_NEEDS_INDIVIDUALS) return pairFormatError(code, extra);
  return pairFormatError(code, { ...extra, takes: pairFormatTakes(entrantShapeOf(division).kinds) });
}

/** A division row, as the doors read it: its sport, its pinned module and its config (entrant override and result mode). */
export type PairFormatDivision = EntrantShapeSource;

/** A stage as the rule reads it: its kind, and its config (only `config.rules.resultMode` is read). */
export interface PairFormatStage {
  kind: string;
  config?: unknown;
}

/** The refusal each of these stages earns in this division, in order (null for a stage that earns none). Each pair-minting stage is
 *  asked with its own result mode (`stageResultConfig`); the entrant model is the division's effective one (`entrantShapeOf`).
 *
 *  W7a app PR B Task 4 (RB7-S3, S5): a pair-minting stage the pure rule admits is then asked the ENGINE's question LAST - does the
 *  division's pinned module have an entry in the per-sport points table that admits this config (`americanoRefusal`)? Last, so every
 *  earlier refusal (chess, no individual kind, win/loss) still answers first and keeps its own words. `no_points_unit` is
 *  PAIR_FORMAT_NO_POINTS_UNIT; `result_mode_win_loss` is the win/loss refusal the rule already says (PAIR_FORMAT_NEEDS_SCORE). */
export function pairFormatRefusalsOf(division: PairFormatDivision, stages: readonly PairFormatStage[]): (PairFormatRefusal | null)[] {
  const entrantKinds = entrantShapeOf(division).kinds;
  const divisionConfig = (division.config ?? null) as Readonly<Record<string, unknown>> | null;
  return stages.map((s) => {
    const cfg = stageResultConfig(divisionConfig, s.config);
    const rule = pairFormatRefusal({ sportKey: division.sport_key, entrantKinds, divisionConfig: cfg, stageKinds: [s.kind] });
    if (rule !== null || !PAIR_MINTING_STAGE_KINDS.includes(s.kind)) return rule;
    const engine = americanoRefusal(resolveModule(division.sport_key, division.module_version), cfg);
    if (engine === null) return null;
    return engine.reason === "no_points_unit" ? PAIR_FORMAT_NO_POINTS_UNIT : PAIR_FORMAT_NEEDS_SCORE;
  });
}

/** The first refusal any of these stages earns in this division, or null. A caller comparing a division BEFORE and AFTER a change
 *  must not use this: the first refused stage hides every later one (`pairFormatRefusalsOf`, per stage). */
export function pairFormatRefusalOf(division: PairFormatDivision, stages: readonly PairFormatStage[]): PairFormatRefusal | null {
  return pairFormatRefusalsOf(division, stages).find((r) => r !== null) ?? null;
}

/** Throw the refusal any of these stages earns in this division. */
export function refusePairFormatOf(division: PairFormatDivision, stages: readonly PairFormatStage[], extra?: Record<string, unknown>): void {
  const refusal = pairFormatRefusalOf(division, stages);
  if (refusal !== null) throw pairFormatErrorFor(division, refusal, extra);
}

/** Read the division inside the caller's transaction and throw the refusal these stage kinds earn in it (Generate's
 *  backstop for a stage stored before the create refused it). `stageConfig` is the stage's own config, for a stage-scoped
 *  result mode. A division that does not exist refuses nothing here: the caller answers it. */
export async function refusePairFormat(
  tx: postgres.TransactionSql,
  divisionId: string,
  stageKinds: readonly string[],
  stageConfig?: unknown,
): Promise<void> {
  const [division] = await tx<PairFormatDivision[]>`
    select sport_key, module_version, config from divisions where id = ${divisionId}`;
  if (!division) return;
  refusePairFormatOf(division, stageKinds.map((kind) => ({ kind, config: stageConfig })));
}
