import "server-only";
import type postgres from "postgres";
import { MOVABLE_STATUS } from "./schedule/board";

type Tx = postgres.TransactionSql;

// The Match Day call's liveness test as SQL, on its own file (W7a T6b fix): fixture-started-sql.ts reads it, and rule-locks.ts and
// stages/stage-graph.ts now import fixture-started-sql. Written inside match-day-call.ts it dragged the schedule barrel (and, behind
// it, the stages barrel) into those two, a cycle that made a test's `vi.mock("../schedule")` miss the stages' own import of it
// (swiss-rounds-admin "ruling 257 Unpair"). match-day-call.ts re-exports both names, so no reader changes.
//
/** The two table aliases `liveCallSql` is written over: the `fixture_calls` row and its fixture. Its caller's query must
 *  bind them (`from fixture_calls fc join fixtures g on g.id = fc.fixture_id`), and so must not use either name for any
 *  OTHER row in scope: a clash would silently read as another row (ruling 257's `swissBoardStartedSql` refuses them by
 *  name). Exported so the SQL below and every guard read one spelling. */
export const LIVE_CALL_ALIASES = { call: "fc", fixture: "g" } as const;

/**
 * The ONE test of whether a call still holds, over `fixture_calls fc` joined to its fixture as `g`: the match is unstarted and
 * still exactly where the call put it, on the called court at the called time (a call writes `fixtures.scheduled_at` and
 * `called_at` from the same instant). A board edit that moves it anywhere else, a later time on the same court included, ends
 * the call. Match Day's read model asks this same question (spec §7, task A2).
 */
export function liveCallSql(tx: Tx | postgres.Sql) {
  const fc = tx(LIVE_CALL_ALIASES.call);
  const g = tx(LIVE_CALL_ALIASES.fixture);
  return tx`(${g}.status = ${MOVABLE_STATUS} and ${g}.court_id = ${fc}.court_id and ${g}.scheduled_at = ${fc}.called_at)`;
}

