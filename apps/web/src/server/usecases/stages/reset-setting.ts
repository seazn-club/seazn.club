import "server-only";
// W6 app PR B, Task 9 (X-DE-9 <- RB6-G1, G2, G3; owner rulings 293, 305(a), 306(a); design §4.1): the grand-final reset is a STAGE SETTING,
// `stages.config.bracketReset` - "Reset if needed" (true) or "Single match" (false). A NEW double elimination is stored `true` (the default is written
// at create, `stage-defaults.ts`, never applied on read). This module is the other two halves:
//
//   `patchDoubleElimStage`   `PATCH /stages/{id}` `{ bracketReset }`: under the division lock, in ONE transaction, the setting is written and the
//                            stored rows are made to agree with it. Refused by name once GF1 has a result (RESET_SETTING_LOCKED; any settled state,
//                            joint and vacant included) and on a stage that is no double elimination (STAGE_NOT_DOUBLE_ELIM). NO ledger row is
//                            written and there is no Undo of a flip: flipping back is the undo (the third-place setting writes none either).
//   `applyResetSetting`      the rows-and-edges half, callable inside any transaction: insert + wire, or delete + unwire, the UNPLAYED reset so the
//                            stored rows agree with the stored setting, then `settleReset`. Idempotent. The history funnel (`stepWrite`) calls it
//                            after EVERY Undo, Redo and save-point restore (a step restores rows by id and knows nothing of the setting), so an Undo
//                            of a Generate cannot leave a reset the Generate never wrote behind, and a snapshot taken before a flip cannot bring a
//                            reset back over a setting that has since turned it off.
//
// The reset row is built the way Generate builds it (the engine's `gf-reset`: round after GF1's, lane `GF`, final, conditional, fed by GF1's winner and
// loser), with the seats where the ENGINE declares them (`generateDoubleElim`'s `homeFrom` / `awayFrom`), never a number typed here. It leaves draw marks
// alone: the reset is no losers'-bracket line and carries none; `reworkDrawDeadSeats` stays the one post-Generate writer of them. A slot a removed reset
// held is released and REPORTED (`released_slot`); turning the setting back on does not restore it - the organiser places the new row again.
import { randomUUID } from "node:crypto";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { generateDoubleElim } from "@seazn/engine/scheduling";
import { EngineError } from "@seazn/engine/core";
import { GRAND_FINAL_EXT_KEY, RESET_EXT_KEY, resetRowFormOrNull } from "@/lib/reset-row";
import { SCHEDULE_LOCKED_CODE, SCHEDULE_LOCKED_MESSAGE } from "@/lib/schedule-lock";
import type { AuthCtx } from "@/server/api-v1/auth";
import { drawnLabel } from "@/server/engine-db/fed-seats";
import { grandFinalHasResult, settleReset } from "@/server/engine-db/competition/reset-row";
import { afterScheduleWrite, divisionLockState } from "../schedule";
import { doubleElimRefusal } from "../double-elim-refusal";
import { fixtureHasResultSql } from "../fixture-results-sql";
import { insertFixtureRows } from "../fixture-insert";
import { STAGE_COLS, type StageRow, type Tx } from "./types";
import { fireStageRevalidate } from "./helpers";

export interface PatchDoubleElimStageResult {
  stage: StageRow;
  /** False: the stored value already equals the request, and nothing was written. */
  changed: boolean;
  /** The reset row this flip inserted (off -> on after Generate); null when it removed one, or there were no lines to change. */
  reset_fixture_id: string | null;
  /** On -> off: the time or court the removed reset held (reported once, by this call). */
  released_slot: { fixture_id: string } | null;
}

export interface ApplyResetSettingResult {
  /** The call wrote a row (an insert, a delete, an edge, or `settleReset`'s own write). A second call over the same state is `false`. */
  changed: boolean;
  /** The slot (time, venue, court, pin) a removed reset held, or one `settleReset` gave back. */
  releasedSlot: { fixtureId: string } | null;
  /** The reset row this call inserted, or null. */
  insertedId: string | null;
  /** Every fixture this call inserted, deleted or re-wired: what a publish after the write names. */
  touchedIds: string[];
}

