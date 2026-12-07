import "server-only";
// W7a app PR B Task 8 (X-AM-7; RB7-O5–O10, B7, B9, E13, E14; owner rulings 314, 321): a drawn americano or mexicano session's field
// changing while it runs - a late arrival (an organiser's add, a Reinstate) and an early leaver (the withdrawal cascade).
//
//  - JOIN (O5, O7, B9): the player is in the field from the round a late joiner joins before (`lateJoinRound`: an americano's first round
//    with no started fixture from there on, a mexicano's next draw), with the present field's fewest sit-outs as their baseline
//    (`joinerSitOutBaseline` over the present players' rotations, B9). A re-join RETURNS (fix round 1, I5: `writeJoin` keeps the original
//    join and its earned byes, `returned_before_round` marks the way back). An americano then redraws
//    its unstarted rounds to seat them (`redrawAmericanoRemaining`, O6); a mexicano draws them in at its next round (O7) - before Start that
//    is round 1, drawn again with them (T15 F6, ruling m-17: `redrawMexicanoOpenRound`). More than 32
//    present is refused by name before anything is written (E14: AMERICANO_FIELD_CAP, the setup's guidance).
//  - LEAVE (O8, O9, E13): the last round the player was in the field for is recorded (`writeLeave`): an americano's last round holding a
//    started fixture (its later rounds are redrawn without them; below four present they are cancelled), a mexicano's highest drawn round
//    once a match of it has started, else the round before it - and that open round is drawn again without her (fix round 1, I2/I3:
//    `redrawMexicanoOpenRound`, designer's call 314; before Start too). The cascade then settles their courts in the rounds they stayed for
//    (withdrawal.ts).
//
// Both run in the caller's transaction, under the `division:` lock, so the field read, the row and the redraw are one atomic step.
import { joinerSitOutBaseline, AMERICANO_MAX_PLAYERS } from "@seazn/engine/scheduling";
import postgres from "postgres";
import { EngineError } from "@seazn/engine/core";
import { withTenant, type Tx } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { HttpError } from "@/lib/errors";
import { log } from "@/server/logger";
import { americanoLeaveRound, lateJoinRound, openRoundRedrawOwed } from "@/lib/americano-presence-rules";
import type { AmericanoLateJoin } from "@/lib/americano-late-join-notice";
import { AMERICANO_ENGINE_REFUSAL_EN, AMERICANO_FIELD_CAP } from "@/lib/americano-engine-refusal";
import type { AmericanoLateEntryResult } from "@/server/api-v1/schemas";
import { americanoFieldAt, americanoFieldEntrantSql } from "./americano";
import { writeJoin, writeLeave, writeWaiting } from "./americano-presence";
import { fixtureStartedSql } from "./fixture-started-sql";
import { AMERICANO_LATE_ENTRY_NEEDS_PERSON, AMERICANO_LATE_ENTRY_NEEDS_PERSON_EN, AMERICANO_ROSTER_LOCKED, AMERICANO_ROSTER_LOCKED_EN } from "@/lib/americano-setup-refusals";
import { WITHDRAWAL_CASCADE_LOCK_PREFIX } from "./withdrawal-cascade-lock";
import { divisionHasStarted, lockAmericanoSession, redrawAmericanoRemaining, redrawMexicanoOpenRound, refoldStageTable } from "./stages";

interface DrawnStage {
  id: string;
  division_id: string;
  mode: "americano" | "mexicano";
  rounds: number | null;
}

/** The division's americano/mexicano stages that hold a drawn round and are not complete: the sessions a field change reaches. */
async function drawnSessions(tx: Tx, divisionId: string): Promise<DrawnStage[]> {
  const rows = await tx<{ id: string; division_id: string; config: Record<string, unknown> | null }[]>`
    select s.id, s.division_id, s.config from stages s
     where s.division_id = ${divisionId} and s.kind = 'americano' and s.status <> 'complete'
       and exists (select 1 from fixtures f where f.stage_id = s.id)
     order by s.seq`;
  return rows.map((s) => ({
    id: s.id,
    division_id: s.division_id,
    mode: s.config?.mode === "mexicano" ? "mexicano" : "americano",
    rounds: typeof s.config?.rounds === "number" ? s.config.rounds : null,
  }));
}

