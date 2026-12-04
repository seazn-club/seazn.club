// W7a follow-up to Task 3 (RB7-R1, R2, S5): the (sport x stage kind) sweeps written before the pair-format refusal (stage-defaults.test.ts
// X-SR-6 P7, stage-rules-every-sport.test.ts X-SR-1) knew one refused cell, chess x americano. Since Task 3 a division with no individual
// kind (a team-only sport) and a generic division that records only a winner refuse americano too. These helpers give each sweep:
//
//  - the refusal a create of `kind` on a stored division earns, from `pairFormatRefusal` — the rule the server's doors and the matrix's
//    `refusedCell` ask — fed the division as stored (its config read back) and the engine's own entrant model for it;
//  - an INDEPENDENT tally of the refused cells, from the engine registry alone (each module's entrant model, each variant's declared result
//    mode), never from the rule: a rule that stops refusing a sport makes the sweep's observed cells disagree with this tally and the sweep
//    red, instead of both sides moving together.
import { effectiveEntrantModel, type AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { CHESS_INDIVIDUAL_ONLY } from "@/lib/chess-individual-only";
import { PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE, pairFormatRefusal, stageResultConfig, type PairFormatRefusal } from "@/lib/pair-format-rule";

/** The refusal a create of a `kind` stage on this stored division earns (null: the product offers it). */
export async function createRefusalOf(m: AnySportModule, divisionId: string, kind: string): Promise<PairFormatRefusal | null> {
  const [d] = await sql<{ config: Record<string, unknown> | null }[]>`select config from divisions where id = ${divisionId}`;
  const config = d?.config ?? null;
  return pairFormatRefusal({
    sportKey: m.key,
    entrantKinds: effectiveEntrantModel(m.entrantModel ?? null, config).kinds,
    divisionConfig: config,
    stageKinds: [kind],
  });
}

/** The same question with no division row: a division of `variant` as the engine declares it (the variant's own config, no entrant
 *  override) — for the expectations a sweep derives from the registry over the cells the product offers. */
export function ruleRefusalOf(m: AnySportModule, variant: string, kind: string): PairFormatRefusal | null {
  const config = (m.variants[variant] ?? null) as Record<string, unknown> | null;
  return pairFormatRefusal({
    sportKey: m.key,
    entrantKinds: effectiveEntrantModel(m.entrantModel ?? null, null).kinds,
    divisionConfig: config,
    stageKinds: [kind],
  });
}

/** The refusal a stage-rules SAVE of `rules` earns on an offered (sport, variant, kind) cell: a stage-scoped result mode (generic's
 *  `resultMode`) over the variant's config, asked of the same rule (Task 3 extended it to `putStageRules`, RB7-S5 "every door"). */
export function saveRefusalOf(m: AnySportModule, variant: string, kind: string, rules: Record<string, unknown>): PairFormatRefusal | null {
  const config = (m.variants[variant] ?? null) as Record<string, unknown> | null;
  return pairFormatRefusal({
    sportKey: m.key,
    entrantKinds: effectiveEntrantModel(m.entrantModel ?? null, null).kinds,
    divisionConfig: stageResultConfig(config, { rules }),
    stageKinds: [kind],
  });
}

/** What the sweeps observed: each refused (sport/kind) cell under the code its create answered, and how many (sport, variant, kind)
 *  creates each code refused. */
export interface ObservedRefusals {
  cells: Map<PairFormatRefusal, Set<string>>;
  creates: Map<PairFormatRefusal, number>;
}
export const observedRefusals = (): ObservedRefusals => ({ cells: new Map(), creates: new Map() });
export function recordRefusal(o: ObservedRefusals, code: PairFormatRefusal, sportKey: string, kind: string): void {
  o.cells.set(code, (o.cells.get(code) ?? new Set()).add(`${sportKey}/${kind}`));
  o.creates.set(code, (o.creates.get(code) ?? 0) + 1);
}

const CHESS_SPORT = "boardgame";
const AMERICANO = "americano";
const variantsOf = (m: AnySportModule) => Object.keys(m.variants);
const recordsOnlyAWinner = (v: unknown) => (v as { resultMode?: unknown }).resultMode === "win_loss";

/** The refused cells, derived from the registry alone (see the header), and the creates each code refuses (one per variant). */
export function expectedRefusals(): { cells: Record<PairFormatRefusal, string[]>; creates: Record<PairFormatRefusal, number>; teamOnlySports: string[] } {
  const modules = builtinModules as readonly AnySportModule[];
  const teamOnly = modules.filter((m) => m.key !== CHESS_SPORT && !effectiveEntrantModel(m.entrantModel ?? null, null).kinds.includes("individual"));
  const winnerOnly = modules.flatMap((m) => Object.entries(m.variants).filter(([, v]) => recordsOnlyAWinner(v)).map(([variant]) => ({ m, variant })));
  const chess = modules.find((m) => m.key === CHESS_SPORT)!;
  return {
    cells: {
      [CHESS_INDIVIDUAL_ONLY]: [`${CHESS_SPORT}/${AMERICANO}`],
      [PAIR_FORMAT_NEEDS_INDIVIDUALS]: teamOnly.map((m) => `${m.key}/${AMERICANO}`).sort(),
      [PAIR_FORMAT_NEEDS_SCORE]: [...new Set(winnerOnly.map(({ m }) => `${m.key}/${AMERICANO}`))].sort(),
    } as Record<PairFormatRefusal, string[]>,
    creates: {
      [CHESS_INDIVIDUAL_ONLY]: variantsOf(chess).length,
      [PAIR_FORMAT_NEEDS_INDIVIDUALS]: teamOnly.reduce((n, m) => n + variantsOf(m).length, 0),
      [PAIR_FORMAT_NEEDS_SCORE]: winnerOnly.length,
    } as Record<PairFormatRefusal, number>,
    teamOnlySports: teamOnly.map((m) => m.key).sort(),
  };
}

/** Every refused (sport/kind) cell and create count, as observed, per code (codes with none read as empty / 0). */
export function observedTally(o: ObservedRefusals): { cells: Record<PairFormatRefusal, string[]>; creates: Record<PairFormatRefusal, number> } {
  const codes = [CHESS_INDIVIDUAL_ONLY, PAIR_FORMAT_NEEDS_INDIVIDUALS, PAIR_FORMAT_NEEDS_SCORE] as PairFormatRefusal[];
  return {
    cells: Object.fromEntries(codes.map((c) => [c, [...(o.cells.get(c) ?? [])].sort()])) as Record<PairFormatRefusal, string[]>,
    creates: Object.fromEntries(codes.map((c) => [c, o.creates.get(c) ?? 0])) as Record<PairFormatRefusal, number>,
  };
}

/** The total of refused creates over every code. */
export const refusedCreates = (o: ObservedRefusals): number => [...o.creates.values()].reduce((a, b) => a + b, 0);