const NONE: ApplyResetSettingResult = { changed: false, releasedSlot: null, insertedId: null, touchedIds: [] };

/** Where the engine feeds the reset: which seat (1 home, 2 away) GF1's winner lands on, and which its loser does. Read off the generator's own
 *  declaration of the line, once - a number written here would be a second authority for the layout. */
let feeds: { winner: 1 | 2; loser: 1 | 2 } | undefined;
function resetFeeds(): { winner: 1 | 2; loser: 1 | 2 } {
  if (feeds !== undefined) return feeds;
  const reset = generateDoubleElim({ entrants: ["a", "b", "c", "d"], bracketReset: true }).fixtures.find((f) => f.id === RESET_EXT_KEY);
  const seatOf = (side: "winner" | "loser"): 1 | 2 => {
    if (reset?.homeFrom?.fixtureId === GRAND_FINAL_EXT_KEY && reset.homeFrom.side === side) return 1;
    if (reset?.awayFrom?.fixtureId === GRAND_FINAL_EXT_KEY && reset.awayFrom.side === side) return 2;
    throw new Error(`the engine's ${RESET_EXT_KEY} is not fed by the ${side} of ${GRAND_FINAL_EXT_KEY}`);
  };
  feeds = { winner: seatOf("winner"), loser: seatOf("loser") };
  return feeds;
}

interface StageLine {
  id: string;
  ext_key: string | null;
  status: string;
  outcome: unknown;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  round_no: number;
  seq_in_round: number;
  lane: string | null;
  winner_to_fixture: string | null;
  winner_to_slot: number | null;
  loser_to_fixture: string | null;
  loser_to_slot: number | null;
  holds_slot: boolean;
  has_result: boolean;
}

/**
 * Make the stage's stored rows agree with its stored setting, inside the caller's transaction (which holds the division lock): a double elimination
 * with `bracketReset: true` and no reset row gets one inserted (scheduled, unscheduled, unseated) with GF1's two edges wired to it; one with the setting
 * off loses its UNPLAYED, unseated reset (GF1's edges cleared first, the slot it held released and reported); a reset whose grand final is GONE (an
 * orphan: an Undo of a Generate deleted the bracket by the ids the Generate wrote, and not a reset a flip added since) is deleted. It ends by calling
 * `settleReset`, so an inserted row is in the form GF1's state asks for. Never touches a reset that is seated, begun, held or played (a result, or an
 * owed match), and writes nothing on a stage with no lines, on another kind, or on one already in agreement.
 */
export async function applyResetSetting(tx: Tx, stageId: string): Promise<ApplyResetSettingResult> {
  const [stage] = await tx<{ kind: string; division_id: string; config: Record<string, unknown>; timing: string | null }[]>`
    select kind, division_id, config, progression ->> 'timing' as timing from stages where id = ${stageId}`;
  if (stage === undefined || stage.kind !== "double_elim") return NONE;
  const lines = await tx<StageLine[]>`
    select f.id, f.ext_key, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id, f.round_no, f.seq_in_round, f.lane,
           f.winner_to_fixture, f.winner_to_slot, f.loser_to_fixture, f.loser_to_slot,
           (f.scheduled_at is not null or f.court_id is not null or f.venue_id is not null or f.schedule_locked) as holds_slot,
           ${fixtureHasResultSql(tx, "f")} as has_result
      from fixtures f where f.stage_id = ${stageId}`;
  if (lines.length === 0) return NONE;
  const grandFinal = lines.find((l) => l.ext_key === GRAND_FINAL_EXT_KEY);
  const reset = lines.find((l) => l.ext_key === RESET_EXT_KEY);
  const want = stage.config.bracketReset === true;

  let out: ApplyResetSettingResult = NONE;
  if (grandFinal === undefined) {
    // An orphan: the reset's grand final is gone. An unplayed one goes; one holding a result is never destroyed here (no path writes one without a GF1).
    if (reset !== undefined && !reset.has_result) out = await removeReset(tx, null, reset);
    return out;
  }
  if (reset === undefined) {
    if (want) out = await insertReset(tx, stageId, stage, grandFinal);
  } else if (want) {
    wireOrRefuse(grandFinal, reset, stageId);
    if (grandFinal.winner_to_fixture === null) out = await wireGrandFinal(tx, grandFinal.id, reset.id);
  } else if (resetRowFormOrNull({ status: reset.status, outcome: reset.outcome, home_entrant_id: reset.home_entrant_id, away_entrant_id: reset.away_entrant_id }) === "if_needed" && !reset.has_result) {
    out = await removeReset(tx, grandFinal, reset);
  }
  const settled = await settleReset(tx, stageId);
  return {
    changed: out.changed || settled.changed,
    releasedSlot: out.releasedSlot ?? settled.releasedSlot,
    insertedId: out.insertedId,
    touchedIds: settled.changed && settled.resetFixtureId !== null && !out.touchedIds.includes(settled.resetFixtureId) ? [...out.touchedIds, settled.resetFixtureId] : out.touchedIds,
  };
}

