import "server-only";
// W7a app PR B Task 8 (X-AM-7; RB7-A8, A12, O6, O8, O9, E13, E15; FX-G12): the americano redraw DRIVER. A late join or an early leave
// changes the present field; this reads the stage's stored rounds under the division lock, asks the pure planner
// (`planAmericanoRedraw`, lib/americano-redraw.ts) what the rounds with no started fixture become, and writes that plan in the caller's
// transaction. The plan is computed before the first write.
//
//  - `patch`: rows deleted first (recorded as `fixtures_cleared` so Undo can put them back, their queued board invites ended), then rows
//    UPDATED in place to their new pairs - the slot (time, court) kept - then the keys the redraw added inserted, unslotted (the next
//    Auto-schedule places them); a `pair` entrant the redraw left on no fixture is deleted (O9: no stale seat anywhere);
//  - `cancel_rest` (E13, fewer than 4 present): every unstarted row is cancelled, so the stage can be completed;
//  - both append a `fixtures_generated` row (`reason: "americano_redraw"`, the stage's same `draw_seed`, A8; `fixture_ids` = the rows
//    inserted, Undo's contract), then an `americano_redraw` UNDO BARRIER (fix round 1, I1; history/barriers.ts): the in-place updates are
//    recorded by no step, so an Undo of the cleared/generated rows would seat one person twice in a round. Undo refuses, naming the way out.
//
// A mexicano is drawn one round at a time, so only its OPEN round (drawn, no match of it started) moves: `redrawMexicanoOpenRound` draws it
// again, whole, over the present field (fix round 1, I2/I3: designer's call 314 / RB7-O1, O8 - a leaver's unstarted court is drawn without
// her, never expunged, so the three others play), with the same records and barrier; below four present it is cancelled (E13).
//
// Locks, in the house order (`division:` -> stage seats -> `fixture:` -> `division-config:`): `division:` first (Generate, the no-show, the
// cascade's lock row and every roster writer take it), the stage's seats, every fixture of the stage, then `division-config:` EXCLUSIVE -
// a first event takes it SHARED after its fixture lock and before it freezes (append-event.ts), so a match cannot start between the
// started read below and the write that moves its players. This holder takes no lock after it.
import { drawMexicanoRound, redrawAmericano } from "@seazn/engine/scheduling";
import { randomUUID } from "node:crypto";
import { planAmericanoRedraw, redrawFromRound, type AmericanoRedrawPlan, type StoredAmericanoRow } from "@/lib/americano-redraw";
import { americanoEngineRefusal } from "@/lib/americano-engine-refusal";
import { AMERICANO_COURT_UNREADABLE_REASON } from "@/lib/americano-door";
import { HttpError } from "@/lib/errors";
import { log } from "@/server/logger";
import { BOARD_SETTLED_REASON, FIXTURE_DELETED_REASON } from "@/server/email-outbox/cancel";
import { lockStageSeats } from "@/server/engine-db/fed-seats";
import { hasActiveAbandonSql } from "@/server/engine-db/recorded-abandon";
import { americanoFieldAt, americanoFieldEntrantSql, mexicanoDrawInput } from "../americano";
import { cancelBoardInvites } from "../external-play/cancel-invites";
import { insertFixtureRows } from "../fixture-insert";
import { appendUndoBarrierRow } from "../swiss-late-entry";
import { fixtureStartedSql } from "../fixture-started-sql";
import { americanoDrawSeed, pairEntrantsFor } from "./generators";
import { appendFixturesGenerated, recordFixturesCleared } from "./helpers";
import type { Tx } from "./types";

export const AMERICANO_REDRAW_REASON = "americano_redraw";

interface StoredRow extends StoredAmericanoRow {
  seq_in_round: number;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
}

