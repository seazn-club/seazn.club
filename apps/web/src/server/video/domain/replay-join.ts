// server/video/domain/replay-join.ts — one replay per match (Stage A Task 8): which part of a session's recording runs the join,
// which wait, and what a part becomes once the joined copy is verified. PURE: no database, no network, no clock of its own.
//
// A session's output input records one recording per connection; a phone that drops for longer than the input's recording timeout
// (180 s) starts a second one. Those PARTS are one match, so they are joined into ONE replay. The rows stay one per recording
// (V542's shape, untouched): the earliest part is the LEAD — it runs the join and carries the joined copy through the move's own
// states (encoding → playable → its Cloudflare copy deleted) — and every other part is a FOLLOWER: it moves nothing, waits for the
// lead's copy to be verified, and then leaves the list as a `deleted` row that carries the lead's `verified_at`, so the move's own
// cleanup deletes its recording behind the same gate as the lead's (verified + the delay, and the live measure). A follower's
// `deleted_reason` stays null: it was joined, never removed by an organiser.
//
// A session moves as its parts did before Task 8 (`alone`) when it has one part, when its recordings are not all known yet (its
// input not fully discovered: a join of some of them would be a join of the wrong set), or when any follower already moved on
// its own (a session the move started part by part is finished that way, never mixed).
import { SEAZN_POLL_BACKSTOP_MINUTES } from "@/server/relay/config";
import { REPLAY_PARKED_AT, type ReplayRowState, pastRetryWindow } from "./replay-move";

const MIN = 60_000;

/** One part of a session, as the decision reads it (its `fixture_video_replays` row). */
export interface JoinMember {
  id: string;
  state: ReplayRowState;
  recordedAt: Date;
  verifiedAt: Date | null;
  /** The organiser's delete: a removed part is not in the match's replay at all. */
  deletedAt: Date | null;
}

/** What the move does with a claimed row of a session:
 *  - `alone`: the move's own transition table, as before Task 8;
 *  - `lead`: run (or ask after) the join of `parts`, in start order;
 *  - `follower_wait`: nothing until `until` (the lead's copy is not verified yet);
 *  - `follower_joined`: the lead's copy passed the check at `verifiedAt` — this part leaves the list as a joined `deleted` row. */
export type JoinRole =
  | { kind: "alone" }
  | { kind: "lead"; parts: JoinMember[] }
  | { kind: "follower_wait"; until: Date }
  | { kind: "follower_joined"; verifiedAt: Date };

/** The lead's states in which the join is the lead's next step: before its copy exists. Every later state (encoding, playable,
 *  failed, deleted) is the transition table's: a failed lead's retry brings it back to `found`, and so back here. */
const JOINING: ReadonlySet<ReplayRowState> = new Set(["found", "downloading", "fetching"]);
/** A follower's only states: still waiting, or joined. Anything else means it moved on its own. */
const FOLLOWER: ReadonlySet<ReplayRowState> = new Set(["found", "deleted"]);

/** The members of a session's join, in start order: every part the organiser has not removed (a joined follower is `deleted` with
 *  no `deletedAt`, and stays a member). */
export function joinMembers(parts: readonly JoinMember[]): JoinMember[] {
  return parts.filter((p) => p.deletedAt === null)
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The role of row `rowId` among its session's `parts`. `discovered`: the session's output input is fully discovered (every
 *  recording it made has its row). */
export function joinRoleOf(rowId: string, parts: readonly JoinMember[], discovered: boolean, now: Date): JoinRole {
  const members = joinMembers(parts);
  if (!discovered || members.length < 2) return { kind: "alone" };
  const [lead, ...followers] = members as [JoinMember, ...JoinMember[]];
  if (followers.some((f) => !FOLLOWER.has(f.state))) return { kind: "alone" };
  if (rowId === lead.id) return JOINING.has(lead.state) ? { kind: "lead", parts: members } : { kind: "alone" };
  const self = followers.find((f) => f.id === rowId);
  // A row outside the members (an organiser removed it) is the table's: its own cleanup.
  if (self === undefined || self.state !== "found") return { kind: "alone" };
  if (lead.state === "playable" && lead.verifiedAt !== null) return { kind: "follower_joined", verifiedAt: lead.verifiedAt };
  // Past the recording's retry window the lead has nothing left to join: the follower is parked with it, never asked again.
  if (pastRetryWindow({ state: self.state, recordedAt: self.recordedAt, deletedAt: null, stateAt: self.recordedAt }, now)) {
    return { kind: "follower_wait", until: REPLAY_PARKED_AT };
  }
  return { kind: "follower_wait", until: new Date(now.getTime() + SEAZN_POLL_BACKSTOP_MINUTES * MIN) };
}

/** The join's key: the session, the lead's attempt count and the parts' uids in start order. A sweep that asks again finds the
 *  same job; a failed join (which counts an attempt on the lead) or a changed set of parts is a new job. */
export function joinJobKey(sessionId: string, leadAttempts: number, uids: readonly string[]): string {
  return `${sessionId}:a${leadAttempts}:${uids.join(",")}`;
}

/** The length the joined copy must have: the parts' lengths added. Null when any part has none (no copy can then pass the check,
 *  as a single recording with no length cannot). */
export function joinedLengthSeconds(durations: readonly (number | null)[]): number | null {
  let sum = 0;
  for (const d of durations) {
    if (d === null) return null;
    sum += d;
  }
  return sum;
}

/** The height the joined copy is checked against: the lowest part's (a join never makes a part taller). Null when any has none. */
export function joinedHeight(heights: readonly (number | null)[]): number | null {
  let min = Infinity;
  for (const h of heights) {
    if (h === null) return null;
    min = Math.min(min, h);
  }
  return Number.isFinite(min) ? min : null;
}
