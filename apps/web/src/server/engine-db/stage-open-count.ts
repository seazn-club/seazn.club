import "server-only";
import type postgres from "postgres";
import { SETTLED_FIXTURE_STATUSES } from "@seazn/engine/competition";
import { completionEngineStatus, hasActiveAbandonSql } from "./recorded-abandon";
import { isBracketStageKind, unsettledCount, type StageFinalsRow } from "./stage-finals";

type Tx = postgres.TransactionSql;

interface OpenCountRow extends StageFinalsRow {
  round_no: number | null;
  ext_key: string | null;
  home_entrant_id: string | null;
}

/**
 * W6 app PR A Task 6 (call 32, ruling 306(d)): how many of a stage's fixtures auto-advance still waits on, for EVERY stage
 * kind. "Open" is the completion readers' one reading - `unsettledCount` (the engine's `SETTLED_FIXTURE_STATUSES` over
 * `completionEngineStatus`), the count Complete's own guard and the desk already ask - never a status list of its own.
 * So a stored void line (the generator's, a double elimination's draw-dead line, a cascade void, an organiser's online No
 * result) is settled here as it is there; a recorded abandon that decided nobody, and a bracket's held abandon, stay open.
 *
 * `opts.roundNo` asks the same question of ONE round of the stage (the round recap: a round is complete when nothing in it is owed);
 * the stage's rows are all read either way, because the reset filter below relates two rows of different rounds.
 *
 * Two things stay on top of that reading, as they were in `maybeAutoAdvance`'s SQL:
 *  - a double elimination's bracket reset the grand final did not trigger is never played (the winners' champion - the grand
 *    final's HOME entrant - won it), so it is not owed. // deleted in W6 app PR B with settleReset
 *  - a withdrawal's EXPUNGE abandon is settled in a table stage (the match left the table, ruling 105) and never reaches a
 *    bracket: a bracket answers a withdrawal with a walkover. That is an assumption, so it is a guard: a bracket stage that
 *    holds one throws, and the caller logs it and answers "not ready".
 */
export async function stageOpenCount(tx: Tx, stageId: string, stageKind: string, opts: { roundNo?: number } = {}): Promise<number> {
  const rows = await tx<OpenCountRow[]>`
    select f.status, f.outcome, f.round_no, f.ext_key, f.home_entrant_id,
           ${hasActiveAbandonSql(tx, "f")} as has_active_abandon,
           ${hasActiveAbandonSql(tx, "f", { expunge: true })} as expunged,
           ${hasActiveAbandonSql(tx, "f", { noResult: true })} as no_result
      from fixtures f where f.stage_id = ${stageId}`;
  if (isBracketStageKind(stageKind) && rows.some((r) => r.expunged)) {
    throw new Error("maybeAutoAdvance: a bracket stage holds an expunge abandon");
  }
  const gf = rows.find((r) => r.ext_key === "gf");
  const gfChampionIsHome =
    gf !== undefined &&
    SETTLED_FIXTURE_STATUSES.has(completionEngineStatus(stageKind, gf)) &&
    gf.home_entrant_id !== null &&
    (gf.outcome as { winner?: string } | null)?.winner === gf.home_entrant_id;
  const owed = gfChampionIsHome ? rows.filter((r) => r.ext_key !== "gf-reset") : rows;
  return unsettledCount(stageKind, opts.roundNo === undefined ? owed : owed.filter((r) => r.round_no === opts.roundNo));
}
