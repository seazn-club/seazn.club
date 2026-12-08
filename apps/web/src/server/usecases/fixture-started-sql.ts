// W4 Task 2 (K4, X-LE-9): THE "this match has started" predicate, as SQL, for every format — one authority per fact.
//
// Who reads it (keep this list true when a caller moves):
//   `fixtureStartedSql`
//     - swiss-rounds-admin.ts: re-exported as `swissBoardStartedSql` (W3 T9/T12), so the Swiss late-entry case decision,
//       the rounds lock, Finish and the desk's controls read this one predicate
//     - `stageHasStarted` below (swiss-rounds-admin.ts' rounds lock and controls; later W4 tasks)
//   `fixtureCalledSql` (its call arm, on its own)
//     - stages/generate.ts `rebuildStageFixtures`: Rebuild's result guard refuses a stage with a live call (X-LE-9). Only the call
//       arm, beside the guard's own `fixtureHasResultSql`: the predicate's other two arms would refuse rows two owner
//       rulings say Rebuild redraws — the generator's F14 walkover (review 3 of #857, N2: a walkover counts only through
//       its evidence) and an online-game bridge row with no game (open-round.test.ts M-10, refused by name instead as
//       ONLINE_GAME_EXISTS, `lockBoardsRefusingOnlineGames`)
//     - engine-db/fed-seats.ts: the take-back's `Node.called` (a called next match is a started one, `hasStarted`)
//   `expungedBeforePlaySql` (W7a T6b for americano/mexicano, widened to league and group by the separate fix PR; an EXCLUSION
//   its readers AND-NOT beside their own started/played predicate)
//     - stages/americano-settings.ts: the session settings' lock (AMERICANO_SETTINGS_LOCKED), beside `fixtureStartedSql`
//     - rule-locks.ts `lockedStageIdsAmong`: the stage-rules lock (putStageRules STAGE_FORMAT_LOCKED, `formatLockedStageIds`),
//       the division PATCH's (`divisionRefusals`: DIVISION_FORMAT_LOCKED / DIVISION_TABLE_RULES_LOCKED, `divisionLockedFields`),
//       its pin of started stages (`startedStagesToPin`) and the variant re-seed's skip (stage-preset-reseed.ts), beside `playedSql`
//     - stages/stage-graph.ts `formatResultSql`: the division format lock (replaceStages FORMAT_LOCKED, `divisionFormatLocked`),
//       beside `fixtureHoldsStandingResultSql`
//     - stages/stage-graph.ts `formatChangePreview`: its rows are no voided score in the confirm's count
//     - expunged-line-refreeze.ts: the lines a format save re-freezes (putStageRules, patchDivision), since the save is allowed
//       over them and a Reinstate would hand them back to play under the rules their expunge froze
//     - fixture-override-guards.ts `refuseInvalidatedOverrides` (fix round 1, I-1): a line it covers is unstarted for the
//       guard though its expunge froze a cfg, so a save cannot leave its own format invalid under the re-freeze above
//   `ledgerCountsNothingSql` (fix round 2): the ledger half of `expungedBeforePlaySql`, the SQL twin of append-event.ts
//   `ledgerCountsNothing` (the append's un-freeze and freeze), pinned equal shape by shape in a test
//     `fixtureStartedSql` itself does NOT exclude it: its other readers (late entry, Rebuild, the cut drifts...) keep their meaning.
import type postgres from "postgres";
import { EXPUNGED_BEFORE_PLAY_KINDS } from "@/lib/expunged-before-play-kinds";
import { systemByeSql } from "@/server/engine-db/system-bye-sql";
import { fixtureHasResultSql, fixtureRecordsSql, swissByeShellSql } from "./fixture-results-sql";
import { LIVE_CALL_ALIASES, liveCallSql } from "./match-day-live-call-sql";
import { DECIDED } from "./stages/decided-statuses"; // the leaf, not the stages barrel: the barrel reaches schedule, and rule-locks and stage-graph import this file

type Tx = postgres.TransactionSql;

/** `liveCallSql` owns the aliases `fc` and `g` inside its subquery; the outer row under either name would be shadowed by
 *  them and the arm would read "any live call in the organisation". A guard, not a comment (TEST-STRATEGY rule 4). */
function refuseOwnedAlias(fn: string, on: string): void {
  if (on === LIVE_CALL_ALIASES.call || on === LIVE_CALL_ALIASES.fixture) {
    throw new Error(`${fn}: "${on}" is an alias liveCallSql owns`);
  }
}

/**
 * A Match Day call that still holds on the fixtures row `on` (owner ruling 257): a `fixture_calls` row read through
 * `liveCallSql` (match-day-call.ts), Match Day's one liveness test — the match unstarted and still on the court and at the
 * time the call put it. A call that Undo call deleted, or that a board edit has moved, holds nothing. Never null.
 */
