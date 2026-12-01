import "server-only";
// W6 app PR B, Task 5 (X-DE-11, X-DE-12; owner rulings 293, 298; design §4.2): the double-elimination grand-final RESET row, written once.
//
// **A reset row is seated if and only if it is owed.** Whether it is owed is the engine's one answer (`resetOwed`: GF1 settled with no
// walkover over a finalist, won by the entrant the losers' lane delivered, never by seat order, RB6-D6). `settleReset` is the ONLY writer of the
// row's form and runs wherever GF1's settled state can change - after the seat fill in every resolver pass, after a take-back's release, and first
// thing in Complete - so every reader (the completion read, the open count, `unsettledCount`, auto-advance, Complete's guard) reads the STORED row,
// never a derivation of GF1 and its home seat (six of them before this task).
//
//   GF1 unsettled                           -> "if needed": scheduled, no outcome, both seats empty, labels as generated; a slot it holds stays (RB6-G8).
//   GF1 settled, reset owed                 -> both finalists seated at GF1's own winner / loser edges, scheduled; the slot it holds stays.
//   GF1 settled, reset not owed             -> PR A's stored-void line (`isStoredVoidLine`: abandoned, no outcome, no seats, no event); its slot released.
//   the reset begun, held or played         -> never touched (a played reset is a result; RB6-G9 refuses a correction that would move its winner).
//
// Idempotent: a second call over a settled row finds nothing to write and returns `changed: false` (the `xmin` of the row does not move). Never
// reads `fixtures.conditional` - the key `gf-reset` is the durable fact - and never GF1's home seat.
import { EngineError } from "@seazn/engine/core";
import { SETTLED_FIXTURE_STATUSES, resetOwed } from "@seazn/engine/competition";
import { GRAND_FINAL_EXT_KEY, RESET_EXT_KEY, resetRowFormOrNull, type ResetRowForm, type ResetRowShape } from "@/lib/reset-row";
import { doubleElimRefusal } from "@/server/usecases/double-elim-refusal";
import { hasActiveAbandonSql } from "../recorded-abandon";
import { drawnLabel } from "../fed-seats";
import { bracketFixturesOf, type BracketFixtureRow } from "./bracket-stage";
import type { Tx } from "./types";

export interface SettleResetResult {
  /** The stage's reset row, or null when it has none (setting off, a knockout, an unknown stage). */
  resetFixtureId: string | null;
  /** The form the row is in after the call (null: no reset row, or a shape outside the four forms, which is left alone). */
  form: ResetRowForm | null;
  /** The call wrote the row. A second call over the same state is `false`. */
  changed: boolean;
  /** The slot (time, venue, court, pin) a now-unneeded reset gave back - reported exactly once, by the call that released it. */
  releasedSlot: { fixtureId: string } | null;
}

const NONE: SettleResetResult = { resetFixtureId: null, form: null, changed: false, releasedSlot: null };

/** What a stage's STORED reset row reads as: one of the four forms, `"no_row"` (the setting off, a knockout), or `"unreadable"` (a shape outside
 *  the four, e.g. an owed reset the organiser abandoned on the record: abandoned, no outcome, both seats held). */
export type ResetRowRead = ResetRowForm | "no_row" | "unreadable";

/** Read-only: the form a stage's STORED reset row is in, for a caller that must ask "is the reset owed" before it writes - never a derivation from
 *  GF1, and never a second answer beside `settleReset`'s. It never throws on a stored shape (`resetRowFormOrNull`): a caller that is not the reset's
 *  writer must not 500 on a state the organiser's own actions can leave, it names the odd shape and leaves the line to the organiser. */
export async function readResetForm(tx: Tx, stageId: string): Promise<ResetRowRead> {
  const [row] = await tx<ResetRowShape[]>`
    select status, outcome, home_entrant_id, away_entrant_id from fixtures where stage_id = ${stageId} and ext_key = ${RESET_EXT_KEY}`;
  if (row === undefined) return "no_row";
  return resetRowFormOrNull(row) ?? "unreadable";
}

/**
 * App PR B Task 7 (X-DE-12, RB6-G7, owner ruling 298): an owed reset cannot be settled without a result. Called by the append funnel before it records
 * a `core.abandon` on ANY fixture (every door - the console and pad Abandon, the API's events and import routes, the organiser's No result, the
 * withdrawal cascade's expunge - writes through that one funnel), so no door re-derives "owed": the answer is this stage's STORED reset row, read
 * through `readResetForm` (Task 5), and never GF1's winner or a seat.
 *
 * Throws RESET_OWED_NEEDS_A_RESULT only when the fixture IS the stage's reset row (its `ext_key`, never `fixtures.conditional`) and that row's stored
 * form is `owed`. A reset that is "if needed", not owed or played, an unreadable shape (a row an older build left abandoned), and every other fixture
 * pass - the engine's own answer stands. Reads only: it never writes, so a refusal leaves the row, the ledger and the stage as they were.
 */
