// Per-sport overlay T5 — `cricketInningsBreak` on the cricket bundle: `{ seq, inningsIndex, target }`, set iff the engine
// states no live innings, no result, and a closed last innings.
//
// Folded real ledgers (`_cricket-ledger.ts`), and nothing typed (TEST-STRATEGY rule 2):
//   - `seq` is the seq of the break `replayDerived` opened of the engine's declared MAJOR kind (cricket declares one major:
//     the interval between innings) — so the innings card and that break's sponsor share one ledger seq;
//   - `inningsIndex` is the closed innings' index in the scorecard's own list;
//   - `target` is what the ENGINE states for the next innings: the scorecard carries no target at the break (its `live` is
//     null there), so the expected value is the engine's own `live.target` once the chase innings has opened on a dot —
//     never "total + 1".
import { describe, expect, it } from "vitest";
import { cricket } from "@seazn/engine/sports/cricket";
import { overlayCricketBundleIds, replayDerived } from "../recent";
import { CricketLedger } from "@/lib/__tests__/_cricket-ledger";

const NATURAL = cricket.naturalBreaks;
if (NATURAL === undefined) throw new Error("premise: cricket declares natural breaks");
const majors = NATURAL.kinds.filter((k) => k.size === "major");
if (majors.length !== 1) throw new Error(`premise: cricket declares ${majors.length} major kinds, the rows need one`);
/** The innings break, off the declaration. */
const INNINGS_BREAK = majors[0]!.kind;

const inputsOf = (l: CricketLedger) => ({ sportKey: "cricket", module: cricket as never, cfg: l.cfg, lineups: l.lineups });
/** The loader's pass, as `cachedFold` runs it: the replay's breaks (complete only), then the bundle over the same stream. */
function bundleOf(l: CricketLedger, upTo?: number) {
  const active = l.active(upTo);
  const replay = replayDerived({ ...inputsOf(l), active });
  expect(replay.breaksComplete, "premise: the replay ran to the end").toBe(true);
  return { bundle: overlayCricketBundleIds(inputsOf(l), active, replay.breaks), breaks: replay.breaks };
}
/** The last break of the declared major kind the replay opened. */
const breakSeqOf = (breaks: readonly { seq: number; kind: string }[]) => breaks.filter((b) => b.kind === INNINGS_BREAK).at(-1)?.seq;

const T2 = { ballsPerInnings: 12, minOversForResult: 1 };

