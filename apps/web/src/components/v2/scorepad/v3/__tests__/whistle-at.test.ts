import { describe, expect, it } from "vitest";
import { foldMatch } from "@seazn/engine/core";
import { makeEnvelope } from "@seazn/engine/testkit";
import { PERIOD_MODULES, appendVerdict, icehockey, lineupsFor, periodCfg, foldPeriod, nextAdvanceOf, summaryOf, type Spec } from "./_period-fold";
import { whistleAt } from "../skins/period-shared";
import type { PadHostView } from "../types";

describe("whistleAt — consecutive FT advances must not share a payload", () => {
  const cfg = periodCfg(icehockey);
  const lineups = lineupsFor(icehockey, cfg);

  function viewAt(specs: [string, unknown?][]): PadHostView {
    const state = foldPeriod(icehockey, cfg, specs);
    return {
      cfg,
      state,
      summary: summaryOf(icehockey, state),
      events: specs.map(([type, payload], seq) => makeEnvelope(seq, { type, payload: payload ?? {} } as never)),
      lineups,
      band: 3,
      phase: "live",
    } as unknown as PadHostView;
  }

  it("names the phase being closed, even with no live clockAt", () => {
    const p3 = viewAt([
      ["core.start"],
      ["icehockey.period.advance", { to: "P2" }],
      ["icehockey.period.advance", { to: "P3" }],
    ]);
    expect(whistleAt(p3)).toEqual({ period: "P3", elapsed: 0 });

    const ot = viewAt([
      ["core.start"],
      ["icehockey.goal", { by: "H" }],
      ["icehockey.goal", { by: "A" }],
      ["icehockey.period.advance", { to: "P2" }],
      ["icehockey.period.advance", { to: "P3" }],
      ["icehockey.period.advance", { to: "FT" }],
    ]);
    expect((ot.state as { phase: string }).phase).toBe("OT");
    expect(whistleAt(ot)).toEqual({ period: "OT", elapsed: 0 });
    expect(whistleAt(p3)).not.toEqual(whistleAt(ot));
  });

  it("prefers clockAt when it names the same phase", () => {
    const view = viewAt([["core.start"], ["icehockey.period.advance", { to: "P2" }]]);
    const withClock = { ...view, clockAt: { period: "P2", elapsed: 61 } };
    expect(whistleAt(withClock)).toEqual({ period: "P2", elapsed: 61 });
  });

  it("P3→FT and OT→FT both fold under strict when each carries its own whistle stamp", () => {
    const toOt = [
      makeEnvelope(0, { type: "core.start", payload: {} } as never),
      makeEnvelope(1, { type: "icehockey.goal", payload: { by: "H" } } as never),
      makeEnvelope(2, { type: "icehockey.goal", payload: { by: "A" } } as never),
      makeEnvelope(3, {
        type: "icehockey.period.advance",
        payload: { to: "P2", at: { period: "P1", elapsed: 0 } },
      } as never),
      makeEnvelope(4, {
        type: "icehockey.period.advance",
        payload: { to: "P3", at: { period: "P2", elapsed: 0 } },
      } as never),
      makeEnvelope(5, {
        type: "icehockey.period.advance",
        payload: { to: "FT", at: { period: "P3", elapsed: 0 } },
      } as never),
    ];
    const ot = foldMatch(icehockey, cfg, lineups, toOt, { strictFromSeq: 0 }) as { phase: string };
    expect(ot.phase).toBe("OT");
    const shootout = foldMatch(
      icehockey,
      cfg,
      lineups,
      [
        ...toOt,
        makeEnvelope(6, {
          type: "icehockey.period.advance",
          payload: { to: "FT", at: { period: "OT", elapsed: 0 } },
        } as never),
      ],
      { strictFromSeq: 6 },
    ) as { phase: string };
    expect(shootout.phase).toBe("SHOOTOUT");
  });
});

