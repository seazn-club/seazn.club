import "server-only";
// server/video/output-input.ts — which of a session's inputs is its OUTPUT: the one viewers play, its recordings the replay, the one
// the Seazn passes lock, discover, hold and measure (Stage A, plan Task 6; owner decision 22: "the camera input becomes the output").
//
//   composed     the PROGRAMME input (Input B): the compositor publishes the scored picture to it (R2004).
//   passthrough  the CAMERA input (Input A): the phone draws the score into its own video, so the camera is the programme.
//
// The ONE place that rule lives. Three faces of it, for three kinds of caller:
//   outputInputRole(mode)            the rule itself, pure.
//   outputInputOf(db, sessionId)     one session's output input, read (its uid and role), for a caller that holds a session id.
//   outputInputMatch(db, aliases)    the rule as a SQL condition on a session row and an input row, for a statement that reads
//                                    many sessions at once (the passes): built FROM `outputInputRole`, so SQL and TS cannot drift.
// Provisioning stores the same input's uid as the session's `ingest_input_uid` (stream-sessions/provision.ts), which is kept after the
// input row lets go of its id; this module reads the input ROWS, which are what the passes mark.
import { sql, type Tx } from "@/lib/db";
import type { StreamMode } from "@/server/api-v1/schemas";

export type Db = Tx | typeof sql;
export type OutputInputRole = "programme" | "camera";

const ROLE_OF: Record<StreamMode, OutputInputRole> = { composed: "programme", passthrough: "camera" };

/** The role of a session's output input, by the session's stored mode. */
export function outputInputRole(mode: StreamMode): OutputInputRole {
  return ROLE_OF[mode];
}

/** The SQL condition "input row `input` is the output input of session row `session`" (default aliases `s` and `i`, the ones every
 *  pass uses). A mode outside the two (the column's check forbids one) matches nothing, never a guess.
 *
 *  PLANNER WARNING (Task 6, measured on 10.4k inputs): Postgres cannot see through this CASE, so it badly misestimates the
 *  join — 4 rows estimated against 612 actual on the lock pass. Do not trust its estimate in a future statement built on
 *  this condition (a nested loop picked for "4 rows" is the trap). Today the passes stay fast on the V563 indexes. If the
 *  inputs side ever grows enough to hurt, the remedy is a partial index on the sessions side,
 *  `fixture_stream_sessions (created_at) where destination_kind = 'seazn'`, so the plan starts from the few Seazn sessions
 *  rather than from the inputs. */
export function outputInputMatch(db: Db, aliases: { session: string; input: string } = { session: "s", input: "i" }) {
  const s = db(aliases.session), i = db(aliases.input);
  return db`(${i}.role = case ${s}.mode when 'composed' then ${outputInputRole("composed")}::text
                                         when 'passthrough' then ${outputInputRole("passthrough")}::text end)`;
}

/** One session's output input: its uid and role, from its lowest slot that still holds a uid; null when the session has none (not
 *  provisioned yet, or retired by the retention sweep) or does not exist. */
export async function outputInputOf(db: Db, sessionId: string): Promise<{ uid: string; role: OutputInputRole } | null> {
  const [row] = await db<{ uid: string; role: OutputInputRole }[]>`
    select i.ingest_input_id as uid, i.role
      from fixture_stream_sessions s
      join fixture_stream_inputs i on i.session_id = s.id
     where s.id = ${sessionId} and ${outputInputMatch(db)} and i.ingest_input_id is not null
     order by i.slot asc
     limit 1`;
  return row ?? null;
}
