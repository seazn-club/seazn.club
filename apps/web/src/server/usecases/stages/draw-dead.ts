import "server-only";
// W6 app PR A, Task 9 (RB6-L1..L4, B6; calls 13, 14, 25, 38): a late entry into a double elimination re-works the draw's dead seats.
//
// The rule that says which seats are dead exists once (`drawDeadSeats`, lib/draw-dead-seats.ts) and the pure plan that compares it with what
// the stage stores exists once (`planDrawReworkOf`, lib/draw-rework.ts). This module is the stored-rows adapter and the only writer of the
// marks after Generate: it reads the stage, asks the pure plan, and applies the answer.
//
// It never calls `drawDeadSeatsOfGen` (generators.ts): that is the GENERATOR's entry point and refuses a dead seat that already holds an
// entrant, which a started bracket's seats do. The stored rows' feeds and the draw's byes are built into `DrawLine`s here, and the plan calls
// `drawDeadSeats` itself.
import type postgres from "postgres";
import { doubleElimLane } from "@/lib/bracket-role";
import { isDrawMark, type DrawLine } from "@/lib/draw-dead-seats";
import { planDrawReworkOf, type DrawRework, type ReworkLine, type StoredMark } from "@/lib/draw-rework";
import { takeBackDrawBye } from "../bracket-lines";
import { fixtureStartedSql } from "../fixture-started-sql";

type Tx = postgres.TransactionSql;

/** The plan took a settled draw bye back whose next line has started: case (1) is closed on it (RB6-L4, call 25). The late entry's decision
 *  reads the same plan first (`lbMovedOn`), so reaching this is a placer that skipped it. Unreachable on 10.0.x (see `LateLine.lbMovedOn`). */
export class DrawReworkBlockedError extends Error {
  constructor(readonly lineId: string) {
    super(`reworkDrawDeadSeats: the re-work would empty ${lineId}, which has started`);
    this.name = "DrawReworkBlockedError";
  }
}

interface StageRow {
  id: string;
  ext_key: string | null;
  round_no: number;
  seq_in_round: number;
  status: string;
  outcome: { kind?: string; reason?: string; winner?: string } | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home_slot_label: unknown;
  away_slot_label: unknown;
  winner_to_fixture: string | null;
  winner_to_slot: number | null;
  loser_to_fixture: string | null;
  loser_to_slot: number | null;
  started: boolean;
}

const labelAt = (r: StageRow, slot: number | null) => (slot === 1 ? r.home_slot_label : slot === 2 ? r.away_slot_label : null);

/** The stage as `planDrawReworkOf` reads it, plus what `reworkDrawDeadSeats` needs to write. */
function readingOf(rows: readonly StageRow[]) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const marks: StoredMark[] = rows.flatMap((r) => [
    ...(isDrawMark(r.home_slot_label) ? [{ lineId: r.id, side: "home" as const }] : []),
    ...(isDrawMark(r.away_slot_label) ? [{ lineId: r.id, side: "away" as const }] : []),
  ]);
  // Feeds: the stored winner/loser edges, inverted onto the seat each one fills. Intra-stage only (an edge to another stage is not in `byId`).
  const homeFrom = new Map<string, DrawLine["homeFrom"]>();
  const awayFrom = new Map<string, DrawLine["awayFrom"]>();
  for (const r of rows) {
    for (const side of ["winner", "loser"] as const) {
      const to = side === "winner" ? r.winner_to_fixture : r.loser_to_fixture;
      const slot = side === "winner" ? r.winner_to_slot : r.loser_to_slot;
      if (to === null || !byId.has(to)) continue;
      (slot === 1 ? homeFrom : slot === 2 ? awayFrom : new Map()).set(to, { id: r.id, side });
    }
  }
  const lines: ReworkLine[] = rows.map((r) => {
    // A DRAW bye: a winners'-bracket round-1 line (`round_no = 1` is that and nothing else) whose LOSER seat the draw marked. The mark is the
    // draw's own record (Generate wrote it from the generator's byes); `isByeLine` and the plain bye label are not, because a departure stamps
    // the same label. A line the late entry already reopened has had its mark removed, so it reads as a match here.
    const loserSeat = r.loser_to_fixture !== null ? byId.get(r.loser_to_fixture) : undefined;
    const bye = r.round_no === 1 && doubleElimLane(r.ext_key) === "WB" && loserSeat !== undefined && isDrawMark(labelAt(loserSeat, r.loser_to_slot));
    const holder = r.home_entrant_id ?? r.away_entrant_id;
    const next = r.winner_to_fixture !== null ? byId.get(r.winner_to_fixture) : undefined;
    const settledBye =
      r.status === "forfeited" &&
      r.outcome?.kind === "award" &&
      r.outcome.reason === "bye" &&
      (r.home_entrant_id === null) !== (r.away_entrant_id === null) &&
      r.outcome.winner === holder &&
      next !== undefined &&
      (r.winner_to_slot === 1 ? next.home_entrant_id : next.away_entrant_id) === holder
        ? { holderId: holder!, nextId: next.id }
        : null;
    return {
      id: r.id,
      bye,
      ...(homeFrom.get(r.id) ? { homeFrom: homeFrom.get(r.id)! } : {}),
      ...(awayFrom.get(r.id) ? { awayFrom: awayFrom.get(r.id)! } : {}),
      void: r.status === "abandoned" && r.outcome === null && r.home_entrant_id === null && r.away_entrant_id === null,
      settledBye,
    };
  });
  return { byId, marks, lines, started: new Set(rows.filter((r) => r.started).map((r) => r.id)) };
}