export async function assertResetNotOwed(tx: Tx, fixtureId: string): Promise<void> {
  const [row] = await tx<{ stage_id: string; ext_key: string | null }[]>`select stage_id, ext_key from fixtures where id = ${fixtureId}`;
  if (row === undefined || row.ext_key !== RESET_EXT_KEY) return;
  if ((await readResetForm(tx, row.stage_id)) === "owed") throw doubleElimRefusal("RESET_OWED_NEEDS_A_RESULT");
}

/** The statuses of a reset row `settleReset` may write: scheduled ("if needed", or owed and not begun) and abandoned (the stored void). A begun,
 *  held or played reset is a live match or a result, and is read as it is. Never a held (`needs_decision`) one: it has an outcome. */
const WRITABLE_STATUSES: ReadonlySet<string> = new Set(["scheduled", "abandoned"]);

interface ResetStageRow extends BracketFixtureRow {
  seq_in_round: number;
  /** Any of time, venue, court or the pin is set: the slot RB6-G8 lets an "if needed" row hold. */
  holds_slot: boolean;
}

/** Every row of the stage, as the engine's bracket read needs it (the completion read's columns, the reset's own and whether a row holds a slot).
 *  The ONE select of `settleReset` and `grandFinalHasResult`, so the two read GF1's state the same way. */
async function loadResetStageRows(tx: Tx, stageId: string): Promise<ResetStageRow[]> {
  return tx<ResetStageRow[]>`
    select f.id, f.status, f.round_no, f.seq_in_round, f.home_entrant_id, f.away_entrant_id, f.outcome, f.ext_key, f.joint_winners_at,
           f.winner_to_fixture, f.winner_to_slot, f.loser_to_fixture, f.loser_to_slot,
           (f.scheduled_at is not null or f.court_id is not null or f.venue_id is not null or f.schedule_locked) as holds_slot,
           ${hasActiveAbandonSql(tx)} as has_active_abandon,
           ${hasActiveAbandonSql(tx, "f", { expunge: true })} as expunged,
           ${hasActiveAbandonSql(tx, "f", { noResult: true })} as no_result
      from fixtures f where f.stage_id = ${stageId}
     order by f.round_no, f.seq_in_round`;
}

/**
 * App PR B Task 9 (X-DE-9, RB6-G3; owner ruling 305(a)): whether the stage's FIRST grand final (GF1, `ext_key` `gf`) has a result - ANY settled state of it,
 * read through the engine's own `SETTLED_FIXTURE_STATUSES` over the bracket the stored rows rebuild, exactly as `settleReset` reads "GF1 settled": played,
 * a walkover, joint winners, the vacant title (a double walkover), an abandon on the record. `false` for a stage with no GF1 row (not drawn yet). The reset
 * setting is locked the moment this is true. Reads only.
 */
export async function grandFinalHasResult(tx: Tx, stageId: string): Promise<boolean> {
  const rows = await loadResetStageRows(tx, stageId);
  const grandFinalRow = rows.find((r) => r.ext_key === GRAND_FINAL_EXT_KEY);
  if (grandFinalRow === undefined) return false;
  const grandFinal = bracketFixturesOf(rows, "double_elim").find((b) => b.id === grandFinalRow.id);
  if (grandFinal === undefined) {
    throw new EngineError("CONFIG_INVALID", `stage ${stageId}: the grand final ${grandFinalRow.id} is not in the bracket its rows rebuild`, { stageId, reason: "grand_final_missing", fixtureId: grandFinalRow.id });
  }
  return SETTLED_FIXTURE_STATUSES.has(grandFinal.status);
}

/** Make the stage's reset row what the grand final's stored state says it is. Inside the caller's transaction, which already holds the
 *  division's locks (an append, a refreeze, the resolver pass, Complete). A stage with no reset row costs one small read. */
