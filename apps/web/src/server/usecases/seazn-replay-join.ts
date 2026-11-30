import "server-only";
// server/usecases/seazn-replay-join.ts — one replay per match (Stage A Task 8): a session's recording PARTS, read, the source the
// replay move takes for them, and what a joined copy is checked against. The move (seazn-replays.ts) runs it; the decision of which
// part leads and which waits is video/domain/replay-join.ts's.
//
//   partsOf(db, sessionId)                 the session's parts, in start order: one row per recording (an organiser's removal
//                                          included, with its `deletedAt`), with the lead's join columns (V564).
//   partsComplete(db, sessionId)           whether the session's output input is fully discovered (every recording known).
//   joinedReplaySource(parts, joiner, o)   the joiner's answer for two parts or more, in start order, under the caller's key (the
//                                          same job on every sweep until it answers ready or failed). A single-part match never
//                                          comes here: it moves its own recording (seazn-replays.ts), so it costs nothing extra.
//   isCurrentJoinKey(db, sid, jobKey)      whether `jobKey` is the session's current job: the job route trades only its token.
//   copyExpectation(db, row)               the length and height a row's copy is checked against: its own recording's, or — for a
//                                          lead holding a joined copy — the parts' lengths added and the lowest height, read
//                                          from the parts' own rows at check time (fix round 1, C2: never written over a row).
//
// Provider-neutral: this module reaches the joiner through RecordingJoiner (video/replay-ports.ts) and never knows who joins.
import type { Tx } from "@/lib/db";
import { sql } from "@/lib/db";
import { SEAZN_JOIN_MAX_ATTEMPTS } from "@/server/relay/config";
import { joinedHeight, joinedLengthSeconds } from "@/server/video/domain/replay-join";
import type { ReplayRowState } from "@/server/video/domain/replay-move";
import { outputInputMatch } from "@/server/video/output-input";
import type { JoinAnswer, RecordingJoiner } from "@/server/video/replay-ports";

export type Db = typeof sql | Tx;

/** One recording of a session, as its replay row holds it. */
export interface RecordingPart {
  replayId: string;
  sessionId: string;
  uid: string;
  startedAt: Date;
  /** The row's creation: when discovery found the recording. */
  foundAt: Date;
  durationSeconds: number | null;
  height: number | null;
  state: ReplayRowState;
  verifiedAt: Date | null;
  deletedAt: Date | null;
  joinUids: string[] | null;
  joinAttempts: number;
}

interface PartRow {
  id: string; session_id: string; cf_video_id: string; recorded_at: Date; cf_duration_seconds: number | null; cf_height: number | null;
  state: ReplayRowState; verified_at: Date | null; deleted_at: Date | null; created_at: Date; join_uids: string[] | null; join_attempts: number;
}
const dateOrNull = (d: Date | null) => (d === null ? null : new Date(d));

/** The session's parts in start order (`recorded_at`, then the row id). A joined part (`deleted` with no `deleted_at`) is still a
 *  part: its recording is in the joined copy. An organiser's removal is listed with its `deletedAt`, for the decision to leave out. */
export async function partsOf(db: Db, sessionId: string): Promise<RecordingPart[]> {
  const rows = await db<PartRow[]>`
    select id, session_id, cf_video_id, recorded_at, created_at, cf_duration_seconds, cf_height, state, verified_at, deleted_at, join_uids, join_attempts
      from fixture_video_replays
     where session_id = ${sessionId}
     order by recorded_at, id`;
  return rows.map((r) => ({
    replayId: r.id, sessionId: r.session_id, uid: r.cf_video_id, startedAt: new Date(r.recorded_at), foundAt: new Date(r.created_at), durationSeconds: r.cf_duration_seconds,
    height: r.cf_height, state: r.state, verifiedAt: dateOrNull(r.verified_at), deletedAt: dateOrNull(r.deleted_at),
    joinUids: r.join_uids, joinAttempts: r.join_attempts,
  }));
}

/** Whether the session's output input is fully discovered: every recording it made has its row (discovery marks the input once
 *  they are all finished). Before then a join would be a join of the wrong set of parts. */
export async function partsComplete(db: Db, sessionId: string): Promise<boolean> {
  const [row] = await db<{ done: boolean }[]>`
    select exists (
      select 1 from fixture_stream_sessions s join fixture_stream_inputs i on i.session_id = s.id
       where s.id = ${sessionId} and ${outputInputMatch(db)} and i.replays_discovered_at is not null) as done`;
  return row?.done === true;
}

