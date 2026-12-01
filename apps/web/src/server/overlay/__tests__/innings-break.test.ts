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