export async function settleReset(tx: Tx, stageId: string): Promise<SettleResetResult> {
  const [stage] = await tx<{ kind: string; timing: string | null; has_reset: boolean }[]>`
    select s.kind, s.progression ->> 'timing' as timing,
           exists (select 1 from fixtures f where f.stage_id = s.id and f.ext_key = ${RESET_EXT_KEY}) as has_reset
      from stages s where s.id = ${stageId}`;
  if (stage === undefined || stage.kind !== "double_elim" || !stage.has_reset) return NONE;

  const rows = await loadResetStageRows(tx, stageId);
  const reset = rows.find((r) => r.ext_key === RESET_EXT_KEY);
  if (reset === undefined) return NONE;

  // The engine's own reading: it needs `conditional` on the reset, the feeds on it and on GF1, and `bracket` on GF1's sources - all of which
  // `bracketFixturesOf` rebuilds from the stored rows exactly as the completion read does. It throws CONFIG_INVALID on a wiring bug.
  const built = bracketFixturesOf(rows, "double_elim");
  const owed = resetOwed(built);
  const resetBuilt = built.find((b) => b.id === reset.id)!;
  const grandFinalId = resetBuilt.homeFrom?.fixtureId;
  const grandFinal = built.find((b) => b.id === grandFinalId);
  const grandFinalRow = rows.find((r) => r.id === grandFinalId);
  if (grandFinal === undefined || grandFinalRow === undefined) {
    throw new EngineError("CONFIG_INVALID", `stage ${stageId}: the reset ${reset.id} is not fed by a grand final of this stage`, { stageId, reason: "reset_feed_invalid", fixtureId: reset.id });
  }
  const settled = SETTLED_FIXTURE_STATUSES.has(grandFinal.status);

  // Only an unbegun reset is ever written: scheduled ("if needed", or owed and not started), or the stored void. A begun, held or played one is
  // a result or a live match, and is read as it is.
  const writable = reset.outcome == null && WRITABLE_STATUSES.has(reset.status) && !(reset.status === "abandoned" && reset.has_active_abandon);
  const current = resetRowFormOrNull(reset);
  if (!writable) return { resetFixtureId: reset.id, form: current, changed: false, releasedSlot: null };

  const label = (side: "winner" | "loser") => drawnLabel({ timing: stage.timing, round_no: grandFinalRow.round_no, seq_in_round: grandFinalRow.seq_in_round }, side);
  const drawn = (ref: typeof resetBuilt.homeFrom) => (ref === undefined ? null : label(ref.side));

  if (owed) {
    // Both finalists, at the edges GF1 itself wires (never by which side was home): GF1's winner and GF1's loser.
    const seat = { 1: null as string | null, 2: null as string | null };
    for (const [to, slot, entrant] of [
      [grandFinalRow.winner_to_fixture, grandFinalRow.winner_to_slot, grandFinal.winner],
      [grandFinalRow.loser_to_fixture, grandFinalRow.loser_to_slot, grandFinal.loser],
    ] as const) {
      if (to !== reset.id || (slot !== 1 && slot !== 2) || entrant === undefined) {
        throw new EngineError("CONFIG_INVALID", `stage ${stageId}: an owed reset ${reset.id} is not fed by both of the grand final's edges`, { stageId, reason: "reset_feed_invalid", fixtureId: reset.id });
      }
      seat[slot] = entrant;
    }
    const seated = reset.status === "scheduled" && reset.home_entrant_id === seat[1] && reset.away_entrant_id === seat[2];
    if (seated) return { resetFixtureId: reset.id, form: "owed", changed: false, releasedSlot: null };
    const wrote = await tx<{ id: string }[]>`
      update fixtures set home_entrant_id = ${seat[1]}, away_entrant_id = ${seat[2]}, home_slot_label = null, away_slot_label = null,
                          status = 'scheduled', outcome = null
       where id = ${reset.id} and outcome is null and status in ${tx([...WRITABLE_STATUSES])} returning id`;
    return { resetFixtureId: reset.id, form: "owed", changed: wrote.length === 1, releasedSlot: null };
  }

  const homeLabel = drawn(resetBuilt.homeFrom);
  const awayLabel = drawn(resetBuilt.awayFrom);
  const seatsEmpty = reset.home_entrant_id === null && reset.away_entrant_id === null;

  if (settled) {
    // Not owed: the stored void line. Already one and holding no slot = nothing to write.
    if (current === "not_owed" && !reset.holds_slot) return { resetFixtureId: reset.id, form: "not_owed", changed: false, releasedSlot: null };
    const wrote = await tx<{ id: string }[]>`
      update fixtures set home_entrant_id = null, away_entrant_id = null,
                          home_slot_label = ${homeLabel === null ? null : tx.json(homeLabel as never)},
                          away_slot_label = ${awayLabel === null ? null : tx.json(awayLabel as never)},
                          status = 'abandoned', outcome = null,
                          scheduled_at = null, court_id = null, venue_id = null, schedule_locked = false
       where id = ${reset.id} and outcome is null and status in ${tx([...WRITABLE_STATUSES])} returning id`;
    return { resetFixtureId: reset.id, form: "not_owed", changed: wrote.length === 1, releasedSlot: wrote.length === 1 && reset.holds_slot ? { fixtureId: reset.id } : null };
  }

  // GF1 unsettled: "if needed". Already is = nothing to write; the slot it holds stays.
  if (current === "if_needed" && seatsEmpty) return { resetFixtureId: reset.id, form: "if_needed", changed: false, releasedSlot: null };
  const wrote = await tx<{ id: string }[]>`
    update fixtures set home_entrant_id = null, away_entrant_id = null,
                        home_slot_label = ${homeLabel === null ? null : tx.json(homeLabel as never)},
                        away_slot_label = ${awayLabel === null ? null : tx.json(awayLabel as never)},
                        status = 'scheduled', outcome = null
     where id = ${reset.id} and outcome is null and status in ${tx([...WRITABLE_STATUSES])} returning id`;
  return { resetFixtureId: reset.id, form: "if_needed", changed: wrote.length === 1, releasedSlot: null };
}