// The end of a period is asked first and saved later: the confirm is open while another scorer goes on recording. The engine
// refuses an entry stamped before the newest one, so the time is worked out when the confirm is answered.
describe("R3 recorded while the confirm is open", () => {
  let checked = 0;
  for (const { key, module } of PERIOD_MODULES) {
    const cfg = periodCfg(module);
    const first = (module.playPhases!(cfg as never) as readonly string[])[1]!;
    const at = (elapsed: number) => ({ period: first, elapsed });
    const goal = (elapsed?: number): Spec => [`${key}.goal`, { by: "H", ...(key === "hockey" ? { kind: "fg" } : {}), ...(elapsed === undefined ? {} : { at: at(elapsed) }) }];
    const running: readonly Spec[] = [["core.start"], [`${key}.clock`, { running: true, at: at(0) }]];

    const viewAt = (specs: readonly Spec[], clockAt?: { period: string; elapsed: number }): PadHostView => {
      const state = foldPeriod(module, cfg, specs);
      const events = specs.map(([type, payload], seq) => makeEnvelope(seq, { type, payload: payload ?? {} } as never));
      return { cfg, state, summary: summaryOf(module, state), events, band: 3, phase: "live", ...(clockAt === undefined ? {} : { clockAt }) } as unknown as PadHostView;
    };
    const verdict = (specs: readonly Spec[], stamp: unknown) =>
      appendVerdict(module, cfg, specs, [`${key}.period.advance`, { to: nextAdvanceOf(module, foldPeriod(module, cfg, specs)), at: stamp }]);

    it(`${key}: tapped at 14:50, a goal at 14:58, answered at 15:10: 14:58, and the engine takes it`, () => {
      const specs = [...running, goal(898)];
      const view = viewAt(specs, at(910));
      expect(whistleAt(view, at(890))).toEqual(at(898));
      expect(verdict(specs, at(898))).toBe("accepted");
      expect(verdict(specs, at(890)), "the time of the tap alone is refused").toBe("non-monotonic");
      // With nothing recorded in between it is the time of the tap, never the answer's.
      expect(whistleAt(viewAt(running, at(910)), at(890))).toEqual(at(890));
      checked++;
    });

    it(`${key}: an unknown clock gives 0:00, or the newest stamp, never what the clock says at the answer`, () => {
      expect(whistleAt(viewAt([["core.start"], goal()]), undefined)).toEqual(at(0));
      expect(whistleAt(viewAt([...running, goal(20)], at(35)), undefined)).toEqual(at(20));
      expect(whistleAt(viewAt(running, at(35)), undefined)).toEqual(at(0));
      checked++;
    });

    it(`${key}: from 768 up the tap reads the pad's clock, and is lifted to the newest stamp too`, () => {
      expect(whistleAt(viewAt(running, at(61)))).toEqual(at(61));
      const paused = viewAt([...running, goal(898)], at(890));
      expect(whistleAt(paused)).toEqual(at(898));
      expect(verdict([...running, goal(898)], whistleAt(paused))).toBe("accepted");
      checked++;
    });
  }

  it("ran for both sports", () => {
    console.info(`[whistle-at] R3 cases: ${checked}`);
    expect(checked).toBe(6);
  });

  it("a reading that is no time counts as none: 0:00, or the newest stamp", () => {
    const { key, module } = PERIOD_MODULES[0]!; // One sport: the check knows no sport.
    const cfg = periodCfg(module);
    const first = (module.playPhases!(cfg as never) as readonly string[])[1]!;
    const specs: readonly Spec[] = [["core.start"], [`${key}.clock`, { running: false, at: { period: first, elapsed: 30 } }]];
    const events = specs.map(([type, payload], seq) => makeEnvelope(seq, { type, payload: payload ?? {} } as never));
    const read = (view: object, elapsed: unknown) => whistleAt({ ...view, clockAt: { period: first, elapsed } } as unknown as PadHostView);
    const bad = [-5, Number.NaN, Number.POSITIVE_INFINITY, "40", undefined];
    for (const elapsed of bad) {
      expect(read({ state: foldPeriod(module, cfg, [["core.start"]]), events: [] }, elapsed), String(elapsed)).toEqual({ period: first, elapsed: 0 });
      expect(read({ state: foldPeriod(module, cfg, specs), events }, elapsed), String(elapsed)).toEqual({ period: first, elapsed: 30 });
    }
    expect(bad.length).toBe(5);
    expect(read({ state: foldPeriod(module, cfg, specs), events }, 40)).toEqual({ period: first, elapsed: 40 });
  });

  it("is nothing outside play: before the start, in the shoot-out and after the end", () => {
    const outside = ["pre", "SHOOTOUT", "done", "final", "abandoned"];
    for (const phase of outside) {
      expect(whistleAt({ state: { phase }, events: [], clockAt: { period: phase, elapsed: 5 } } as unknown as PadHostView), phase).toBeUndefined();
    }
    expect(outside.length).toBe(5);
  });
});