/** The stage's rows as the planner reads them, under the caller's locks: the started predicate, the expunge, the persons of both pairs. */
async function readRows(tx: Tx, stageId: string): Promise<StoredRow[]> {
  return tx<StoredRow[]>`
    select f.id, f.ext_key, f.round_no, f.seq_in_round, f.status, f.home_entrant_id, f.away_entrant_id,
           ${fixtureStartedSql(tx, "f")} as started,
           ${hasActiveAbandonSql(tx, "f", { expunge: true })} as expunged,
           array(select em.person_id from entrant_members em where em.entrant_id = f.home_entrant_id order by em.person_id) as home_persons,
           array(select em.person_id from entrant_members em where em.entrant_id = f.away_entrant_id order by em.person_id) as away_persons
      from fixtures f
     where f.stage_id = ${stageId}
     order by f.round_no, f.seq_in_round`;
}

/** The house lock order over one session (`division:` -> stage seats -> every `fixture:` -> `division-config:` EXCLUSIVE), so no match of
 *  the stage can start between a caller's started read and its write. Re-entrant: a caller may take it before a redraw takes it again. */
export async function lockAmericanoSession(tx: Tx, stageId: string, divisionId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
  await lockStageSeats(tx, stageId);
  const ids = await tx<{ id: string }[]>`select id from fixtures where stage_id = ${stageId} order by id`;
  for (const { id } of ids) await tx`select pg_advisory_xact_lock(hashtext(${"fixture:" + id}))`;
  await tx`select pg_advisory_xact_lock(hashtext(${"division-config:" + divisionId}))`;
}

/** I1: the redraw's undo barrier, appended LAST - after its `fixtures_generated` row - so an Undo of that row (or of anything before it)
 *  crosses it and is refused (`AMERICANO_REDRAW_NOT_UNDOABLE`). Every redraw writes one, whichever door caused it, with the user who
 *  caused it (T15 F14, review m-18; null: an arrival nobody signed in caused, or an API key). */
function appendRedrawBarrier(tx: Tx, divisionId: string, stageId: string, kind: string, fromRound: number | null, actorId: string | null): Promise<void> {
  return appendUndoBarrierRow(tx, divisionId, "americano_redraw", { stage_id: stageId, kind, from_round: fromRound }, actorId);
}

/**
 * Redraw an americano stage's rounds with no started fixture for the field present at the first of them (`americanoFieldAt`), in the
 * caller's transaction, and answer the plan it wrote. A mexicano (drawn one round at a time: its next draw reads the field) and a stage
 * with no round drawn are a `noop`. An engine refusal (33 present: AMERICANO_FIELD_CAP) is the app's own answer, nothing written.
 */