/** The drawn sessions, read again under `division:` - taken only when an unlocked read finds one, so an add or a withdrawal in a division
 *  with no drawn americano never queues on its division lock (swiss-late-entry's review m7). A session drawn between the two reads is
 *  drawn by Generate under that same lock, which reads the field this transaction has not committed yet: it is not this writer's. */
async function lockedSessions(tx: Tx, divisionId: string): Promise<DrawnStage[]> {
  if ((await drawnSessions(tx, divisionId)).length === 0) return [];
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
  return drawnSessions(tx, divisionId);
}

/** The one person behind a field entrant (`americanoFieldEntrantSql`: not a minted pair, exactly one member); null for any other entrant
 *  (a real team of several is refused at Generate by name, and seats nobody here). */
async function fieldPersonOf(tx: Tx, entrantId: string): Promise<string | null> {
  const [row] = await tx<{ person_id: string }[]>`
    select em.person_id from entrants e join entrant_members em on em.entrant_id = e.id
     where e.id = ${entrantId} and ${americanoFieldEntrantSql(tx, "e")}`;
  return row?.person_id ?? null;
}

async function roundsOf(tx: Tx, stageId: string): Promise<{ round_no: number; started: boolean }[]> {
  return tx<{ round_no: number; started: boolean }[]>`
    select f.round_no, ${fixtureStartedSql(tx, "f")} as started from fixtures f where f.stage_id = ${stageId} and f.round_no is not null`;
}

/** What an add would redraw in the division's drawn session (app PR B Task 10; R24 pick 6 "A"; RB7-O5, O6): the round a late
 *  joiner joins before (`lateJoinRound`, the writer's own rule) and the session's last round (`config.rounds`, else its highest drawn
 *  round - the `redrawn.to_round` the add answers). `firstRound > lastRound`: every round has started, so nothing is redrawn and the
 *  add is admitted with `redrawn: null`. A mexicano drawn and NOT STARTED redraws its round 1 to seat a joiner (m-17), so it has a plan too (T15 fix
 *  round 2, B-4): that one round. "mexicano": one is drawn and its next draw takes the joiner (T15 F10: nothing is redrawn). Null: no drawn session is open.
 *  The Entrants tab's read, for the add form's notice before saving. Unlocked: a notice, not the write. */
export async function readAmericanoLateJoin(auth: AuthCtx, divisionId: string): Promise<AmericanoLateJoin | null> {
  return withTenant(auth.orgId, async (tx) => {
    const sessions = await drawnSessions(tx, divisionId);
    const stage = sessions.find((s) => s.mode === "americano");
    if (stage === undefined) {
      const [mexicano] = sessions;
      if (mexicano === undefined) return null;
      const drawn = await roundsOf(tx, mexicano.id);
      const joins = lateJoinRound("mexicano", drawn, await divisionHasStarted(tx, divisionId));
      return drawn.some((r) => r.round_no === joins) ? { firstRound: joins, lastRound: joins } : "mexicano";
    }
    const rows = await roundsOf(tx, stage.id);
    return { firstRound: lateJoinRound("americano", rows), lastRound: stage.rounds ?? Math.max(0, ...rows.map((r) => r.round_no)) };
  });
}

/** T15 F11 (review I13): what `admitAmericanoLateEntrant` would refuse of arrivals not written yet, for the import's preview and its commit's
 *  named refusal. `started`: an entrant that is not exactly one person is refused. `present`: each drawn session's field at the round a
 *  late joiner joins before, which holds at most `AMERICANO_MAX_PLAYERS`. Null: no drawn session is open. Unlocked: the write asks again. */
export async function readAmericanoArrivalLimits(tx: Tx, divisionId: string): Promise<{ started: boolean; present: ReadonlySet<string>[] } | null> {
  const sessions = await drawnSessions(tx, divisionId);
  if (sessions.length === 0) return null;
  const started = await divisionHasStarted(tx, divisionId);
  const present: ReadonlySet<string>[] = [];
  for (const stage of sessions) {
    const joinsBefore = lateJoinRound(stage.mode, await roundsOf(tx, stage.id), started);
    present.push(new Set((await americanoFieldAt(tx, stage.id, joinsBefore)).present));
  }
  return { started, present };
}

/** T15 F10 (review m-13): whether a Reinstate just put back an entrant the division's drawn session cannot seat - not exactly one person,
 *  after Start. `admitAmericanoLateEntrant` leaves it out (never refused: the entrant was there before), so the reply says so instead. */
