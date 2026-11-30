// server/video/domain/replay-join.ts — one replay per match (Stage A Task 8): which part of a session's recording runs the join,
// which wait, and what a part becomes once the joined copy is verified. PURE: no database, no network, no clock of its own.
//
// A session's output input records one recording per connection; a phone that drops for longer than the input's recording timeout
// (180 s) starts a second one. Those PARTS are one match, so they are joined into ONE replay. The rows stay one per recording
// (V542's shape): the earliest part is the LEAD — it runs the join and carries the joined copy through the move's own states
// (encoding → playable → its Cloudflare copy deleted) — and every other part is a FOLLOWER: it moves nothing, waits for the lead's
// copy to be verified, and then leaves the list as a `deleted` row that carries the lead's `verified_at`, so the move's own
// cleanup deletes its recording behind the same gate as the lead's. A follower's `deleted_reason` stays null: it was joined, never
// removed by an organiser.
//
// Fix round 1 (the review's C1, I5; V564's columns on the lead):
//   * No part moves at all before its input is fully DISCOVERED (every recording it made has its row): a part that moved on its
//     own before a later part was known is exactly how a later part would be "joined" to a copy that does not hold it.
//   * A follower is joined only when its uid is in the set the lead's copy was made from (`joinUids`). A part outside that set is
//     never deleted as part of the lead's copy: it moves on its own, as its own replay.
//   * After SEAZN_JOIN_MAX_ATTEMPTS failed joins (or one that cannot succeed, which the move counts as all of them) every part
//     moves on its own, one replay each — the path before Task 8. A replay is never lost to the join.
import { SEAZN_JOIN_DISCOVERY_MAX_WAIT_MINUTES, SEAZN_JOIN_DISCOVERY_WAIT_MINUTES, SEAZN_JOIN_MAX_ATTEMPTS, SEAZN_POLL_BACKSTOP_MINUTES } from "@/server/relay/config";
import { REPLAY_PARKED_AT, type ReplayRowState, pastRetryWindow } from "./replay-move";

const MIN = 60_000;

/** One part of a session, as the decision reads it (its `fixture_video_replays` row). `joinUids` and `joinAttempts` are read on
 *  the lead alone (V564: only the lead ever sets them). */
export interface JoinMember {
  id: string;
  uid: string;
  state: ReplayRowState;
  recordedAt: Date;
  /** When the row was made (discovery found the recording): the discovery wait's bound runs from here (fix round 2). */
  foundAt: Date;
  verifiedAt: Date | null;
  /** The organiser's delete: a removed part is not in the match's replay at all. */
  deletedAt: Date | null;
  joinUids: readonly string[] | null;
  joinAttempts: number;
}

/** What the move does with a claimed row of a session:
 *  - `alone`: the move's own transition table, as before Task 8 (`discoveryGivenUp`: it waited for discovery past its bound);
 *  - `lead`: run (or ask after) the join; `parts` are the members a NEW job would join, in start order;
 *  - `wait`: nothing until `until` (the input is not fully discovered, or the lead's copy is not verified yet);
 *  - `follower_joined`: the lead's copy, which holds this part, passed the check at `verifiedAt` — this part leaves the list. */
export type JoinRole =
  | { kind: "alone"; discoveryGivenUp?: true }
  | { kind: "lead"; parts: JoinMember[] }
  | { kind: "wait"; until: Date }
  | { kind: "follower_joined"; verifiedAt: Date };

/** The lead's states in which the join is the lead's next step: before its copy exists. Every later state (encoding, playable,
 *  failed, deleted) is the transition table's: a failed lead's retry brings it back to `found`, and so back here. */
export const JOINING: ReadonlySet<ReplayRowState> = new Set(["found", "downloading", "fetching"]);

/** The members of a session's join, in start order: every part the organiser has not removed (a joined follower is `deleted` with
 *  no `deletedAt`, and stays a member). */