export function fixtureCalledSql(tx: Tx, on = "f") {
  refuseOwnedAlias("fixtureCalledSql", on);
  const f = tx(on);
  const fc = tx(LIVE_CALL_ALIASES.call);
  const g = tx(LIVE_CALL_ALIASES.fixture);
  return tx`exists (
    select 1 from fixture_calls ${fc} join fixtures ${g} on ${g}.id = ${fc}.fixture_id
    where ${fc}.fixture_id = ${f}.id and ${liveCallSql(tx)}
  )`;
}

/**
 * THE "this match has started" predicate, as SQL over the fixtures row `on` (W3 T9, spec §4 "started"; W4 T2 made it every
 * format's, X-LE-9):
 *  - a result or any recorded evidence: `fixtureHasResultSql` (in play, decided, an outcome-bearing abandonment, a score
 *    event, a frozen cfg, a report, a mark, a suspension);
 *  - an online game stands behind it: any `fixture_external_play` row (T9 Review Focus 1), scored or not;
 *  - a Match Day call that still holds (`fixtureCalledSql`, ruling 257). The call writes a court and a time and no status or
 *    event, yet the match is on a court with its players standing at it: a re-pair, a re-seat or a rebuild under it would
 *    put two other players at a court somebody was called to. A match that has since begun is a start through the arms
 *    above;
 *  - decided, other than a bye: a two-sided walkover an import or a pre-W2b generator wrote holds no event, yet it is
 *    settled.
 * NOT a start: a bye — a SYSTEM bye of any format (`systemByeSql`: a knockout's structural bye, a cascade walkover over a
 * dead seat) or a Swiss bye shell (`swissByeShellSql`, which also covers a bye stored before W2b with no reason); nobody
 * played it. Nor a device link (T9 re-ruling I1: a link carries no opened marker, and printing a day's sheets mints one per
 * board; a link that was used has written a score event).
 */
export function fixtureStartedSql(tx: Tx, on = "f") {
  // Its alias guard is the call arm's own (`fixtureCalledSql`, built below for every `on`): a second check here would be
  // a guard nothing could kill (mutation sweep, W4 T2).
  const f = tx(on);
  return tx`(
    ${fixtureHasResultSql(tx, on)}
    or ${startedBeyondResultSql(tx, on)}
    or (${f}.status in ${tx([...DECIDED])} and not (${systemByeSql(tx, on)} or ${swissByeShellSql(tx, on)}))
  )`;
}

/** The started predicate's two arms that hold no result and write no event: an online game behind the match, a Match Day call
 *  that still holds. Named on its own (W7a T6b) so `expungedBeforePlaySql` asks the same arms, not a copy of them. */
function startedBeyondResultSql(tx: Tx, on: string) {
  const f = tx(on);
  return tx`(
    exists (select 1 from fixture_external_play x where x.fixture_id = ${f}.id)
    or ${fixtureCalledSql(tx, on)}
  )`;
}

/** Aliases this predicate's own subqueries declare: an outer row under one of them would be shadowed inside that subquery and the
 *  clause would read the inner table's row instead (fix round 1, m4; `fixtureCalledSql` guards its own `fc`/`g`). A guard, not a comment. */
const EXPUNGE_SQL_ALIASES: readonly string[] = ["xs", "e", "ev", "mr", "om", "s", "x"];
function refuseExpungeAlias(on: string): void {
  if (EXPUNGE_SQL_ALIASES.includes(on)) throw new Error(`expungedBeforePlaySql: "${on}" is an alias its subqueries own`);
}

/** A withdrawal's expunge (`core.abandon {expunge: true}`) as SQL over the score_events row `a`. Two-valued on purpose (W7a T15
 *  fix wave, review m1; found again here by the parity test): an abandon whose payload has no `expunge` key compares NULL, and
 *  `not NULL` would drop that row from the ledger half's "any other event" scan, reading an organiser's plain abandon as an
 *  expunge. `is true` makes it false. */
function expungeSql(tx: Tx, a: string) {
  return tx`(${tx(a)}.type = 'core.abandon' and (${tx(a)}.payload -> 'expunge' = 'true'::jsonb) is true)`;
}

/**
 * The LEDGER half of `expungedBeforePlaySql`, over the fixtures row `on`: no event on its ledger is anything but a withdrawal's
 * expunge or a void OF one (an empty ledger holds too). The SQL twin of append-event.ts `ledgerCountsNothing`, which engine-db
 * keeps in JS for the append path; the two are pinned to agree shape by shape (fix round 2, table-withdrawal-format-locks.test.ts).
 */
export function ledgerCountsNothingSql(tx: Tx, on = "f") {
  refuseExpungeAlias(on);
  const f = tx(on);
  const voidOfExpunge = tx`(e.voids_event_id is not null and exists (
    select 1 from score_events ev where ev.id = e.voids_event_id and ev.fixture_id = e.fixture_id and ${expungeSql(tx, "ev")}))`;
  return tx`not exists (select 1 from score_events e where e.fixture_id = ${f}.id and not ${expungeSql(tx, "e")} and not ${voidOfExpunge})`;
}