/** A reset that is there while the setting is on must be fed by GF1's two edges, or by none (a restore that put a bare row back; the wiring then
 *  follows). One edge, or an edge to another line, is a wiring the app never writes: refused by name, as `settleReset` refuses an owed reset it cannot seat. */
function wireOrRefuse(grandFinal: StageLine, reset: StageLine, stageId: string): void {
  const f = resetFeeds();
  const wired = grandFinal.winner_to_fixture === reset.id && grandFinal.winner_to_slot === f.winner && grandFinal.loser_to_fixture === reset.id && grandFinal.loser_to_slot === f.loser;
  const bare = grandFinal.winner_to_fixture === null && grandFinal.winner_to_slot === null && grandFinal.loser_to_fixture === null && grandFinal.loser_to_slot === null;
  if (!wired && !bare) {
    throw new EngineError("CONFIG_INVALID", `stage ${stageId}: the grand final ${grandFinal.id} is not wired to the reset ${reset.id} by both of its edges`, { stageId, reason: "reset_feed_invalid", fixtureId: reset.id });
  }
}

async function wireGrandFinal(tx: Tx, grandFinalId: string, resetId: string): Promise<ApplyResetSettingResult> {
  const f = resetFeeds();
  const wrote = await tx<{ id: string }[]>`
    update fixtures set winner_to_fixture = ${resetId}, winner_to_slot = ${f.winner}, loser_to_fixture = ${resetId}, loser_to_slot = ${f.loser}
     where id = ${grandFinalId} and winner_to_fixture is null and loser_to_fixture is null returning id`;
  if (wrote.length !== 1) throw new EngineError("CONFIG_INVALID", `the grand final ${grandFinalId} could not be wired to the reset ${resetId}`, { reason: "reset_feed_invalid", fixtureId: resetId });
  return { changed: true, releasedSlot: null, insertedId: null, touchedIds: [grandFinalId] };
}

async function insertReset(tx: Tx, stageId: string, stage: { division_id: string; timing: string | null }, grandFinal: StageLine): Promise<ApplyResetSettingResult> {
  if (grandFinal.winner_to_fixture !== null || grandFinal.loser_to_fixture !== null) {
    throw new EngineError("CONFIG_INVALID", `the grand final ${grandFinal.id} already feeds a line, but the stage has no reset row`, { reason: "reset_feed_invalid", fixtureId: grandFinal.id });
  }
  const f = resetFeeds();
  const node = { timing: stage.timing, round_no: grandFinal.round_no, seq_in_round: grandFinal.seq_in_round };
  const labelOf = (seat: 1 | 2) => {
    const label = drawnLabel(node, f.winner === seat ? "winner" : "loser");
    return label === null ? null : tx.json(label as never);
  };
  const id = randomUUID();
  await insertFixtureRows(tx, [
    {
      id,
      stage_id: stageId,
      division_id: stage.division_id,
      pool_id: null,
      // The engine numbers the reset the round after GF1, in GF1's lane (`bracketToGen`: lane offset + round + 1, counted per lane and round).
      round_no: grandFinal.round_no + 1,
      seq_in_round: 1,
      home_entrant_id: null,
      away_entrant_id: null,
      home_slot_label: labelOf(1),
      away_slot_label: labelOf(2),
      ext_key: RESET_EXT_KEY,
      status: "scheduled",
      outcome: null,
      lane: grandFinal.lane,
      is_final: true,
      third_place: false,
      conditional: true,
    },
  ]);
  await wireGrandFinal(tx, grandFinal.id, id);
  return { changed: true, releasedSlot: null, insertedId: id, touchedIds: [id, grandFinal.id] };
}

