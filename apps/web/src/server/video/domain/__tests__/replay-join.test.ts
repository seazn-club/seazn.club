// Stage A Task 8: the pure join decision (video/domain/replay-join.ts) — which part leads, which wait, when a follower is joined.
import { describe, expect, it } from "vitest";
import { REPLAY_PARKED_AT } from "../replay-move";
import { type JoinMember, joinJobKey, joinMembers, joinRoleOf, joinedHeight, joinedLengthSeconds } from "../replay-join";

const T0 = new Date("2026-11-30T10:00:00.000Z");
const NOW = new Date("2026-11-30T12:00:00.000Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const part = (id: string, min: number, o: Partial<JoinMember> = {}): JoinMember => ({ id, state: "found", recordedAt: at(min), verifiedAt: null, deletedAt: null, ...o });

describe("joinRoleOf", () => {
  it("one part, or an input not fully discovered, moves alone", () => {
    expect(joinRoleOf("a", [part("a", 0)], true, NOW)).toEqual({ kind: "alone" });
    expect(joinRoleOf("a", [part("a", 0), part("b", 30)], false, NOW)).toEqual({ kind: "alone" });
  });

  it("the earliest part leads whatever the input order; the others wait 15 minutes", () => {
    const parts = [part("b", 30), part("a", 0)];
    expect(joinRoleOf("a", parts, true, NOW)).toEqual({ kind: "lead", parts: [parts[1], parts[0]] });
    expect(joinRoleOf("b", parts, true, NOW)).toEqual({ kind: "follower_wait", until: new Date(NOW.getTime() + 15 * 60_000) });
  });

  it("the lead leads in found, downloading and fetching only; later it is the table's", () => {
    for (const state of ["found", "downloading", "fetching"] as const) expect(joinRoleOf("a", [part("a", 0, { state }), part("b", 30)], true, NOW).kind).toBe("lead");
    for (const state of ["encoding", "playable", "failed"] as const) expect(joinRoleOf("a", [part("a", 0, { state }), part("b", 30)], true, NOW).kind).toBe("alone");
  });

  it("a follower is joined once the lead is playable AND verified, carrying the lead's verified_at", () => {
    const v = at(100);
    expect(joinRoleOf("b", [part("a", 0, { state: "playable" }), part("b", 30)], true, NOW).kind).toBe("follower_wait");
    expect(joinRoleOf("b", [part("a", 0, { state: "playable", verifiedAt: v }), part("b", 30)], true, NOW)).toEqual({ kind: "follower_joined", verifiedAt: v });
  });

  it("a follower that moved on its own makes the whole session move alone, never mixed", () => {
    expect(joinRoleOf("a", [part("a", 0), part("b", 30, { state: "encoding" })], true, NOW)).toEqual({ kind: "alone" });
  });

  it("a part the organiser removed is not a member; a joined follower (deleted, no deletedAt) still is", () => {
    const removed = part("b", 30, { state: "deleted", deletedAt: at(200) });
    expect(joinMembers([part("a", 0), removed]).map((p) => p.id)).toEqual(["a"]);
    expect(joinRoleOf("a", [part("a", 0), removed], true, NOW)).toEqual({ kind: "alone" });
    expect(joinRoleOf("b", [part("a", 0), removed], true, NOW)).toEqual({ kind: "alone" });
    expect(joinMembers([part("a", 0), part("b", 30, { state: "deleted" })]).map((p) => p.id)).toEqual(["a", "b"]);
  });

  it("past the recording's retry window a waiting follower is parked", () => {
    const late = new Date(T0.getTime() + 40 * 24 * 3600_000);
    expect(joinRoleOf("b", [part("a", 0, { state: "fetching" }), part("b", 30)], true, late)).toEqual({ kind: "follower_wait", until: REPLAY_PARKED_AT });
  });
});

describe("the job key and the joined copy's check", () => {
  it("the key names the session, the lead's attempts and the uids in order", () => {
    expect(joinJobKey("s1", 0, ["u1", "u2"])).toBe("s1:a0:u1,u2");
    expect(joinJobKey("s1", 1, ["u1", "u2"])).not.toBe(joinJobKey("s1", 0, ["u1", "u2"]));
  });
  it("length is the sum and height the lowest; any unknown part makes it unknown", () => {
    expect([joinedLengthSeconds([60, 1800]), joinedLengthSeconds([60, null])]).toEqual([1860, null]);
    expect([joinedHeight([720, 480]), joinedHeight([720, null]), joinedHeight([])]).toEqual([480, null, null]);
  });
});
