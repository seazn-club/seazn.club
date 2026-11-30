import "server-only";
// server/usecases/seazn-replay-join.ts — one replay per match (Stage A Task 8): a session's recording PARTS, read, and the source the
// replay move takes for them. The move (seazn-replays.ts) runs it; the decision of which part leads and which waits is
// video/domain/replay-join.ts's.
//
//   partsOf(db, sessionId)                 the session's parts, in start order: one row per recording, the organiser's removals left
//                                          out, with whether the session's output input is fully discovered (every recording known).
//   joinedReplaySource(parts, joiner, o)   one part: its own recording, unchanged — the joiner is never asked, so a single-part
//                                          match costs nothing extra. Several: the joiner's answer for them, in start order, under
//                                          the key `joinJobKey` builds (the same job on every sweep until it is ready or failed).
//
// Provider-neutral: this module reaches the joiner through RecordingJoiner (video/replay-ports.ts) and never knows who joins.
import type { Tx } from "@/lib/db";
import { sql } from "@/lib/db";
import { joinJobKey } from "@/server/video/domain/replay-join";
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
  durationSeconds: number | null;
  height: number | null;
  state: ReplayRowState;
  verifiedAt: Date | null;
  attempts: number;
}

interface PartRow {
  id: string; session_id: string; cf_video_id: string; recorded_at: Date; cf_duration_seconds: number | null; cf_height: number | null;
  state: ReplayRowState; verified_at: Date | null; attempts: number;
}

/** The session's parts in start order (`recorded_at`, then the row id), every one the organiser has not removed. A joined part
 *  (`deleted` with no `deleted_at`, video/domain/replay-join.ts) is still a part: its recording is in the joined copy. */
export async function partsOf(db: Db, sessionId: string): Promise<RecordingPart[]> {
  const rows = await db<PartRow[]>`
    select id, session_id, cf_video_id, recorded_at, cf_duration_seconds, cf_height, state, verified_at, attempts
      from fixture_video_replays
     where session_id = ${sessionId} and deleted_at is null
     order by recorded_at, id`;
  return rows.map((r) => ({
    replayId: r.id, sessionId: r.session_id, uid: r.cf_video_id, startedAt: new Date(r.recorded_at), durationSeconds: r.cf_duration_seconds,
    height: r.cf_height, state: r.state, verifiedAt: r.verified_at === null ? null : new Date(r.verified_at), attempts: r.attempts,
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

/** Where the replay of `parts` comes from. One part: its own recording, and the joiner is never called. Several: the joiner's
 *  answer for them in start order, keyed by the session, the lead's attempt count and the uids. None: a caller's bug, refused. */
export async function joinedReplaySource(
  parts: readonly RecordingPart[], joiner: RecordingJoiner, o: { into: { collectionId: string; title: string }; timeoutMs?: number },
): Promise<JoinAnswer> {
  if (parts.length === 0) throw new RangeError("joinedReplaySource: a replay needs one part at least");
  if (parts.length === 1) return { state: "ready", source: { kind: "recording", uid: parts[0]!.uid } };
  const ordered = [...parts].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || (a.replayId < b.replayId ? -1 : a.replayId > b.replayId ? 1 : 0));
  const sessions = new Set(ordered.map((p) => p.sessionId));
  if (sessions.size !== 1) throw new RangeError(`joinedReplaySource: the parts of one replay come from one session, got ${sessions.size}`);
  const lead = ordered[0]!;
  return joiner.join(
    ordered.map((p) => ({ uid: p.uid, startedAt: p.startedAt, durationSeconds: p.durationSeconds })),
    { jobKey: joinJobKey(lead.sessionId, lead.attempts, ordered.map((p) => p.uid)), into: o.into, timeoutMs: o.timeoutMs },
  );
}