export async function redrawAmericanoRemaining(tx: Tx, stageId: string, actorId: string | null): Promise<AmericanoRedrawPlan> {
  const [stage] = await tx<{ division_id: string; kind: string; config: Record<string, unknown> | null }[]>`
    select division_id, kind, config from stages where id = ${stageId}`;
  if (!stage) throw new Error(`redrawAmericanoRemaining: stage ${stageId} not found`);
  const cfg = stage.config ?? {};
  if (stage.kind !== "americano" || cfg.mode === "mexicano") return { kind: "noop" };
  await lockAmericanoSession(tx, stageId, stage.division_id);

  const rows = await readRows(tx, stageId);
  if (rows.length === 0) return { kind: "noop" };
  const lastRound = Math.max(...rows.map((r) => r.round_no));
  const rounds = typeof cfg.rounds === "number" ? cfg.rounds : lastRound;
  const courtCount = typeof cfg.courtCount === "number" ? cfg.courtCount : Math.max(...rows.map((r) => r.seq_in_round));
  const field = await americanoFieldAt(tx, stageId, redrawFromRound(rows));
  const drawSeed = await americanoDrawSeed(tx, stageId);
  let plan: AmericanoRedrawPlan;
  try {
    plan = planAmericanoRedraw({ rows, present: field.present, courtCount, rounds, sitOuts: field.rotation, drawSeed }, redrawAmericano);
  } catch (err) {
    throw americanoEngineRefusal(err) ?? err;
  }
  if (plan.kind === "noop") return plan;

  if (plan.kind === "cancel_rest") {
    await tx`update fixtures set status = 'cancelled' where stage_id = ${stageId} and id in ${tx(plan.cancel)}`;
    await cancelBoardInvites(tx, plan.cancel, BOARD_SETTLED_REASON);
    await appendFixturesGenerated(tx, stage.division_id, { stage_id: stageId, fixture_ids: [], reason: AMERICANO_REDRAW_REASON, draw_seed: drawSeed });
    await appendRedrawBarrier(tx, stage.division_id, stageId, plan.kind, null, actorId);
    return plan;
  }

  const byId = new Map(rows.map((r) => [r.id, r]));
  const vacated = new Set<string>();
  for (const id of [...plan.delete, ...plan.update.map((u) => u.id)]) {
    const r = byId.get(id)!;
    for (const e of [r.home_entrant_id, r.away_entrant_id]) if (e !== null) vacated.add(e);
  }
  if (plan.delete.length > 0) {
    await recordFixturesCleared(tx, stage.division_id, stageId, plan.delete);
    await cancelBoardInvites(tx, plan.delete, FIXTURE_DELETED_REASON);
    await tx`delete from fixtures where stage_id = ${stageId} and id in ${tx(plan.delete)}`;
  }
  const pairIds = await pairEntrantsFor(tx, stage.division_id, [...plan.update, ...plan.insert].flatMap((t) => [t.team1, t.team2]));
  const idFor = (p: readonly [string, string]) => pairIds.get([...p].sort().join(","))!;
  // In place: the row keeps its id, key, number and slot; only its pairs move (and a court an earlier cancel_rest cancelled is scheduled again).
  for (const u of plan.update) {
    await tx`
      update fixtures set home_entrant_id = ${idFor(u.team1)}, away_entrant_id = ${idFor(u.team2)}, home_slot_label = null,
                          away_slot_label = null, status = 'scheduled'
       where id = ${u.id} and stage_id = ${stageId}`;
  }
  const newRows = plan.insert.map((i) => ({
    id: randomUUID(),
    stage_id: stageId,
    division_id: stage.division_id,
    pool_id: null,
    round_no: i.round_no,
    seq_in_round: Number(/-c(\d+)$/.exec(i.ext_key)?.[1] ?? NaN),
    home_entrant_id: idFor(i.team1),
    away_entrant_id: idFor(i.team2),
    home_slot_label: null,
    away_slot_label: null,
    ext_key: i.ext_key,
    status: "scheduled",
    outcome: null,
    lane: null,
    is_final: false,
    third_place: false,
    conditional: false,
  }));
  // The engine's key is `am-r{round}-c{court}`; a key that names no court is a broken draw, refused by name before anything is inserted.
  for (const r of newRows) if (!Number.isInteger(r.seq_in_round)) throw new Error(`redrawAmericanoRemaining: key ${r.ext_key} names no court`);
  await insertFixtureRows(tx, newRows);
  // O9: a pair this redraw took off its last fixture is gone with it (a pair is a seat, not an entrant anyone registered).
  if (vacated.size > 0) {
    await tx`
      delete from entrants e
       where e.id in ${tx([...vacated])} and e.kind = 'pair'
         and not exists (select 1 from fixtures f where f.home_entrant_id = e.id or f.away_entrant_id = e.id)`;
  }
  await appendFixturesGenerated(tx, stage.division_id, {
    stage_id: stageId,
    fixture_ids: newRows.map((r) => r.id),
    reason: AMERICANO_REDRAW_REASON,
    draw_seed: drawSeed,
  });
  await appendRedrawBarrier(tx, stage.division_id, stageId, plan.kind, plan.fromRound, actorId);
  return plan;
}

