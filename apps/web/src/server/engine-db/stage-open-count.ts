import "server-only";
import type postgres from "postgres";
import { hasActiveAbandonSql } from "./recorded-abandon";
import { isBracketStageKind, unsettledCount, type StageFinalsRow } from "./stage-finals";

type Tx = postgres.TransactionSql;

interface OpenCountRow extends StageFinalsRow {
  round_no: number | null;
}

/**
 * W6 app PR A Task 6 (call 32, ruling 306(d)): how many of a stage's fixtures auto-advance still waits on, for EVERY stage
 * kind. "Open" is the completion readers' one reading - `unsettledCount` (the engine's `SETTLED_FIXTURE_STATUSES` over
 * `completionEngineStatus`), the count Complete's own guard and the desk already ask - never a status list of its own.
 * So a stored void line (the generator's, a double elimination's draw-dead line, a cascade void, an organiser's online No
 * result) is settled here as it is there; a recorded abandon that decided nobody, and a bracket's held abandon, stay open.
 * W7a (pre-flight F14): the pair-round terminal set `PAIR_ROUND_TERMINAL_STATUSES` (lib/fixture-status.ts) is not a list of its own
 * either - it is the same engine set read over the plain `engineFixtureStatus`, without `completionEngineStatus`'s hold - so it differs
 * from this reading on exactly one row: a recorded abandon that decided nobody, terminal for an americano/mexicano round (RB7-O3 credits
 * it) and open in a table stage. W7a Task 9 (G1): the settle offer's one predicate (`stageSettleOffered`, lib/pair-round-settle.ts) owes an
 * americano/mexicano abandon nothing, so `rowAwaitsSettle` holds no americano row and `unsettledCount`'s americano reading IS that set
 * (stage-finals.test.ts sweeps every status): Draw next round and Finish can never disagree on a round.
 *
 * `opts.roundNo` asks the same question of ONE round of the stage (the round recap: a round is complete when nothing in it is owed).
 *
 * W6 (X-DE-11, ruling 293): a double elimination's bracket reset needs no filter of its own. One the grand final did not earn is the STORED
 * void line `settleReset` wrote (settled here, as every stored void is), one it earned is seated and open, and one not yet knowable is
 * scheduled and open with GF1 - the reset is counted like any other row, from its stored form, never from GF1's winner and home seat.
 *
 * One thing stays on top of that reading, as it was in `maybeAutoAdvance`'s SQL: a withdrawal's EXPUNGE abandon is settled in a table
 * stage (the match left the table, ruling 105) and never reaches a bracket: a bracket answers a withdrawal with a walkover. That is an
 * assumption, so it is a guard: a bracket stage that holds one throws, and the caller logs it and answers "not ready".
 */
export async function stageOpenCount(tx: Tx, stageId: string, stageKind: string, opts: { roundNo?: number } = {}): Promise<number> {
  const rows = await tx<OpenCountRow[]>`
    select f.status, f.outcome, f.round_no,
           ${hasActiveAbandonSql(tx, "f")} as has_active_abandon,
           ${hasActiveAbandonSql(tx, "f", { expunge: true })} as expunged,
           ${hasActiveAbandonSql(tx, "f", { noResult: true })} as no_result
      from fixtures f where f.stage_id = ${stageId}`;
  if (isBracketStageKind(stageKind) && rows.some((r) => r.expunged)) {
    throw new Error("maybeAutoAdvance: a bracket stage holds an expunge abandon");
  }
  return unsettledCount(stageKind, opts.roundNo === undefined ? rows : rows.filter((r) => r.round_no === opts.roundNo));
}
