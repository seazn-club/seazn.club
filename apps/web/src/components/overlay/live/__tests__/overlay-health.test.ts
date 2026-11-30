// The overlay's health rules, pure. The title strings are the PHONE's contract (it parses them exactly), so they are
// typed here as literals and never read back from the module.
import { describe, expect, it } from "vitest";
import { initialHealth, nextHealth, type HealthEvent, type HealthState } from "../overlay-health";

function run(start: HealthState, events: HealthEvent[]) {
  let state = start;
  const titles: (string | null)[] = [];
  for (const e of events) {
    const out = nextHealth(state, e);
    state = out.state;
    titles.push(out.title);
  }
  return { state, titles };
}

describe("overlay health", () => {
  it("first draw titles ready", () => {
    const { state, titles } = run(initialHealth(0), [{ kind: "drawn" }]);
    expect(titles).toEqual(["seazn-overlay:ready"]);
    expect(state.phase).toBe("ready");
  });

  it("alive every 10 s titles alive:1, alive:2", () => {
    const { titles } = run(initialHealth(0), [
      { kind: "drawn" },
      { kind: "tick", nowMs: 9_000 },
      { kind: "tick", nowMs: 10_000 },
      { kind: "message" },
      { kind: "tick", nowMs: 15_000 },
      { kind: "tick", nowMs: 20_000 },
    ]);
    expect(titles).toEqual(["seazn-overlay:ready", null, "seazn-overlay:alive:1", null, null, "seazn-overlay:alive:2"]);
  });

  it("20 s silence titles stale", () => {
    // The draw counts as heard at the next tick (5 s); 19.999 s later is still quiet-but-alive, 20 s later is stale.
    const { state, titles } = run(initialHealth(0), [
      { kind: "drawn" },
      { kind: "tick", nowMs: 5_000 },
      { kind: "tick", nowMs: 24_999 },
      { kind: "tick", nowMs: 25_000 },
    ]);
    expect(titles).toEqual(["seazn-overlay:ready", null, "seazn-overlay:alive:1", "seazn-overlay:stale"]);
    expect(state.phase).toBe("stale");
  });

  it("silence from the adapter titles stale once, and only from ready", () => {
    const first = run(initialHealth(0), [{ kind: "drawn" }, { kind: "silence" }, { kind: "silence" }]);
    expect(first.titles).toEqual(["seazn-overlay:ready", "seazn-overlay:stale", null]);
    const loading = run(initialHealth(0), [{ kind: "silence" }]);
    expect(loading.titles).toEqual([null]);
  });

  it("rejoin then draw titles fresh", () => {
    const { state, titles } = run(initialHealth(0), [
      { kind: "drawn" },
      { kind: "silence" },
      { kind: "rejoined" },
      { kind: "drawn" },
    ]);
    expect(titles).toEqual(["seazn-overlay:ready", "seazn-overlay:stale", null, "seazn-overlay:fresh"]);
    expect(state.phase).toBe("ready");
  });

  it("a tick right after a rejoin does not read the old silence as stale again", () => {
    const { titles } = run(initialHealth(0), [
      { kind: "drawn" },
      { kind: "silence" },
      { kind: "rejoined" },
      { kind: "drawn" },
      { kind: "tick", nowMs: 30_000 },
    ]);
    expect(titles[4]).not.toBe("seazn-overlay:stale");
  });

  it("no title change without an event", () => {
    const s = initialHealth(0);
    expect(nextHealth(s, { kind: "tick", nowMs: 5_000 })).toEqual({ state: s, title: null });
    const ready = run(s, [{ kind: "drawn" }]).state;
    expect(nextHealth(ready, { kind: "tick", nowMs: 5_000 }).title).toBeNull();
    expect(nextHealth(ready, { kind: "message" }).title).toBeNull();
    expect(nextHealth(ready, { kind: "drawn" }).title).toBeNull();
  });

  it("titles match the phone's exact strings", () => {
    const all = run(initialHealth(0), [
      { kind: "drawn" },
      { kind: "tick", nowMs: 10_000 },
      { kind: "silence" },
      { kind: "rejoined" },
      { kind: "drawn" },
    ]).titles.filter((t) => t !== null);
    expect(all).toEqual(["seazn-overlay:ready", "seazn-overlay:alive:1", "seazn-overlay:stale", "seazn-overlay:fresh"]);
  });
});