export async function americanoReinstateUnseated(tx: Tx, divisionId: string, entrantId: string): Promise<boolean> {
  return (await drawnSessions(tx, divisionId)).length > 0 && (await divisionHasStarted(tx, divisionId)) && (await fieldPersonOf(tx, entrantId)) === null;
}

/**
 * A late arrival into the division's drawn americano/mexicano session: `entrantId` has just entered the field, in the caller's transaction.
 * Every door calls it (fix round 1, I4; O5 is door-agnostic): an organiser's add, a Reinstate, a registration confirm and an import commit.
 * Null when the division has no drawn session open or the entrant is not one player.
 *
 * App PR B Task 10 fix round 2 (m5, ruling "Task 10 m5"): `unseatable: "refuse"` (an ADD - the organiser's add and the import commit)
 * refuses by name, 422 AMERICANO_LATE_ENTRY_NEEDS_PERSON, an entrant the session cannot seat (not exactly one person: a name with no
 * person, a pair, a team) once the division has started - nothing written, instead of a player who sits out the whole night unsaid. Before
 * Start, and for a Reinstate (the default, "ignore"), such an entrant is left out as before (null).
 *
 * E14 at 33 present: `overCap: "refuse"` (the organiser's doors and the import - one transaction, nothing written) refuses by name;
 * `"skip"` (a registration confirm: a payment that has moved cannot be un-taken by a 422, and a webhook that throws is redelivered for
 * ever) seats them nowhere, logged: they wait (fix round 4, `writeWaiting`), and the next place that frees is theirs (`seatLongestWaiting`).
 *
 * `replaces` (fix round 4, I-1): a registration's withdrawal after Start promoted them, and its table withdrawal comes next. In a mexicano with a round
 * drawn they wait for that leave, at any field size: it draws the open round again, and that draw seats them (RB7-O7, `recordAmericanoLeave`). Admitted
 * now they would join the round after, and eight on two courts would be drawn for seven on one. Were the leave never to come, the next draw takes them.
 * An americano seats them now: its leave redraws the rounds they are already in, so no court is lost.
 */
export async function admitAmericanoLateEntrant(
  tx: Tx,
  /** Who caused the arrival, for the redraw's barrier row (T15 F14): the signed-in user; null for an automatic arrival. */
  actorId: string | null,
  divisionId: string,
  entrantId: string,
  opts: { overCap?: "refuse" | "skip"; unseatable?: "refuse" | "ignore"; replaces?: boolean } = {},
): Promise<AmericanoLateEntryResult | null> {
  const sessions = await lockedSessions(tx, divisionId);
  if (sessions.length === 0) return null;
  const person = await fieldPersonOf(tx, entrantId);
  if (person === null) {
    if (opts.unseatable === "refuse" && (await divisionHasStarted(tx, divisionId))) {
      throw new HttpError(422, AMERICANO_LATE_ENTRY_NEEDS_PERSON_EN, AMERICANO_LATE_ENTRY_NEEDS_PERSON, { entrant_id: entrantId });
    }
    return null;
  }
  let answer: AmericanoLateEntryResult | null = null;
  const sessionStarted = await divisionHasStarted(tx, divisionId);
  for (const stage of sessions) {
    // T15 F6 (m-17): a join that may draw the mexicano's round 1 again takes the session's locks before its started read, as a leave does.
    if (stage.mode === "mexicano" && !sessionStarted) await lockAmericanoSession(tx, stage.id, stage.division_id);
    const rows = await roundsOf(tx, stage.id);
    const joinedBeforeRound = lateJoinRound(stage.mode, rows, sessionStarted);
    if (opts.replaces === true && stage.mode === "mexicano") {
      await writeWaiting(tx, stage.id, person, joinedBeforeRound);
      continue;
    }
    // B9: the field the joiner joins, without them - their own earlier rotation (a re-join) never sets their baseline.
    const field = await americanoFieldAt(tx, stage.id, joinedBeforeRound);
    const others = field.present.filter((p) => p !== person);
    // E14 (OWNER 321): the session takes at most 32 players; the 33rd is refused by name, before any row is written.
    if (others.length + 1 > AMERICANO_MAX_PLAYERS) {
      if (opts.overCap === "skip") {
        log.warn({ divisionId, stageId: stage.id, entrantId, players: others.length + 1 }, "americano late entry past the 32 cap: not seated");
        await writeWaiting(tx, stage.id, person, joinedBeforeRound);
        continue;
      }
      throw new HttpError(422, AMERICANO_ENGINE_REFUSAL_EN[AMERICANO_FIELD_CAP], AMERICANO_FIELD_CAP, { players: others.length + 1, max: AMERICANO_MAX_PLAYERS });
    }
    const baseline = joinerSitOutBaseline(new Map(others.map((p) => [p, field.rotation.get(p) ?? 0])));
    // I5: a returning leaver keeps their join and earned sit-outs; the baseline tops their rotation up to the field's fewest only.
    await writeJoin(tx, stage.id, person, joinedBeforeRound, baseline, field.rotation.get(person) ?? 0);
    const lastRound = stage.rounds ?? Math.max(0, ...rows.map((r) => r.round_no));
    let redrawn: AmericanoLateEntryResult["redrawn"] = null;
    if (stage.mode === "americano") {
      const plan = await redrawAmericanoRemaining(tx, stage.id, actorId);
      if (plan.kind === "patch") redrawn = { from_round: plan.fromRound, to_round: lastRound };
    } else if (rows.some((r) => r.round_no === joinedBeforeRound)) {
      // m-17: the round they join before is already drawn (round 1, before Start): drawn again, whole, with them.
      const plan = await redrawMexicanoOpenRound(tx, stage.id, joinedBeforeRound, actorId);
      if (plan.kind === "redrawn") redrawn = { from_round: plan.round, to_round: plan.round };
    }
    answer ??= {
      format: "americano",
      entrant_id: entrantId,
      stage_id: stage.id,
      mode: stage.mode,
      joined_before_round: joinedBeforeRound,
      sit_out_baseline: baseline,
      redrawn,
    };
  }
  return answer;
}