async function removeReset(tx: Tx, grandFinal: StageLine | null, reset: StageLine): Promise<ApplyResetSettingResult> {
  if (grandFinal !== null) {
    await tx`
      update fixtures set winner_to_fixture = null, winner_to_slot = null, loser_to_fixture = null, loser_to_slot = null
       where id = ${grandFinal.id} and (winner_to_fixture = ${reset.id} or loser_to_fixture = ${reset.id})`;
  }
  await tx`delete from fixtures where id = ${reset.id}`;
  return {
    changed: true,
    releasedSlot: reset.holds_slot ? { fixtureId: reset.id } : null,
    insertedId: null,
    touchedIds: grandFinal === null ? [reset.id] : [reset.id, grandFinal.id],
  };
}

/**
 * `PATCH /stages/{id}` `{ bracketReset }` (X-DE-9; rulings 293, 305(a), 306(a)). Under the division lock, in one transaction: the stage must be a double
 * elimination (STAGE_NOT_DOUBLE_ELIM), its first grand final must have no result (RESET_SETTING_LOCKED), the value must differ from the stored one (the same
 * value writes nothing), and a flip that would write a line on a frozen timetable is refused by the house's own code (SCHEDULE_LOCKED, as a history step is).
 * Then the config is written and `applyResetSetting` adds or removes the unplayed reset. Before Generate (no lines) only the config changes.
 *
 * The lock is read BEFORE the same-value shortcut, as the third-place setting reads its lock first: a locked stage says it is locked, whatever is asked.
 */
export async function patchDoubleElimStage(auth: AuthCtx, stageId: string, body: { bracketReset: boolean }): Promise<PatchDoubleElimStageResult> {
  const write = await withTenant(auth.orgId, async (tx) => {
    // The lock first (the division id never changes), THEN the stage is read, so every decision below is made on the locked read.
    const [owner] = await tx<{ division_id: string }[]>`select division_id from stages where id = ${stageId}`;
    if (!owner) throw new HttpError(404, "stage not found");
    await tx`select pg_advisory_xact_lock(hashtext(${"division:" + owner.division_id}))`;
    const [stage] = await tx<StageRow[]>`select ${tx(STAGE_COLS)} from stages where id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "double_elim") throw doubleElimRefusal("STAGE_NOT_DOUBLE_ELIM");
    if (await grandFinalHasResult(tx, stageId)) throw doubleElimRefusal("RESET_SETTING_LOCKED");

    const was = stage.config.bracketReset === true;
    if (was === body.bracketReset) return { stage, applied: NONE, changed: false, scope: null };

    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from fixtures where stage_id = ${stageId}`;
    if (n > 0 && (await divisionLockState(tx, stage.division_id)).frozen) throw new HttpError(422, SCHEDULE_LOCKED_MESSAGE, SCHEDULE_LOCKED_CODE);

    const [updated] = await tx<StageRow[]>`
      update stages set config = config || ${tx.json({ bracketReset: body.bracketReset } as never)} where id = ${stageId} returning ${tx(STAGE_COLS)}`;
    const applied = await applyResetSetting(tx, stageId);
    const [division] = await tx<{ competition_id: string }[]>`select competition_id from divisions where id = ${stage.division_id}`;
    return { stage: updated!, applied, changed: true, scope: { divisionId: stage.division_id, competitionId: division!.competition_id } };
  });

  if (write.changed) {
    if (write.scope !== null && write.applied.touchedIds.length > 0) afterScheduleWrite(write.scope.divisionId, write.scope.competitionId, "schedule", write.applied.touchedIds);
    else await fireStageRevalidate(auth.orgId, stageId);
  }
  return {
    stage: write.stage,
    changed: write.changed,
    reset_fixture_id: write.applied.insertedId,
    released_slot: write.applied.releasedSlot === null ? null : { fixture_id: write.applied.releasedSlot.fixtureId },
  };
}
