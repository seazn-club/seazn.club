// Stage A Task 8: the pure join decision (video/domain/replay-join.ts) — which part leads, which wait, when a follower is joined.
// Expected values are the rulings' literals: 1 min discovery wait, 15 min follower backstop, 3 join attempts (fix round 1).
import { describe, expect, it } from "vitest";
import { REPLAY_PARKED_AT } from "../replay-move";
import { type JoinMember, joinJobKey, joinMembers, joinOverdue, joinRoleOf, joinedHeight, joinedLengthSeconds } from "../replay-join";

const T0 = new Date("2026-11-30T10:00:00.000Z");
const NOW = new Date("2026-11-30T12:00:00.000Z");
const MIN = 60_000;
const at = (min: number) => new Date(T0.getTime() + min * MIN);
const part = (id: string, min: number, o: Partial<JoinMember> = {}): JoinMember => ({
  id, uid: `u-${id}`, state: "found", recordedAt: at(min), foundAt: NOW, verifiedAt: null, deletedAt: null, joinUids: null, joinAttempts: 0, ...o,
});
const inMinutes = (n: number) => ({ kind: "wait", until: new Date(NOW.getTime() + n * MIN) });

describe("joinRoleOf", () => {
  it("C1: before the input is fully discovered NOTHING moves on its own — one known part included; a row already moving is the table's", () => {
    expect(joinRoleOf("a", [part("a", 0)], false, NOW)).toEqual(inMinutes(1));
    expect(joinRoleOf("a", [part("a", 0), part("b", 30)], false, NOW)).toEqual(inMinutes(1));
    expect(joinRoleOf("b", [part("a", 0), part("b", 30)], false, NOW)).toEqual(inMinutes(1));
    expect(joinRoleOf("a", [part("a", 0, { state: "encoding" })], false, NOW)).toEqual({ kind: "alone" });
  });

  it("a single part never waits for ever: 120 min after it was found (or past the retry window) it moves on its own", () => {
    const foundAt = new Date(NOW.getTime() - 119 * MIN);
    expect(joinRoleOf("a", [part("a", 0, { foundAt })], false, NOW)).toEqual(inMinutes(1));
    expect(joinRoleOf("a", [part("a", 0, { foundAt: new Date(NOW.getTime() - 120 * MIN) })], false, NOW)).toEqual({ kind: "alone", discoveryGivenUp: true });
    const late = new Date(T0.getTime() + 40 * 24 * 3600_000);
    expect(joinRoleOf("a", [part("a", 0, { foundAt: late })], false, late), "past the retry window, however recently found").toEqual({ kind: "alone", discoveryGivenUp: true });
    expect(joinRoleOf("b", [part("a", 0), part("b", 30, { foundAt: new Date(NOW.getTime() - 120 * MIN) })], false, NOW), "each part by its own bound").toEqual({ kind: "alone", discoveryGivenUp: true });
  });

  it("one part, discovered, moves alone", () => {
    expect(joinRoleOf("a", [part("a", 0)], true, NOW)).toEqual({ kind: "alone" });
  });

  it("the earliest part leads whatever the input order; the others wait 15 minutes", () => {
    const parts = [part("b", 30), part("a", 0)];
    expect(joinRoleOf("a", parts, true, NOW)).toEqual({ kind: "lead", parts: [parts[1], parts[0]] });
    expect(joinRoleOf("b", parts, true, NOW)).toEqual(inMinutes(15));
  });

  it("the lead leads in found, downloading and fetching only; later it is the table's", () => {
    for (const state of ["found", "downloading", "fetching"] as const) expect(joinRoleOf("a", [part("a", 0, { state }), part("b", 30)], true, NOW).kind).toBe("lead");
    for (const state of ["encoding", "playable", "failed"] as const) expect(joinRoleOf("a", [part("a", 0, { state }), part("b", 30)], true, NOW).kind).toBe("alone");
  });

  it("a follower in the lead's set is joined once the lead is playable AND verified, carrying the lead's verified_at", () => {
    const v = at(100);
    const set = { joinUids: ["u-a", "u-b"] };
    expect(joinRoleOf("b", [part("a", 0, { state: "playable", ...set }), part("b", 30)], true, NOW).kind).toBe("wait");
    expect(joinRoleOf("b", [part("a", 0, { state: "playable", verifiedAt: v, ...set }), part("b", 30)], true, NOW)).toEqual({ kind: "follower_joined", verifiedAt: v });
  });

  it("C1: a part NOT in the lead's set is never joined — it moves on its own; nor is one whose lead moved alone (no set)", () => {
    const v = at(100);
    const lead = part("a", 0, { state: "playable", verifiedAt: v, joinUids: ["u-a", "u-b"] });
    expect(joinRoleOf("c", [lead, part("b", 30), part("c", 60)], true, NOW)).toEqual({ kind: "alone" });
    const aloneLead = part("a", 0, { state: "playable", verifiedAt: v });
    expect(joinRoleOf("b", [aloneLead, part("b", 30)], true, NOW)).toEqual({ kind: "alone" });
  });

  it("the lead's new-job parts are itself and the followers still waiting; with none waiting and no job, it moves alone", () => {
    const lead = part("a", 0);
    expect(joinRoleOf("a", [lead, part("b", 30, { state: "encoding" }), part("c", 60)], true, NOW)).toEqual({ kind: "lead", parts: [lead, part("c", 60)] });
    expect(joinRoleOf("a", [lead, part("b", 30, { state: "encoding" })], true, NOW)).toEqual({ kind: "alone" });
    expect(joinRoleOf("a", [part("a", 0, { joinUids: ["u-a", "u-b"] }), part("b", 30, { state: "encoding" })], true, NOW).kind, "a job in flight keeps leading").toBe("lead");
  });

  it("I5: at three join attempts the join is given up — every part moves on its own", () => {
    for (const id of ["a", "b"]) expect(joinRoleOf(id, [part("a", 0, { joinAttempts: 3 }), part("b", 30)], true, NOW)).toEqual({ kind: "alone" });
    expect(joinRoleOf("a", [part("a", 0, { joinAttempts: 2 }), part("b", 30)], true, NOW).kind).toBe("lead");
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
    expect(joinRoleOf("b", [part("a", 0, { state: "fetching" }), part("b", 30)], true, late)).toEqual({ kind: "wait", until: REPLAY_PARKED_AT });
  });
});

describe("the job key, the deadline and the joined copy's check", () => {
  it("the key names the session, the join attempt and the uids in order", () => {
    expect(joinJobKey("s1", 0, ["u1", "u2"])).toBe("s1:j0:u1,u2");
    expect(joinJobKey("s1", 1, ["u1", "u2"])).not.toBe(joinJobKey("s1", 0, ["u1", "u2"]));
  });
  it("I2: a job is overdue strictly after its deadline and the margin", () => {
    const started = at(0);
    expect(joinOverdue(started, at(135), 7200, 15)).toBe(false);
    expect(joinOverdue(started, new Date(at(135).getTime() + 1), 7200, 15)).toBe(true);
    expect(joinOverdue(null, at(1000), 7200, 15)).toBe(false);
  });
  it("length is the sum and height the lowest; any unknown part makes it unknown", () => {
    expect([joinedLengthSeconds([60, 1800]), joinedLengthSeconds([60, null])]).toEqual([1860, null]);
    expect([joinedHeight([720, 480]), joinedHeight([720, null]), joinedHeight([])]).toEqual([480, null, null]);
  });
});