/** The columns a schedule writes on a fixture: what an americano's in-place redraw keeps, and a mexicano's open round carries by court. */
interface CourtSlot {
  seq_in_round: number;
  scheduled_at: Date | null;
  venue: string | null;
  venue_id: string | null;
  court_label: string | null;
  court_id: string | null;
  schedule_source: string | null;
  schedule_locked: boolean;
  officials: unknown;
}

/** What `redrawMexicanoOpenRound` did to the open round. */
export type MexicanoOpenRoundRedraw =
  | { kind: "noop" }
  | { kind: "cancel_rest"; round: number; cancel: string[] }
  | { kind: "redrawn"; round: number; deleted: string[]; inserted: string[] };

/**
 * Fix round 1 (I2, I3; designer's call 314, RB7-O1, O8, O9, O10, E13): a mexicano's OPEN round - its highest drawn round, no match of it
 * started - drawn again, whole, for the field present at it (`americanoFieldAt`: the caller has recorded the leave), in the caller's
 * transaction and under the session's locks: the round's rows recorded as cleared and deleted, the engine's draw of that round
 * (`drawMexicanoRound` over `mexicanoDrawInput`: the same table, history, bye credit and seed as the Generate that drew it; round 1's seeds)
 * inserted at the old round's slots, court by court (T15 F6, review I8: a court the old round did not have is unslotted, as an americano's
 * added key is), a pair left on no fixture deleted, then the ledger rows (`fixtures_generated`, its split for the table's label; the barrier).
 * No score event is written, so a round-1 redraw locks no format (T6b). Fewer than four present: the round is cancelled (E13). A round a
 * match of which has started (read again under the locks), or no round at all, is a `noop`.
 */