/**
 * B4 batch-fix (B4 I-2): the AUTOMATIC arrival door (the card payment's webhook, the submit's own free confirm, and a promotion a
 * withdrawal or the sweep causes). A webhook that throws is redelivered for ever, while the payment has moved; so a DOMAIN refusal here - a coded
 * refusal (`HttpError`, the engine's `EngineError`), a fault reading the session (a plain `Error`) or a deterministic Postgres error (T15
 * F3: a CHECK, a bad value) - never fails the confirm: it is rolled back to a savepoint, logged by name, and the entrant stays confirmed
 * and unseated (as past the 32 cap, `overCap: "skip"`). Only a transient database or driver fault throws (`isDriverFault`), so it is
 * retried. Fix round 4 (m-1): the rollback takes the arrival's rows, so the wait is written after it (`waitForPlace`) and the next place that
 * frees is theirs. `replaces`: see `admitAmericanoLateEntrant`. The ORGANISER's own doors (approve, confirm, mark paid, waive, Promote) do not come here: they refuse by name (`materialise`, door
 * "organiser").
 */
export async function admitAmericanoArrival(tx: Tx, divisionId: string, entrantId: string, opts: { replaces?: boolean } = {}): Promise<AmericanoLateEntryResult | null> {
  try {
    return await tx.savepoint((sp) => admitAmericanoLateEntrant(sp, null, divisionId, entrantId, { overCap: "skip", ...opts }));
  } catch (err) {
    if (isDriverFault(err)) throw err;
    log.error({ err, divisionId, entrantId }, "americano arrival refused: confirmed, not seated (they wait for a place)");
  }
  try {
    await tx.savepoint((sp) => waitForPlace(sp, divisionId, entrantId));
  } catch (err) {
    if (isDriverFault(err)) throw err;
    log.error({ err, divisionId, entrantId }, "americano arrival refused: their wait for a place was not written either (the organiser can add them)");
  }
  return null;
}

/** Fix round 4 (m-1): `entrantId`'s player waits for a place in every drawn session of the division. */
async function waitForPlace(tx: Tx, divisionId: string, entrantId: string): Promise<void> {
  const sessions = await lockedSessions(tx, divisionId);
  const person = sessions.length === 0 ? null : await fieldPersonOf(tx, entrantId);
  if (person === null) return;
  const started = await divisionHasStarted(tx, divisionId);
  for (const stage of sessions) await writeWaiting(tx, stage.id, person, lateJoinRound(stage.mode, await roundsOf(tx, stage.id), started));
}