describe("cricketInningsBreak — the interval between innings, from the engine's fold", () => {
  it("null before the first ball and mid-innings; set when innings 1 closes, at its break's seq, with the engine's target", () => {
    const l = new CricketLedger(T2);
    expect(bundleOf(l).bundle.inningsBreak, "before the first ball").toBeNull();
    l.ball({ bat: 4, boundary: 4 });
    l.ball({ bat: 1 });
    expect(bundleOf(l).bundle.inningsBreak, "mid-innings").toBeNull();

    const closing = l.closeInnings();
    const { bundle, breaks } = bundleOf(l);
    const sc = l.scorecard();
    expect(sc.live, "premise: the engine states no live innings at the break").toBeNull();
    expect(sc.result, "premise: and no result").toBeNull();
    expect(breakSeqOf(breaks), "premise: the closing ball opened the innings break").toBe(closing);
    // The target the engine states once the chase opens (a dot changes nothing it depends on).
    const opened = l.fork();
    opened.ball();
    const engineTarget = opened.scorecard().live?.target;
    expect(engineTarget, "premise: the chase states a target").toEqual(expect.any(Number));
    expect(bundle.inningsBreak).toEqual({ seq: closing, inningsIndex: sc.innings.length - 1, target: engineTarget });
    expect(bundle.inningsBreak?.inningsIndex, "innings 1 is index 0").toBe(0);

    // A second fold of the same ledger answers the same (the cache key is the ledger position).
    expect(bundleOf(l).bundle.inningsBreak).toEqual(bundle.inningsBreak);
  });

  it("null once the chase opens, and once the match is decided", () => {
    const l = new CricketLedger(T2);
    l.closeInnings();
    expect(bundleOf(l).bundle.inningsBreak, "premise: the break is set").not.toBeNull();
    l.ball();
    expect(bundleOf(l).bundle.inningsBreak, "the chase is live").toBeNull();
    // Innings 1 scored nothing: the chase's first run wins it.
    l.ball({ bat: 1 });
    const sc = l.scorecard();
    expect(sc.result, "premise: decided").not.toBeNull();
    expect(sc.innings.at(-1)?.closed, "premise: the last innings is closed").toBe(true);
    expect(bundleOf(l).bundle.inningsBreak, "decided").toBeNull();
  });

  it("undo of the closing ball → null; the ball re-bowled → the break at the NEW seq", () => {
    const l = new CricketLedger(T2);
    const closing = l.closeInnings();
    expect(bundleOf(l).bundle.inningsBreak?.seq, "premise").toBe(closing);
    l.undo(closing);
    expect(l.scorecard().live, "premise: the innings is open again").not.toBeNull();
    expect(bundleOf(l).bundle.inningsBreak, "the closing ball undone").toBeNull();
    const again = l.ball();
    const { bundle, breaks } = bundleOf(l);
    expect(breakSeqOf(breaks), "premise: the redo opened the break").toBe(again);
    expect(again).toBeGreaterThan(closing);
    expect(bundle.inningsBreak?.seq, "the break at the redo's seq").toBe(again);
  });

  it("two innings a side: innings 1's break states no target (the chase is not next); innings 3's states the engine's", () => {
    const l = new CricketLedger({ inningsPerSide: 2, ballsPerInnings: null });
    const closeByDeclaring = () => {
      l.ball({ bat: 2 });
      return l.push("cricket.innings.declare", {});
    };
    const rows: { index: number; target: "none" | "chase" }[] = [];
    for (let k = 0; k < 3; k++) {
      const seq = closeByDeclaring();
      const { bundle, breaks } = bundleOf(l);
      expect(breakSeqOf(breaks), `premise: declaring innings ${k + 1} opened its break`).toBe(seq);
      expect(bundle.inningsBreak?.seq, `innings ${k + 1}'s break seq`).toBe(seq);
      expect(bundle.inningsBreak?.inningsIndex, `innings ${k + 1}'s index`).toBe(k);
      if (k < 2) {
        expect(bundle.inningsBreak?.target, `innings ${k + 1}: the next innings is not the chase`).toBeNull();
        rows.push({ index: k, target: "none" });
        continue;
      }
      const opened = l.fork();
      opened.ball();
      const engineTarget = opened.scorecard().live?.target;
      expect(engineTarget, "premise: the fourth innings states a target").toEqual(expect.any(Number));
      expect(bundle.inningsBreak?.target, "innings 3's break: the engine's chase target").toBe(engineTarget);
      rows.push({ index: k, target: "chase" });
    }
    expect(rows.map((r) => r.target)).toEqual(["none", "none", "chase"]);
  });

  it("no innings break without a complete break list: the loader passes none for an incomplete replay", () => {
    const l = new CricketLedger(T2);
    l.closeInnings();
    const active = l.active();
    const known = overlayCricketBundleIds(inputsOf(l), active, replayDerived({ ...inputsOf(l), active }).breaks);
    expect(known.inningsBreak, "premise").not.toBeNull();
    const unknown = overlayCricketBundleIds(inputsOf(l), active, null);
    expect(unknown.inningsBreak, "breaks unknown").toBeNull();
    // Only the break is withheld: the rest of the bundle is the same fold's, and nothing fell back.
    expect(unknown).toEqual({ ...known, inningsBreak: null });
    expect(unknown.fellBack, "a missing break list is not a fallen-back scorecard").toBeUndefined();
  });
});