async function readStage(tx: Tx, stageId: string): Promise<StageRow[]> {
  return tx<StageRow[]>`
    select f.id, f.ext_key, f.round_no, f.seq_in_round, f.status, f.outcome, f.home_entrant_id, f.away_entrant_id,
           f.home_slot_label, f.away_slot_label, f.winner_to_fixture, f.winner_to_slot, f.loser_to_fixture, f.loser_to_slot,
           (${fixtureStartedSql(tx, "f")}) as started
      from fixtures f where f.stage_id = ${stageId}`;
}

/** The stage's draw as stored: id = fixture id; bye = a winners'-bracket round-1 line the DRAW produced as a bye (its loser seat carries the
 *  draw mark); feeds = the stored winner/loser edges inverted, intra-stage only. */
export async function drawLinesOfStage(tx: Tx, stageId: string): Promise<DrawLine[]> {
  return readingOf(await readStage(tx, stageId)).lines.map(({ id, bye, homeFrom, awayFrom }) => ({
    id,
    bye,
    ...(homeFrom ? { homeFrom } : {}),
    ...(awayFrom ? { awayFrom } : {}),
  }));
}

/** The stage read ONCE; `plan(asMatch)` answers for each winners'-bracket round-1 bye without another read (the admission asks it per bye). */
export async function loadDrawRework(tx: Tx, stageId: string): Promise<{ plan: (asMatch?: string) => DrawRework }> {
  const { marks, lines, started } = readingOf(await readStage(tx, stageId));
  return { plan: (asMatch) => planDrawReworkOf(lines, marks, started, asMatch) };
}

/** The difference between the stored marks and the draw's dead seats with `asMatch` (a WB round-1 line id) read as no longer a bye. Reads only;
 *  `lbMovedOn` is `blockedBy !== null`. A thin wrapper over `loadDrawRework` and the pure `planDrawReworkOf`. */
export async function planDrawRework(tx: Tx, stageId: string, asMatch?: string): Promise<DrawRework> {
  return (await loadDrawRework(tx, stageId)).plan(asMatch);
}

/**
 * Applies `planDrawRework(tx, stageId, asMatch)` to the rows as they now stand: take-backs first (`takeBackDrawBye`), then the marks (the seat
 * relabelled to its feeder's match label) and the void state (back to `scheduled`) - the ONLY writer of marks after Generate (call 38: it runs
 * last, after `reopenByeLine`). `asMatch` is the winners'-bracket round-1 line the late entry just reopened; its draw mark is still on the
 * seat its loser feeds, which is how the plan reads it. Returns the ids it changed; a second call returns [] (that line no longer reads as a
 * draw bye, because its loser seat's mark is gone). Throws `DrawReworkBlockedError` when a take-back would empty a started line.
 */
export async function reworkDrawDeadSeats(tx: Tx, stageId: string, asMatch?: string): Promise<string[]> {
  const rows = await readStage(tx, stageId);
  const { byId, marks, lines, started } = readingOf(rows);
  const plan = planDrawReworkOf(lines, marks, started, asMatch);
  if (plan.blockedBy !== null) throw new DrawReworkBlockedError(plan.blockedBy);
  const changed = new Set<string>();
  for (const t of plan.takeBack) {
    await takeBackDrawBye(tx, t.fixtureId);
    changed.add(t.fixtureId);
    changed.add(t.nextId);
  }
  for (const u of plan.unmark) {
    const slot = u.side === "home" ? 1 : 2;
    const feeder = rows.find(
      (r) => (r.winner_to_fixture === u.fixtureId && r.winner_to_slot === slot) || (r.loser_to_fixture === u.fixtureId && r.loser_to_slot === slot),
    );
    if (feeder === undefined) throw new Error(`reworkDrawDeadSeats: the unmarked seat ${u.fixtureId}:${u.side} has no feeder to wait on`);
    const key = feeder.winner_to_fixture === u.fixtureId && feeder.winner_to_slot === slot ? "slot.winner_match" : "slot.loser_match";
    const label = { key, params: { round: feeder.round_no, seq: feeder.seq_in_round } };
    const was = u.side === "home" ? byId.get(u.fixtureId)!.home_slot_label : byId.get(u.fixtureId)!.away_slot_label;
    // Guarded on the label this read saw: a seat that is no longer the draw mark is not this plan's to rewrite.
    const [written] = await tx<{ id: string }[]>`
      update fixtures set
        home_slot_label = case when ${u.side} = 'home' then ${tx.json(label)} else home_slot_label end,
        away_slot_label = case when ${u.side} = 'away' then ${tx.json(label)} else away_slot_label end
      where id = ${u.fixtureId}
        and (case when ${u.side} = 'home' then home_slot_label else away_slot_label end) = ${tx.json(was as never)}::jsonb
      returning id`;
    if (written === undefined) throw new Error(`reworkDrawDeadSeats: the seat ${u.fixtureId}:${u.side} changed under the re-work`);
    changed.add(u.fixtureId);
  }
  for (const id of plan.reopen) {
    const [reopened] = await tx<{ id: string }[]>`
      update fixtures set status = 'scheduled' where id = ${id} and status = 'abandoned' and outcome is null returning id`;
    if (reopened === undefined) throw new Error(`reworkDrawDeadSeats: ${id} is no longer a void line`);
    changed.add(id);
  }
  return [...changed];
}