/** T15 F3 (review I2): the SQLSTATEs a redelivery can get past (Postgres Appendix A): 40001 serialization_failure, 40P01 deadlock_detected,
 *  class 08 (connection exception), 57P01-57P03 (admin/crash shutdown, cannot connect now) and class 53 (insufficient resources). Every
 *  other class - 22 data, 23 integrity (a CHECK from `writeJoin`), 42, P0 - answers the same on every delivery: a refusal, never retried. */
const RETRYABLE_SQLSTATE = /^(40001|40P01|08...|57P0[123]|53...)$/;

/** A TRANSIENT fault of the database or its driver - a retryable SQLSTATE, or a driver/socket Error carrying a string `code` (not a
 *  PostgresError: ECONNRESET, CONNECTION_CLOSED) - never one of ours, and never a deterministic Postgres error. */
function isDriverFault(err: unknown): boolean {
  if (err instanceof HttpError || err instanceof EngineError) return false;
  if (err instanceof postgres.PostgresError) return RETRYABLE_SQLSTATE.test(String(err.code));
  return err instanceof Error && typeof (err as { code?: unknown }).code === "string";
}

/** What `markAmericanoLeave` recorded on one session: the last round the leaver was in the field for. Every later round was drawn again
 *  without her (an americano's unstarted rounds; a mexicano's open round), so the cascade settles only the rounds up to it. */
export interface AmericanoLeave {
  stageId: string;
  personId: string;
  leftAfterRound: number;
}

/**
 * An early leave from the division's drawn americano/mexicano sessions: `entrantId` is leaving the field (the withdrawal cascade, before it
 * writes her status), in the caller's transaction. Records the leave and, on an americano, redraws its unstarted rounds without her (O8,
 * O9) - below four present, cancels them (E13). One answer per session; none when the entrant is not one player, or when another active
 * entrant of the division still holds her person (she is still in the field). Fix round 4: the place she frees goes to the player who has waited
 * longest for one, in the same redraw (`seatLongestWaiting`).
 */
export async function markAmericanoLeave(tx: Tx, actorId: string | null, divisionId: string, entrantId: string): Promise<AmericanoLeave[]> {
  return recordAmericanoLeave(tx, divisionId, entrantId, (redraw) => redraw(actorId));
}

/**
 * Fix round 4: `markAmericanoLeave` for a caller that promotes the next registrant in the same transaction (a withdrawal before Start). The leave is
 * recorded now and its redraw held, so the promoted player's own arrival draws the rounds once, for the field as it ends up (N-2: drawn for the leave
 * first, eight on two courts is seven on one, and the second court comes back bare). `settle`, after the promotion, runs the redraw of every session
 * the promoted entrant did not enter. A session somebody already waits for is not held: the place is theirs, and the promoted player waits behind them.
 */
export async function holdAmericanoLeave(
  tx: Tx,
  actorId: string | null,
  divisionId: string,
  entrantId: string,
): Promise<{ leaves: AmericanoLeave[]; settle: (promotedEntrantId: string | null) => Promise<void> }> {
  const held: { stageId: string; redraw: LeaveRedraw }[] = [];
  const leaves = await recordAmericanoLeave(tx, divisionId, entrantId, async (redraw, stageId) => {
    if ((await longestWaiting(tx, divisionId, stageId)) === null) held.push({ stageId, redraw });
    else await redraw(actorId);
  });
  const settle = async (promotedEntrantId: string | null) => {
    const person = promotedEntrantId === null || held.length === 0 ? null : await fieldPersonOf(tx, promotedEntrantId);
    for (const { stageId, redraw } of held) {
      const [entered] = person === null ? [] : await tx`
        select 1 from americano_presence where stage_id = ${stageId} and person_id = ${person} and (left_after_round is null or returned_before_round is not null)`;
      if (entered === undefined) await redraw(actorId);
    }
  };
  return { leaves, settle };
}

/**
 * Fix round 4: who has waited longest for a place - an active player whose row says since when (`waiting_since`, written by `writeWaiting` alone). Never
 * one who is leaving themself: a withdrawal running, or a withdrawn registration whose table withdrawal is still owed (the entry stays active until
 * that ends). Their own leave, once recorded, has ended the wait, so `leaver` and a withdrawal cut off half way are never found here.
 */
