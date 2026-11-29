// The overlay channel's life, as a table (Task 4b review fix 1). Expected values are the ruling's, typed here: a heartbeat
// reply is proof of life only while joined; only a channel proven alive is replaced at once on a close; any other gone
// channel waits for a heartbeat reply; a replacement that cannot be made is gone again, for the next reply to retry.
import { describe, expect, it } from "vitest";
import { INITIAL_CHANNEL, nextChannel, type ChannelState } from "../overlay-channel-state";

const STATES: ChannelState[] = [
  { kind: "joining" },
  { kind: "joined", armed: false },
  { kind: "joined", armed: true },
  { kind: "errored" },
  { kind: "gone" },
  { kind: "replacing" },
];
const name = (s: ChannelState) => (s.kind === "joined" ? `joined(armed=${s.armed})` : s.kind);

describe("nextChannel", () => {
  it("starts joining", () => {
    expect(INITIAL_CHANNEL).toEqual({ kind: "joining" });
  });

  it("a heartbeat reply is heard only while joined, arms it, and replaces only a gone channel", () => {
    const expected: Record<string, { state: ChannelState; heard: boolean; replace: boolean }> = {
      joining: { state: { kind: "joining" }, heard: false, replace: false },
      "joined(armed=false)": { state: { kind: "joined", armed: true }, heard: true, replace: false },
      "joined(armed=true)": { state: { kind: "joined", armed: true }, heard: true, replace: false },
      errored: { state: { kind: "errored" }, heard: false, replace: false },
      gone: { state: { kind: "replacing" }, heard: false, replace: true },
      replacing: { state: { kind: "replacing" }, heard: false, replace: false },
    };
    let checked = 0;
    for (const s of STATES) {
      const out = nextChannel(s, { kind: "beat" });
      expect({ state: out.state, heard: out.heard, replace: out.replace }, name(s)).toEqual(expected[name(s)]);
      expect(out.joined || out.left, name(s)).toBe(false);
      checked += 1;
    }
    expect(checked).toBe(6);
  });

  it("a close is replaced at once only from a joined channel a heartbeat proved alive", () => {
    let checked = 0;
    for (const s of STATES) {
      const out = nextChannel(s, { kind: "status", status: "CLOSED" });
      const proven = s.kind === "joined" && s.armed;
      expect(out.state, name(s)).toEqual(proven ? { kind: "replacing" } : { kind: "gone" });
      expect(out.replace, name(s)).toBe(proven);
      expect(out.left, name(s)).toBe(true);
      expect(out.heard || out.joined, name(s)).toBe(false);
      checked += 1;
    }
    expect(checked).toBe(6);
  });

  it("a join is joined and unarmed: a join alone never earns an immediate replacement", () => {
    for (const s of STATES) {
      const out = nextChannel(s, { kind: "status", status: "SUBSCRIBED" });
      expect(out.state, name(s)).toEqual({ kind: "joined", armed: false });
      expect(out.joined && !out.heard && !out.left && !out.replace, name(s)).toBe(true);
    }
  });

  it("an error or a timeout is errored and left: phoenix rejoins it", () => {
    for (const status of ["CHANNEL_ERROR", "TIMED_OUT"]) {
      const out = nextChannel({ kind: "joined", armed: true }, { kind: "status", status });
      expect(out.state, status).toEqual({ kind: "errored" });
      expect(out.left && !out.replace, status).toBe(true);
    }
  });

  it("a replacement opened is joining; one that could not be made is gone again, for the next reply", () => {
    expect(nextChannel({ kind: "replacing" }, { kind: "opened" }).state).toEqual({ kind: "joining" });
    expect(nextChannel({ kind: "replacing" }, { kind: "unopened" }).state).toEqual({ kind: "gone" });
    // Outside a replacement both are no-ops.
    expect(nextChannel({ kind: "joined", armed: true }, { kind: "opened" }).state).toEqual({ kind: "joined", armed: true });
    expect(nextChannel({ kind: "joined", armed: true }, { kind: "unopened" }).state).toEqual({ kind: "joined", armed: true });
  });
});