/** The joiner's answer for `parts`, in start order, under `o.jobKey`, into `o.videoId`. Fewer than two parts, or parts of two
 *  sessions: a caller's bug, refused before the joiner is asked. */
export async function joinedReplaySource(
  parts: readonly RecordingPart[], joiner: RecordingJoiner, o: { jobKey: string; videoId: string; timeoutMs?: number },
): Promise<JoinAnswer> {
  if (parts.length < 2) throw new RangeError(`joinedReplaySource: a join needs two parts at least, got ${parts.length}`);
  const ordered = [...parts].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || (a.replayId < b.replayId ? -1 : a.replayId > b.replayId ? 1 : 0));
  const sessions = new Set(ordered.map((p) => p.sessionId));
  if (sessions.size !== 1) throw new RangeError(`joinedReplaySource: the parts of one replay come from one session, got ${sessions.size}`);
  return joiner.join(
    ordered.map((p) => ({ uid: p.uid, startedAt: p.startedAt, durationSeconds: p.durationSeconds })),
    { jobKey: o.jobKey, sessionId: ordered[0]!.sessionId, videoId: o.videoId, timeoutMs: o.timeoutMs },
  );
}

/** Final review M8: is `jobKey` the session's CURRENT join job — the key its lead row holds now? A job replaced by a later
 *  attempt, or a join given up (its key cleared), answers false, so the job route refuses that job's token even before it
 *  expires. */
export async function isCurrentJoinKey(db: Db, sessionId: string, jobKey: string): Promise<boolean> {
  const [row] = await db<{ current: boolean }[]>`
    select exists (select 1 from fixture_video_replays where session_id = ${sessionId} and join_key = ${jobKey}) as current`;
  return row?.current === true;
}

/** The lead's join columns (V564), as the move and the webhook carry them. */
export interface JoinColumns {
  joinKey: string | null; joinUids: string[] | null; joinVideoId: string | null; joinStartedAt: Date | null; joinAttempts: number;
}
/** The same columns as a row write names them. */
export interface JoinPatch {
  join_key?: string | null; join_uids?: string[] | null; join_video_id?: string | null; join_started_at?: Date | null; join_attempts?: number;
}
/** A join given up: the session's parts move on their own from now on. The attempt count stays at (or is set to) the cap, which is
 *  what the decision reads; the job's columns are cleared, so no part is ever taken for one of a joined copy again. */
export function joinGivenUpPatch(): JoinPatch {
  return { join_key: null, join_uids: null, join_video_id: null, join_started_at: null, join_attempts: SEAZN_JOIN_MAX_ATTEMPTS };
}
/** Fix round 1, I3: a JOINED copy that did not make it (lost on the host, failed by the host, or failing its check) is a failed join
 *  attempt; at the cap the join is given up. A row holding no joined copy: nothing (`{}`). */
export function joinedCopyFailedPatch(row: Pick<JoinColumns, "joinKey" | "joinAttempts">): JoinPatch {
  if (row.joinKey === null) return {};
  const n = row.joinAttempts + 1;
  return n >= SEAZN_JOIN_MAX_ATTEMPTS ? joinGivenUpPatch() : { join_attempts: n };
}

/** What a row's copy is checked against. A lead whose copy is a JOIN (`joinUids` of two or more) is checked against the joined
 *  parts' own lengths added and their lowest height, read now from their rows — so a retry checks against the same figures the
 *  first try did (C2). Every other row: its own recording's figures, as before Task 8. */
export async function copyExpectation(
  db: Db, row: { sessionId: string; joinUids: readonly string[] | null; cfDurationSeconds: number | null; cfHeight: number | null },
): Promise<{ cfDurationSeconds: number | null; cfHeight: number | null }> {
  if (row.joinUids === null || row.joinUids.length < 2) return { cfDurationSeconds: row.cfDurationSeconds, cfHeight: row.cfHeight };
  const rows = await db<{ cf_video_id: string; cf_duration_seconds: number | null; cf_height: number | null }[]>`
    select cf_video_id, cf_duration_seconds, cf_height from fixture_video_replays
     where session_id = ${row.sessionId} and cf_video_id in ${db([...row.joinUids])}`;
  // A part whose row is gone cannot be accounted for: no expectation, so no copy passes (the check's own rule for an unknown).
  if (rows.length !== row.joinUids.length) return { cfDurationSeconds: null, cfHeight: null };
  return { cfDurationSeconds: joinedLengthSeconds(rows.map((r) => r.cf_duration_seconds)), cfHeight: joinedHeight(rows.map((r) => r.cf_height)) };
}