export function joinMembers(parts: readonly JoinMember[]): JoinMember[] {
  return parts.filter((p) => p.deletedAt === null)
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** True when the session's join was given up (the cap, or a join that cannot succeed): its parts move on their own. */
export function joinGivenUp(lead: Pick<JoinMember, "joinAttempts">): boolean {
  return lead.joinAttempts >= SEAZN_JOIN_MAX_ATTEMPTS;
}

/** The role of row `rowId` among its session's `parts`. `discovered`: the session's output input is fully discovered. */
export function joinRoleOf(rowId: string, parts: readonly JoinMember[], discovered: boolean, now: Date): JoinRole {
  const members = joinMembers(parts);
  const self = members.find((m) => m.id === rowId);
  // A row outside the members (an organiser removed it) is the table's: its own cleanup.
  if (self === undefined) return { kind: "alone" };
  // C1: nothing moves on its own before every part is known — a lone part may yet turn out to be the first of two.
  if (!discovered) {
    if (self.state !== "found") return { kind: "alone" };
    // Fix round 2: the wait is bounded — a part whose input is never marked discovered still moves, on its own.
    if (discoveryWaitOver(self, now)) return { kind: "alone", discoveryGivenUp: true };
    return { kind: "wait", until: new Date(now.getTime() + SEAZN_JOIN_DISCOVERY_WAIT_MINUTES * MIN) };
  }
  const lead = members[0]!;
  if (members.length < 2 || joinGivenUp(lead)) return { kind: "alone" };
  if (self.id === lead.id) {
    const parts = [lead, ...members.slice(1).filter((m) => m.state === "found")];
    return JOINING.has(lead.state) && (lead.joinUids !== null || parts.length >= 2) ? { kind: "lead", parts } : { kind: "alone" };
  }
  if (self.state !== "found") return { kind: "alone" };
  if (lead.joinUids === null) {
    // No join started: the lead either has not started yet (wait for it) or moved on its own (this part is a replay of its own).
    return JOINING.has(lead.state) ? followerWait(self, now) : { kind: "alone" };
  }
  // C1: only a part the lead's copy is made from is ever joined (and so ever deleted as part of that copy).
  if (!lead.joinUids.includes(self.uid)) return { kind: "alone" };
  if (lead.state === "playable" && lead.verifiedAt !== null) return { kind: "follower_joined", verifiedAt: lead.verifiedAt };
  return followerWait(self, now);
}

/** True once a part has waited for discovery past its bound: SEAZN_JOIN_DISCOVERY_MAX_WAIT_MINUTES from when it was found, or the
 *  recording's retry window. */
export function discoveryWaitOver(self: Pick<JoinMember, "state" | "recordedAt" | "foundAt">, now: Date): boolean {
  if (pastRetryWindow({ state: self.state, recordedAt: self.recordedAt, deletedAt: null, stateAt: self.recordedAt }, now)) return true;
  return now.getTime() - self.foundAt.getTime() >= SEAZN_JOIN_DISCOVERY_MAX_WAIT_MINUTES * MIN;
}

function followerWait(self: JoinMember, now: Date): JoinRole {
  // Past the recording's retry window the lead has nothing left to join: the follower is parked with it, never asked again.
  if (pastRetryWindow({ state: self.state, recordedAt: self.recordedAt, deletedAt: null, stateAt: self.recordedAt }, now)) {
    return { kind: "wait", until: REPLAY_PARKED_AT };
  }
  return { kind: "wait", until: new Date(now.getTime() + SEAZN_POLL_BACKSTOP_MINUTES * MIN) };
}

/** The join's key: the session, the join attempt and the parts' uids in start order. It moves only when a join FAILED (the attempt
 *  count is the lead's `join_attempts`, fix round 1 I1), so a sweep that asks again — after any transient error — finds the same job. */
export function joinJobKey(sessionId: string, joinAttempts: number, uids: readonly string[]): string {
  return `${sessionId}:j${joinAttempts}:${uids.join(",")}`;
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

/** Fix round 1, I2: a job started at `startedAt` and still in progress past its deadline and the margin is a failed attempt. */
export function joinOverdue(startedAt: Date | null, now: Date, deadlineSeconds: number, marginMinutes: number): boolean {
  return startedAt !== null && now.getTime() > startedAt.getTime() + deadlineSeconds * 1000 + marginMinutes * MIN;
}
