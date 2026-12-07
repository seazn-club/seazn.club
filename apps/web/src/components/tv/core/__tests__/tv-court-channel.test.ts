// Hall TV court screens, plan Task 6a, controller ruling R1: a court listens to its fixture AND its divisions (a reschedule is a
// `schedule_changed` on a division, which the fixture channel never hears). This is the connector that makes the two one channel
// for the hook, through two fake connectors that record what they were asked and let the test drive every event:
//   (a) it asks each connector for its own half of the target, with the caller's abort signal;
//   (b) `joined` only when BOTH are up, once; `left` when either drops from that; joined again when it is back (a sequence);
//   (c) `changed` from either; `heard` only while joined;
//   (d) it REJECTS when either connect does, letting go of the one that connected, and nothing it said afterwards reaches the hook;
//   (e) close lets both go, even if one throws, and nothing speaks afterwards;
//   (f) a target that is not a court is refused.
import { describe, expect, it, vi } from "vitest";
import { createTvCourtConnector } from "../tv-court-channel";
import type { TvChannelEvents, TvConnect, TvTarget } from "../tv-transport";

const COURT: TvTarget = { kind: "court", fixtureId: "fx-1", competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] };

function rig(behaviour: { fixture?: "ok" | "reject"; divisions?: "ok" | "reject" } = {}) {
  const calls: { half: "fixture" | "divisions"; target: TvTarget; on: TvChannelEvents; signal: AbortSignal | undefined; close: ReturnType<typeof vi.fn> }[] = [];
  const half = (which: "fixture" | "divisions", how: "ok" | "reject"): TvConnect =>
    vi.fn(async (target, on, signal) => {
      if (how === "reject") throw new Error(`${which} refused`);
      const close = vi.fn();
      calls.push({ half: which, target, on, signal, close });
      return close;
    });
  const fixture = half("fixture", behaviour.fixture ?? "ok");
  const divisions = half("divisions", behaviour.divisions ?? "ok");
  const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
  return { calls, fixture, divisions, on, connect: createTvCourtConnector({ fixture, divisions }), of: (w: "fixture" | "divisions") => calls.find((c) => c.half === w)! };
}

describe("createTvCourtConnector", () => {
  it("asks the fixture connector for the fixture and the division connector for the divisions, each with the caller's signal", async () => {
    const r = rig();
    const ac = new AbortController();
    await r.connect(COURT, r.on, ac.signal);
    expect(r.of("fixture").target).toEqual({ kind: "fixture", fixtureId: "fx-1" });
    expect(r.of("divisions").target).toEqual({ kind: "divisions", competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] });
    expect(r.of("fixture").signal).toBe(ac.signal);
    expect(r.of("divisions").signal).toBe(ac.signal);
    expect(r.calls, "premise: both halves were asked").toHaveLength(2);
  });

  it("is `joined` only when BOTH halves are up, once; `left` when either drops, once; joined again when it is back (the sequence, either half first)", async () => {
    const r = rig();
    await r.connect(COURT, r.on);
    const [f, d] = [r.of("fixture"), r.of("divisions")];
    f.on.joined();
    expect(r.on.joined, "the fixture alone").not.toHaveBeenCalled();
    d.on.joined();
    expect(r.on.joined).toHaveBeenCalledTimes(1);
    d.on.joined(); // a repeat
    expect(r.on.joined, "no second join").toHaveBeenCalledTimes(1);

    d.on.left();
    expect(r.on.left, "a division drop").toHaveBeenCalledTimes(1);
    f.on.left();
    expect(r.on.left, "already down: not left twice").toHaveBeenCalledTimes(1);
    f.on.joined();
    expect(r.on.joined, "the fixture back, the divisions still down").toHaveBeenCalledTimes(1);
    d.on.joined();
    expect(r.on.joined, "both back").toHaveBeenCalledTimes(2);

    f.on.left(); // and the other way round: the fixture drops from all-up
    expect(r.on.left).toHaveBeenCalledTimes(2);
  });

  it("reports a change from EITHER half, whether or not the court is joined (a nudge is always worth a read)", async () => {
    const r = rig();
    await r.connect(COURT, r.on);
    r.of("fixture").on.changed();
    r.of("divisions").on.changed();
    expect(r.on.changed, "a score on the fixture and a reschedule on a division").toHaveBeenCalledTimes(2);
  });

  it("a heartbeat reply is proof of life only while BOTH halves are up, from either", async () => {
    const r = rig();
    await r.connect(COURT, r.on);
    r.of("fixture").on.joined();
    r.of("fixture").on.heard();
    expect(r.on.heard, "half a court heard").not.toHaveBeenCalled();
    r.of("divisions").on.joined();
    r.of("fixture").on.heard();
    r.of("divisions").on.heard();
    expect(r.on.heard, "joined: a reply from either counts").toHaveBeenCalledTimes(2);
    r.of("divisions").on.left();
    r.of("fixture").on.heard();
    expect(r.on.heard, "no longer joined").toHaveBeenCalledTimes(2);
  });

  it("rejects when either half's connect does, letting go of the one that connected, and nothing that one says afterwards reaches the hook", async () => {
    for (const refused of ["fixture", "divisions"] as const) {
      const other = refused === "fixture" ? "divisions" : "fixture";
      const r = rig({ [refused]: "reject" });
      await expect(r.connect(COURT, r.on), refused).rejects.toThrow(`${refused} refused`);
      expect(r.of(other).close, `${refused} refused: the ${other} half is let go`).toHaveBeenCalledTimes(1);
      r.of(other).on.joined();
      r.of(other).on.changed();
      r.of(other).on.heard();
      expect(r.on.joined, "a late join of the let-go half").not.toHaveBeenCalled();
      expect(r.on.changed).not.toHaveBeenCalled();
      expect(r.on.heard).not.toHaveBeenCalled();
    }
    const both = rig({ fixture: "reject", divisions: "reject" });
    await expect(both.connect(COURT, both.on)).rejects.toThrow();
    expect(both.calls, "nothing was connected, nothing to let go").toHaveLength(0);
  });

  it("close lets BOTH halves go once, even when one throws while closing, and nothing speaks afterwards", async () => {
    const r = rig();
    const close = await r.connect(COURT, r.on);
    r.of("fixture").on.joined();
    r.of("divisions").on.joined();
    r.of("fixture").close.mockImplementation(() => {
      throw new Error("already closed");
    });
    expect(() => close()).not.toThrow();
    expect(r.of("fixture").close).toHaveBeenCalledTimes(1);
    expect(r.of("divisions").close, "the other still closes").toHaveBeenCalledTimes(1);

    const before = { changed: r.on.changed.mock.calls.length, left: r.on.left.mock.calls.length, joined: r.on.joined.mock.calls.length, heard: r.on.heard.mock.calls.length };
    r.of("fixture").on.changed();
    r.of("divisions").on.left(); // what a closing channel reports
    r.of("divisions").on.joined();
    r.of("fixture").on.heard();
    expect({ changed: r.on.changed.mock.calls.length, left: r.on.left.mock.calls.length, joined: r.on.joined.mock.calls.length, heard: r.on.heard.mock.calls.length }).toEqual(before);
  });

  it("refuses a target that is not a court, asking nobody", async () => {
    const r = rig();
    await expect(r.connect({ kind: "fixture", fixtureId: "fx-1" }, r.on)).rejects.toThrow();
    await expect(r.connect({ kind: "divisions", competitionId: "cp-1", divisionIds: ["dv-a"] }, r.on)).rejects.toThrow();
    expect(r.fixture).not.toHaveBeenCalled();
    expect(r.divisions).not.toHaveBeenCalled();
  });
});