export async function redrawMexicanoOpenRound(tx: Tx, stageId: string, round: number, actorId: string | null): Promise<MexicanoOpenRoundRedraw> {
  const [stage] = await tx<{ division_id: string; config: Record<string, unknown> | null }[]>`
    select division_id, config from stages where id = ${stageId}`;
  if (!stage) throw new Error(`redrawMexicanoOpenRound: stage ${stageId} not found`);
  await lockAmericanoSession(tx, stageId, stage.division_id);
  const rows = (await readRows(tx, stageId)).filter((r) => r.round_no === round);
  if (rows.length === 0 || rows.some((r) => r.started)) return { kind: "noop" };
  const ids = rows.map((r) => r.id);
  const field = await americanoFieldAt(tx, stageId, round);
  const cancelRound = async (): Promise<MexicanoOpenRoundRedraw> => {
    await tx`update fixtures set status = 'cancelled' where stage_id = ${stageId} and id in ${tx(ids)}`;
    await cancelBoardInvites(tx, ids, BOARD_SETTLED_REASON);
    await appendFixturesGenerated(tx, stage.division_id, { stage_id: stageId, fixture_ids: [], reason: AMERICANO_REDRAW_REASON });
    await appendRedrawBarrier(tx, stage.division_id, stageId, "cancel_rest", round, actorId);
    return { kind: "cancel_rest", round, cancel: ids };
  };
  if (field.present.length < 4) return cancelRound();
  const cfg = stage.config ?? {};
  const courtCount = typeof cfg.courtCount === "number" ? cfg.courtCount : Math.max(...rows.map((r) => r.seq_in_round));
  const drawSeed = await americanoDrawSeed(tx, stageId);
  // M1: round 1 is by seed when seeds are set - the active field entrants' seeds, by person, as the Generate read them.
  const seeded = round !== 1 ? [] : await tx<{ person_id: string; seed: number }[]>`
    select em.person_id, e.seed from entrants e join entrant_members em on em.entrant_id = e.id
     where e.division_id = ${stage.division_id} and e.seed is not null and e.status in ('registered', 'confirmed')
       and ${americanoFieldEntrantSql(tx, "e")}`;
  const seeds = new Map(seeded.filter((r) => field.present.includes(r.person_id)).map((r) => [r.person_id, r.seed] as const));
  let input: Awaited<ReturnType<typeof mexicanoDrawInput>>;
  try {
    input = await mexicanoDrawInput(tx, stageId, { players: field.present, roundNo: round, courtCount, drawSeed, seeds });
  } catch (err) {
    // T15 F1 (review I1) under ruling B4 I-2 (no fold fault blocks a withdrawal): a court the table cannot read never redraws the open round
    // on a table short of its points - the round is cancelled instead (as below four present) and the leave goes through; the next draw
    // (Draw next round) refuses by name until the court reads again.
    if (err instanceof HttpError && err.extra?.reason === AMERICANO_COURT_UNREADABLE_REASON) {
      log.warn({ err, stageId, round }, "mexicano open round not redrawn: a court is unreadable; the round is cancelled");
      return cancelRound();
    }
    throw err;
  }
  let drawn: ReturnType<typeof drawMexicanoRound>;
  try {
    drawn = drawMexicanoRound(input);
  } catch (err) {
    throw americanoEngineRefusal(err) ?? err;
  }
  const vacated = new Set(rows.flatMap((r) => [r.home_entrant_id, r.away_entrant_id]).filter((e): e is string => e !== null));
  const slots = await tx<CourtSlot[]>`
    select seq_in_round, scheduled_at, venue, venue_id, court_label, court_id, schedule_source, schedule_locked, officials
      from fixtures where stage_id = ${stageId} and id in ${tx(ids)}`;
  await recordFixturesCleared(tx, stage.division_id, stageId, ids);
  await cancelBoardInvites(tx, ids, FIXTURE_DELETED_REASON);
  await tx`delete from fixtures where stage_id = ${stageId} and id in ${tx(ids)}`;
  const pairIds = await pairEntrantsFor(tx, stage.division_id, drawn.matches.flatMap((m) => [m.team1, m.team2]));
  const idFor = (p: readonly [string, string]) => pairIds.get([...p].sort().join(","))!;
  const newRows = drawn.matches.map((m) => ({
    id: randomUUID(),
    stage_id: stageId,
    division_id: stage.division_id,
    pool_id: null,
    round_no: m.roundNo,
    seq_in_round: m.court,
    home_entrant_id: idFor(m.team1),
    away_entrant_id: idFor(m.team2),
    home_slot_label: null,
    away_slot_label: null,
    ext_key: m.id,
    status: "scheduled",
    outcome: null,
    lane: null,
    is_final: false,
    third_place: false,
    conditional: false,
  }));
  await insertFixtureRows(tx, newRows);
  for (const s of slots) {
    await tx`
      update fixtures set scheduled_at = ${s.scheduled_at}, venue = ${s.venue}, venue_id = ${s.venue_id}, court_label = ${s.court_label},
                          court_id = ${s.court_id}, schedule_source = ${s.schedule_source}, schedule_locked = ${s.schedule_locked},
                          officials = ${s.officials === null ? null : tx.json(s.officials as never)}
       where stage_id = ${stageId} and round_no = ${round} and seq_in_round = ${s.seq_in_round}`;
  }
  await tx`
    delete from entrants e
     where e.id in ${tx([...vacated])} and e.kind = 'pair'
       and not exists (select 1 from fixtures f where f.home_entrant_id = e.id or f.away_entrant_id = e.id)`;
  await appendFixturesGenerated(tx, stage.division_id, {
    stage_id: stageId,
    fixture_ids: newRows.map((r) => r.id),
    reason: AMERICANO_REDRAW_REASON,
    draw_seed: drawSeed,
    split_by_draw_seed: drawn.splitByDrawSeed.map((run) => [...run]),
  });
  await appendRedrawBarrier(tx, stage.division_id, stageId, "redrawn", round, actorId);
  return { kind: "redrawn", round, deleted: ids, inserted: newRows.map((r) => r.id) };
}