async function longestWaiting(tx: Tx, divisionId: string, stageId: string): Promise<string | null> {
  const [row] = await tx<{ person_id: string }[]>`
    select p.person_id
      from americano_presence p join entrant_members em on em.person_id = p.person_id join entrants e on e.id = em.entrant_id
     where p.stage_id = ${stageId} and p.waiting_since is not null and e.division_id = ${divisionId}
       and e.status in ('registered', 'confirmed') and ${americanoFieldEntrantSql(tx, "e")}
       and not exists (select 1 from registrations r where r.entrant_id = e.id and r.status = 'withdrawn')
       and not exists (select 1 from import_locks l where l.division_id = ${divisionId} and l.import_id = ${WITHDRAWAL_CASCADE_LOCK_PREFIX} || e.id::text and l.expires_at > now())
     order by p.waiting_since, e.created_at, e.id
     limit 1`;
  return row?.person_id ?? null;
}

/** Gives the place a leave freed to the player who has waited longest, from round `joins`. One place, one player, never past 32. False: nobody waits,
 *  or the field is still full (the leaver held no place in that round). */
async function seatLongestWaiting(tx: Tx, stage: DrawnStage, joins: number): Promise<boolean> {
  const person = await longestWaiting(tx, stage.division_id, stage.id);
  if (person === null) return false;
  const field = await americanoFieldAt(tx, stage.id, joins);
  if (field.present.length >= AMERICANO_MAX_PLAYERS) return false;
  const baseline = joinerSitOutBaseline(new Map(field.present.map((p) => [p, field.rotation.get(p) ?? 0])));
  await writeJoin(tx, stage.id, person, joins, baseline, field.rotation.get(person) ?? 0);
  return true;
}

/** A recorded leave's redraw: the rounds it owes, drawn again without the leaver and with the player who takes the place, if one waits. */
type LeaveRedraw = (actorId: string | null) => Promise<void>;

/** The player who leaves the field with this entry: null when it is not one person, or when another active entry of the division still holds them. */
async function leavingPersonOf(tx: Tx, divisionId: string, entrantId: string): Promise<string | null> {
  const person = await fieldPersonOf(tx, entrantId);
  if (person === null) return null;
  const [stays] = await tx`
    select 1 from entrants e join entrant_members em on em.entrant_id = e.id
     where e.division_id = ${divisionId} and e.id <> ${entrantId} and em.person_id = ${person}
       and e.status in ('registered', 'confirmed') and ${americanoFieldEntrantSql(tx, "e")}
     limit 1`;
  return stays === undefined ? person : null;
}

/** Fix round 5 (n-1): whether this entry's table withdrawal, still to come, will record a leave, so that a player promoted now can wait for it (`replaces`).
 *  Not when the entry has left already: no leave follows, and a player who waits is not counted towards 32. */
export async function americanoLeaveToCome(tx: Tx, divisionId: string, entrantId: string): Promise<boolean> {
  const [active] = await tx`select 1 from entrants where id = ${entrantId} and status in ('registered', 'confirmed')`;
  return active !== undefined && (await leavingPersonOf(tx, divisionId, entrantId)) !== null;
}

/** `markAmericanoLeave`'s record, with each session's redraw handed to `owe`: run at once (a leave), or kept until the player who takes the
 *  place is written (`changeAmericanoPlayer`: one redraw for the two). */