// T5 review I1 (orchestrator decision, 2026-12-01): the engine computes a DLS target only when the chase OPENS
// (`createInnings` sets `r2`, then `maybeComputeDlsTarget`), so at the break `chaseTarget` falls back to total + 1. The
// break states a target ONLY where the engine has stated the real figure; where it has yet to compute its DLS figure the
// target is null, and the chase's own `live.target` states it once the chase opens. The expected value is always the
// engine's own `live.target` at chase-open, never an arithmetic of ours.
describe("cricketInningsBreak.target under DLS — never a number the engine has not stated", () => {
  const T20_DLS = { ballsPerInnings: 120, dls: { enabled: true, edition: "standard" } };
  /** The chase's target as the engine states it once the chase opens on a dot. */
  const chaseOpenTarget = (l: CricketLedger) => {
    const opened = l.fork();
    opened.ball();
    const target = opened.scorecard().live?.target;
    expect(target, "premise: the open chase states a target").toEqual(expect.any(Number));
    return { target: target as number, opened };
  };
  const firstInningsRuns = (l: CricketLedger) => {
    const runs = l.scorecard().innings[0]?.total.runs;
    expect(runs, "premise: innings 1 has a total").toEqual(expect.any(Number));
    return runs as number;
  };

  it("innings 1 cut short mid-innings (rain revise): no target at the break — the engine's DLS figure differs from total + 1 — and the chase states it", () => {
    const l = new CricketLedger(T20_DLS);
    for (let i = 0; i < 40; i++) l.ball({ bat: 2 });
    l.push("cricket.revise", { oversPerSide: 15 });
    const closing = l.closeInnings();
    const state = l.state();
    expect(state.cfg.dls.enabled, "premise: DLS is on").toBe(true);
    expect(state.r2, "premise: the engine has not computed the chase's resources at the break").toBeNull();
    const { target, opened } = chaseOpenTarget(l);
    // The differential: the wrong answer (total + 1) is not the engine's, so a fallback would be caught.
    expect(target, "premise: the engine's DLS target is not total + 1").not.toBe(firstInningsRuns(l) + 1);
    const { bundle } = bundleOf(l);
    expect(bundle.inningsBreak, "the break is still named (the card airs, with no target line)").toEqual({
      seq: closing,
      inningsIndex: 0,
      target: null,
    });
    expect(bundleOf(opened).bundle.live?.target, "the chase states the engine's figure once it opens").toBe(target);
  });

  it("DLS on and no interruption: still no target at the break (the engine states its figure only at chase-open), then the chase's", () => {
    const l = new CricketLedger({ ...T20_DLS, ballsPerInnings: 12, minOversForResult: 1 });
    l.ball({ bat: 4, boundary: 4 });
    l.closeInnings();
    expect(l.state().r2, "premise: not computed yet").toBeNull();
    const { target, opened } = chaseOpenTarget(l);
    expect(bundleOf(l).bundle.inningsBreak?.target, "no figure the engine has not stated").toBeNull();
    expect(bundleOf(opened).bundle.live?.target).toBe(target);
  });

  it("a revise DURING the break: the engine states its DLS figure at the break, and the break carries exactly it", () => {
    const l = new CricketLedger(T20_DLS);
    for (let i = 0; i < 20; i++) l.ball({ bat: 3 });
    l.closeInnings();
    l.push("cricket.revise", { oversPerSide: 10 });
    expect(l.state().r2, "premise: the revise set the chase's resources").not.toBeNull();
    const { target } = chaseOpenTarget(l);
    expect(target, "premise: a real revision (the differential)").not.toBe(firstInningsRuns(l) + 1);
    expect(bundleOf(l).bundle.inningsBreak?.target).toBe(target);
  });

  it("a manual target (umpire-confirmed) wins at the break, as it does in the chase", () => {
    const l = new CricketLedger(T20_DLS);
    for (let i = 0; i < 10; i++) l.ball({ bat: 1 });
    l.push("cricket.revise", { oversPerSide: 12 });
    l.closeInnings();
    const manual = firstInningsRuns(l) + 7;
    l.push("cricket.revise", { target: manual });
    const { target } = chaseOpenTarget(l);
    expect(target, "premise: the engine's chase target is the manual one").toBe(manual);
    expect(bundleOf(l).bundle.inningsBreak?.target).toBe(target);
  });

  it("two innings a side with DLS configured: the engine runs no DLS there, so innings 3's break states its aggregate target", () => {
    const l = new CricketLedger({ inningsPerSide: 2, ballsPerInnings: 12, minOversForResult: 1, dls: { enabled: true, edition: "standard" } });
    expect(l.cfg.dls.enabled, "premise: the config accepts DLS on a two-innings match").toBe(true);
    for (let k = 0; k < 3; k++) {
      l.ball({ bat: 2 + k });
      l.closeInnings();
    }
    expect(l.state().r2, "premise: the engine never sets the chase's resources here").toBeNull();
    const { target } = chaseOpenTarget(l);
    expect(bundleOf(l).bundle.inningsBreak?.target, "innings 3's break: the engine's chase target").toBe(target);
  });

  it("DLS off: the break states the engine's target, which is the Laws' total + 1 (a normal match is unchanged)", () => {
    const l = new CricketLedger(T2);
    l.ball({ bat: 6, boundary: 6 });
    l.push("cricket.revise", { oversPerSide: 1 });
    l.closeInnings();
    const { target } = chaseOpenTarget(l);
    // Law 21 / the engine's single-innings rule with no revision: one more than the first innings.
    expect(target, "premise: the Laws' figure").toBe(firstInningsRuns(l) + 1);
    expect(bundleOf(l).bundle.inningsBreak?.target).toBe(target);
  });
});
