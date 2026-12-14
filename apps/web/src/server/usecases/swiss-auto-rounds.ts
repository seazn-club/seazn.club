import "server-only";
// P1 G3 (#76): the round count of a Swiss whose `roundsAuto` flag is set and whose matches are not drawn yet, and the field
// it is read off. A leaf module: the mint (stages/swiss-gen.ts), the rounds dialog's writes (swiss-rounds-admin.ts), the
// online-package count (online-package/read.ts) and the screen reads all ask it, and several of those import one another.
import type { sql, Tx } from "@/lib/db";
import { isRootSwissStage } from "@/lib/open-entry-stages";
import { inSwissRoundField, swissFirstRoundIn } from "@/lib/swiss-late-entry";
import { swissRoundsDefault } from "@/lib/swiss-rounds";
import type { ActiveEntrant } from "./stages/types";

type Db = Tx | typeof sql;

/**
 * W3 T9 (V487; carry from T6): the division's active entrants as a Swiss stage reads them — `generateStageFixturesTx`'s
 * active select, with each first round scoped to `stageId` (`swissFirstRoundIn`: a stamp written by another Swiss stage
 * counts as from round 1 here). Late entry (`swiss-late-entry.ts`) re-pairs a round over the same list.
 */
export async function swissActiveEntrants(tx: Db, divisionId: string, stageId: string): Promise<ActiveEntrant[]> {
  const rows = await tx<{ id: string; seed: number | null; swiss_first_round: number | null; swiss_first_round_stage_id: string | null }[]>`
    select id, seed, swiss_first_round, swiss_first_round_stage_id from entrants
    where division_id = ${divisionId} and status in ('registered', 'confirmed')
    order by seed nulls last, created_at, id`;
  return rows.map((e) => ({ id: e.id, seed: e.seed, swiss_first_round: swissFirstRoundIn(e, stageId) }));
}

/** The columns of a stage row the field is read from. */
export interface SwissFieldStage {
  id: string;
  division_id: string;
  kind: string;
  progression: unknown;
  config: Record<string, unknown>;
}

/**
 * The entrants a Swiss stage pairs, as `generateStageFixturesTx` reads them: a stage fed by an earlier one draws from its
 * `config.qualified` (∩ the active roster, every qualifier from round 1); a root Swiss from the whole active roster, with
 * each latecomer's first round. Null for a fed Swiss before its draw: it has no field yet (T11's Start check skips it
 * for the same reason), and its own Generate judges the count once it does.
 */
export async function swissStageEntrants(tx: Db, stage: SwissFieldStage): Promise<ActiveEntrant[] | null> {
  const active = await swissActiveEntrants(tx, stage.division_id, stage.id);
  const qualified = stage.config.qualified;
  if (Array.isArray(qualified)) {
    const activeIds = new Set(active.map((e) => e.id));
    return (qualified as string[]).filter((id) => activeIds.has(id)).map((id, i) => ({ id, seed: i + 1, swiss_first_round: null }));
  }
  return isRootSwissStage(stage) ? active : null;
}

const roundsForField = (entrants: ActiveEntrant[] | null): number =>
  swissRoundsDefault(entrants?.filter((e) => inSwissRoundField(e.swiss_first_round, 1)).length);

/** The count an undrawn automatic stage will draw: the default for its round-1 field, or the first band while a fed Swiss
 *  has no field. The online quote and the rounds dialog need a number even then. */
export async function autoSwissRounds(db: Db, stage: SwissFieldStage): Promise<number> {
  return roundsForField(await swissStageEntrants(db, stage));
}

/**
 * For stage rows a screen is about to read: the `swiss_rounds` of each automatic, undrawn Swiss becomes the count its draw
 * will store - null for a fed Swiss with no qualifiers yet, which has none to state (the desk says "Automatic") - and the
 * `rounds_auto` marker its query selected is dropped. A row without the marker costs no query.
 */
export async function resolveAutoSwissRounds<R extends { swiss_rounds?: number | null; rounds_auto?: boolean | null }>(
  db: Db,
  rows: readonly R[],
  idOf: (row: R) => string,
): Promise<void> {
  const automatic = rows.filter((r) => r.rounds_auto === true);
  for (const row of rows) delete row.rounds_auto;
  if (automatic.length === 0) return;
  const stages = await db<SwissFieldStage[]>`
    select id, division_id, kind, progression, config from stages where id = any(${automatic.map(idOf)}::uuid[])`;
  const byId = new Map(stages.map((s) => [s.id, s]));
  for (const row of automatic) {
    const stage = byId.get(idOf(row));
    if (!stage) continue;
    const entrants = await swissStageEntrants(db, stage);
    row.swiss_rounds = entrants === null ? null : roundsForField(entrants);
  }
}