async function recordAmericanoLeave(tx: Tx, divisionId: string, entrantId: string, owe: (redraw: LeaveRedraw, stageId: string) => Promise<void> | void): Promise<AmericanoLeave[]> {
  const sessions = await lockedSessions(tx, divisionId);
  if (sessions.length === 0) return [];
  const person = await leavingPersonOf(tx, divisionId, entrantId);
  if (person === null) return [];
  const out: AmericanoLeave[] = [];
  for (const stage of sessions) {
    // Fix round 1 (I2): the session's locks before its started read, so no match can start between the read and the redraw it decides.
    await lockAmericanoSession(tx, stage.id, stage.division_id);
    const rows = await roundsOf(tx, stage.id);
    // An americano: the round before the first redrawn round; a mexicano: the round drawn last (its next draw is the join round).
    // A mexicano's drawn round with no started match is one she does not stay for: she leaves after the round before it (the presence rules).
    const { openRound, after } = americanoLeaveRound(stage.mode, rows);
    const field = await americanoFieldAt(tx, stage.id, Math.max(1, after));
    // Fix round 5: one who left before and waits again, or is to come back from the round after, is not in the open round: their leave redraws nothing.
    const inOpenRound = openRound !== null && (await americanoFieldAt(tx, stage.id, openRound)).present.includes(person);
    // A person with no presence row is read as the table reads them, never later than the round after the leave (a row's own floor).
    const leftAfterRound = await writeLeave(tx, stage.id, person, after, Math.min(field.joined.get(person) ?? 1, after + 1));
    const redrawsOpen = inOpenRound && openRoundRedrawOwed(openRound, leftAfterRound);
    // RB7-O7 ("included at the next draw"): a mexicano's open round is drawn again for this leave, and that IS a draw, so whoever takes the place joins
    // it. An ordinary late joiner redraws nothing and waits for the round after (`lateJoinRound`). Every other leave: the first round after it.
    const joins = openRound !== null && !redrawsOpen ? openRound + 1 : after + 1;
    await owe(async (actorId) => {
      const redraw = async (on: Tx) => {
        if (stage.mode === "americano") await redrawAmericanoRemaining(on, stage.id, actorId);
        else if (redrawsOpen) await redrawMexicanoOpenRound(on, stage.id, openRound!, actorId);
      };
      // Fix round 4: the arrival and the one redraw together, or neither. A fault there never reaches the leave, whose own redraw then runs.
      try {
        const seated = await tx.savepoint(async (sp) => {
          if (!(await seatLongestWaiting(sp, stage, joins))) return false;
          await redraw(sp);
          return true;
        });
        if (seated) return;
      } catch (err) {
        log.error({ err, divisionId, stageId: stage.id }, "americano: the player waiting was not seated in a freed place (the organiser can add them); drawn for the leave alone");
      }
      await redraw(tx);
    }, stage.id);
    out.push({ stageId: stage.id, personId: person, leftAfterRound });
  }
  return out;
}

/** Whether the division holds a drawn americano or mexicano, a COMPLETE one included: its table still names its players through their entries. */
export async function holdsAmericano(tx: Tx, divisionId: string): Promise<boolean> {
  const [row] = await tx`
    select 1 from stages s where s.division_id = ${divisionId} and s.kind = 'americano' and exists (select 1 from fixtures f where f.stage_id = s.id) limit 1`;
  return row !== undefined;
}

/** T15 fix round 2 (the O-1 sweep): whether `entrantId` is one player of a drawn session that has started, so it keeps that player - the
 *  points they earned are named through this entry (`americanoStoredTable`). Read by the import's preview and the join page's offer; the
 *  writers ask it through `changeAmericanoPlayer`, under the division's lock. */
export async function americanoRosterLocked(tx: Tx, divisionId: string, entrantId: string): Promise<boolean> {
  return (await holdsAmericano(tx, divisionId)) && (await divisionHasStarted(tx, divisionId)) && (await fieldPersonOf(tx, entrantId)) !== null;
}

/** What `changeAmericanoPlayer` did besides the write: the sessions to refold after the commit, and the arrival's answer. */
export interface AmericanoPlayerChange<T> {
  value: T;
  stageIds: string[];
  late: AmericanoLateEntryResult | null;
}

/**
 * T15 fix round 2 (the O-1 sweep; RB7-O5, O8): a door that changes WHO an entry is - a roster replaced (PATCH, the squad sync) or added to (an
 * import, the join link, a placed solo sign-up) - on a division with a drawn americano or mexicano. The session seats persons, in pairs of its
 * own, so the roster `write` alone never reached it. An entry that keeps its one player (`keeps`) changes nothing here. Otherwise:
 *  - before Start the old player leaves (the rounds are drawn again without them) and, when the entry is one person again, the new one arrives;
 *  - after Start an entry with a player keeps them: 422 AMERICANO_ROSTER_LOCKED, nothing written. An entry with none gains one (an arrival).
 * The SAME human under another record is not a change of player: `repointAmericanoPlayer`.
 */