/**
 * W7a T6b [critical] (owner ruling 2026-12-04), widened to league and group by the separate fix PR (owner decision 2026-12-04,
 * "Separate fix PR") — a match a WITHDRAWAL expunged before anyone played it, in a stage of `EXPUNGED_BEFORE_PLAY_KINDS`, as SQL
 * over the fixtures row `on`. Its readers AND-NOT it beside their own started or played predicate (the header's list), so a
 * withdrawal before play does not lock the session settings, the stage's rules or the division's format: a withdrawal is not a
 * start (R27). The cascade voids the withdrawn entrant's unplayed matches THROUGH the scoring ledger (`core.abandon {expunge:
 * true}`, withdrawal.ts `expungeLine`, for an americano and for a league or group under half played; only that writer may append
 * one, append-event.ts), and that event, with the cfg it freezes and the state it folds, is what every "started" reading takes
 * for play.
 *
 * The shape, every clause required:
 *  - the stage's kind is one of `EXPUNGED_BEFORE_PLAY_KINDS` (lib/expunged-before-play-kinds.ts: why knockout and Swiss are not);
 *  - no outcome (an expunge decides nobody), whatever its status: abandoned while the expunge stands, scheduled again once a
 *    Reinstate or the console voided it (fix round 1);
 *  - nothing frozen, or abandoned (fix round 2): a void that leaves the ledger counting nothing UN-FREEZES the line in the same
 *    append (append-event.ts), so a playable line on this shape has no snapshot, and a first tap on it serialises with a format
 *    save (`division-config:` SHARED against the save's EXCLUSIVE). A FROZEN playable line on this shape is one a Reinstate
 *    handed back before that un-freeze existed: it stays started (the safe side, as it always was), so no save may move a
 *    snapshot a tap could be reading without the save's lock. The only frozen lines this holds for are abandoned ones, where no
 *    tap lands (what `refreezeExpungedBeforePlay` asserts);
 *  - at least one expunge on its ledger and no event that is neither an expunge nor a void OF one: a match that was started
 *    before the expunge keeps its `core.start` and stays started. A void of an expunge (a league or group Reinstate's reverse,
 *    withdrawal.ts `takeBackLines`) is not play either (fix round 1, the review's Reinstate re-lock: before it, a Reinstate
 *    locked the rules a withdrawal had left open). A void of anything else, or of a void, is play's business and keeps it
 *    started (the safe side);
 *  - none of the evidence no event writes (T6 review): a match report, an official's mark, a suspension (`fixtureRecordsSql`),
 *    an online game or a live Match Day call (`startedBeyondResultSql`) - each still says the match was under way.
 *
 * NOT monotonic in either direction, and read that way (fix round 1, m1): it stops holding when a start, a report, a mark, a
 * suspension or an online game lands on the match, and holds AGAIN if that off-ledger record is later deleted (an official's
 * mark cleared, official-marks.ts; a suspension deleted, discipline.ts; a person merge; an online-game row re-armed). That is
 * the right answer, not a leak: once the only sign the match was under way is gone, it is again a match nobody played. A
 * `core.start` is never deleted from a match that still exists (a void appends), so a started match never comes back here.
 */
export function expungedBeforePlaySql(tx: Tx, on = "f") {
  refuseExpungeAlias(on);
  const f = tx(on);
  return tx`(
    exists (select 1 from stages xs where xs.id = ${f}.stage_id and xs.kind in ${tx([...EXPUNGED_BEFORE_PLAY_KINDS])})
    and ${f}.outcome is null
    and (${f}.config_snapshot is null or ${f}.status = 'abandoned')
    and exists (select 1 from score_events e where e.fixture_id = ${f}.id and ${expungeSql(tx, "e")})
    and ${ledgerCountsNothingSql(tx, on)}
    and not ${fixtureRecordsSql(tx, on)}
    and not ${startedBeyondResultSql(tx, on)}
  )`;
}

/** Whether an americano or mexicano session's settings are locked: any fixture of the stage has started, less a match a withdrawal
 *  expunged before it was played. THE one read (T15 F10, review m-6): `patchAmericanoStage` refuses on it (under its locks) and the panel's
 *  view carries it, so the card is locked exactly when a Save would be refused. */
export async function americanoSettingsLocked(tx: Tx, stageId: string): Promise<boolean> {
  const [hit] = await tx`
    select 1 from fixtures f
     where f.stage_id = ${stageId} and ${fixtureStartedSql(tx, "f")} and not ${expungedBeforePlaySql(tx, "f")}
     limit 1`;
  return hit !== undefined;
}

/** Whether any fixture of the stage has started (`fixtureStartedSql`). A caller deciding a write on it holds the boards'
 *  append locks first (the Swiss callers' `lockSwissBoardAppends`). */
export async function stageHasStarted(tx: Tx, stageId: string): Promise<boolean> {
  const [hit] = await tx`select 1 from fixtures f where f.stage_id = ${stageId} and ${fixtureStartedSql(tx, "f")} limit 1`;
  return hit !== undefined;
}