export async function changeAmericanoPlayer<T>(
  tx: Tx,
  actorId: string | null,
  divisionId: string,
  entrantId: string,
  keeps: (current: string) => boolean,
  write: () => Promise<T>,
): Promise<AmericanoPlayerChange<T>> {
  if (!(await holdsAmericano(tx, divisionId))) return { value: await write(), stageIds: [], late: null };
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
  const sessions = await drawnSessions(tx, divisionId);
  const before = await fieldPersonOf(tx, entrantId);
  if (before !== null && keeps(before)) return { value: await write(), stageIds: [], late: null };
  if (before !== null && (await divisionHasStarted(tx, divisionId))) {
    throw new HttpError(422, AMERICANO_ROSTER_LOCKED_EN, AMERICANO_ROSTER_LOCKED, { entrant_id: entrantId });
  }
  const [entry] = await tx<{ status: string }[]>`select status from entrants where id = ${entrantId}`;
  const active = entry !== undefined && (entry.status === "registered" || entry.status === "confirmed");
  // Fix round 3 (N-2): the leave and the arrival are both written before anything is drawn, so the rounds are drawn again once, for the field as
  // it ends up. Drawn for the leave first, eight on two courts is seven on one: the second court goes, with its time, its place and its officials.
  const owed: LeaveRedraw[] = [];
  if (active && before !== null) await recordAmericanoLeave(tx, divisionId, entrantId, (redraw) => void owed.push(redraw));
  const value = await write();
  const late = !active ? null : await admitAmericanoLateEntrant(tx, actorId, divisionId, entrantId);
  // An arrival drew every session again. With none (the entry is no longer one person) the leave's own redraw is still owed.
  if (late === null) for (const redraw of owed) await redraw(actorId);
  return { value, stageIds: sessions.map((s) => s.id), late };
}

/**
 * T15 fix round 2 (coordinator's limit 1): the player behind `from` proves to be the directory's `to` (a claimed roster slot): the same human, so
 * nothing is drawn again and nobody is refused, before or after Start - their seats, their absences and their place in the field follow them, as a
 * person merge's do (`person-merge.ts`), in this division only (a claim owns no more). False, and nothing moved, when `to` is already somebody in
 * this division: that is two records in one field, which only the organiser's merge can judge (MERGE_SEATED_TOGETHER). True with no drawn session.
 */
export async function repointAmericanoPlayer(tx: Tx, divisionId: string, from: string, to: string): Promise<boolean> {
  if (!(await holdsAmericano(tx, divisionId))) return true;
  await tx`select pg_advisory_xact_lock(hashtext(${"division:" + divisionId}))`;
  const [there] = await tx`
    select 1 from entrants e join entrant_members em on em.entrant_id = e.id where e.division_id = ${divisionId} and em.person_id = ${to}
    union all
    select 1 from americano_presence p join stages s on s.id = p.stage_id where s.division_id = ${divisionId} and p.person_id = ${to}
    limit 1`;
  if (there !== undefined) return false;
  await tx`
    update entrant_members em set person_id = ${to} from entrants e
     where e.id = em.entrant_id and e.division_id = ${divisionId} and e.kind = 'pair' and em.person_id = ${from}`;
  // By delete and re-insert: app_user holds no UPDATE on fixture_absences (a row is replaced, never edited).
  await tx`
    with moved as (delete from fixture_absences a using fixtures f where f.id = a.fixture_id and f.division_id = ${divisionId} and a.person_id = ${from}
                   returning a.fixture_id, a.org_id, a.forfeit_event_id, a.recorded_by, a.created_at)
    insert into fixture_absences (fixture_id, person_id, org_id, forfeit_event_id, recorded_by, created_at)
    select fixture_id, ${to}, org_id, forfeit_event_id, recorded_by, created_at from moved`;
  await tx`
    update americano_presence p set person_id = ${to}, updated_at = now() from stages s
     where s.id = p.stage_id and s.division_id = ${divisionId} and p.person_id = ${from}`;
  return true;
}

/** After the commit: each session refolds its stored table. Best-effort, as every after-commit refold is. */
export async function refoldAmericanoStages(orgId: string, stageIds: readonly string[]): Promise<void> {
  for (const id of new Set(stageIds)) await refoldStageTable(orgId, { id, kind: "americano" }, "skip");
}

/** After the add's or the Reinstate's commit: each americano/mexicano session a late arrival changed refolds its stored table (the new
 *  player's row at 0; a redraw moved nobody's points, so nothing else moves). Best-effort, as every after-commit refold is. */
export async function afterAmericanoLateEntry(orgId: string, lates: readonly ({ format: string; stage_id?: string } | undefined)[]): Promise<void> {
  await refoldAmericanoStages(orgId, lates.flatMap((l) => (l?.format === "americano" && l.stage_id !== undefined ? [l.stage_id] : [])));
}
