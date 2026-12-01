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
import { cricketBundlePersonIdsIn, nameCricketBundle, overlayCricketBundleIds, replayDerived } from "../recent";
import type { CricketScorecard } from "@seazn/engine/sports/cricket";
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
    expect(bundle.inningsBreak).toEqual({
      seq: closing,
      inningsIndex: sc.innings.length - 1,
      target: engineTarget,
      // T6a review I1: pinned exactly by "the break's side and last crease" below.
      side: expect.any(Number),
      crease: expect.any(Object),
    });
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
      side: expect.any(Number),
      crease: expect.any(Object),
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

// ---------------------------------------------------------------------------------------------------------------------
// T6a review I1 (per-sport overlay T6b): the strip was blank for the whole break. The break now carries the closed
// innings' SIDE (its row, home 0 / away 1 — the scorecard's own `innings[i].side`) and its LAST CREASE: the batters the
// engine lists not out (and, when the side was all out, the batter whose fall closed it — `fallOfWickets`' last), the
// last over's last bowler with his figures, and that over's balls. Every value below is read off the engine's scorecard.
type Innings = CricketScorecard["innings"][number];
/** The batters the strip keeps at the break, off the engine's own lines: the not-outs, plus the last wicket's batter when
 *  fewer than two remain (all out), in batting order. */
function lastCreaseOf(inn: Innings) {
  const notOut = inn.batting.filter((b) => b.dismissal.kind === "not_out");
  const lastOut = inn.fallOfWickets.at(-1)?.batter;
  const lines =
    notOut.length >= 2 || lastOut === undefined ? notOut : [...notOut, inn.batting.find((b) => b.person === lastOut)!];
  return [...lines].sort((a, b) => a.order - b.order);
}
const sidesOf = (l: CricketLedger) => [l.lineups.home.entrantId, l.lineups.away.entrantId];

describe("the break's side and last crease (T6a review I1)", () => {
  it("a quota close: the batting side's row, its two not-out batters (nobody on strike), the last over's bowler and balls", () => {
    const l = new CricketLedger(T2);
    l.ball({ bat: 4, boundary: 4 });
    l.ball({ out: true });
    l.ball({ bat: 1 });
    l.closeInnings();
    const brk = bundleOf(l).bundle.inningsBreak!;
    const inn = l.scorecard().innings[0]!;
    expect(sidesOf(l).indexOf(inn.side), "premise: home bats first (the ledger's toss)").toBe(0);
    expect(brk.side).toBe(sidesOf(l).indexOf(inn.side));
    const kept = lastCreaseOf(inn);
    expect(kept.length, "premise: two not out at a quota close").toBe(2);
    expect(brk.crease!.batters).toEqual(
      kept.map((b) => ({
        name: b.person, runs: b.runs, balls: b.balls, onStrike: false, order: b.order, fours: b.fours, sixes: b.sixes,
        strikeRate: b.strikeRate,
      })),
    );
    const last = inn.overs.at(-1)!;
    const bowlerId = last.bowlers?.at(-1) ?? last.bowler!;
    const line = inn.bowling.find((b) => b.person === bowlerId)!;
    expect(brk.crease!.bowler).toEqual({
      name: bowlerId, overs: line.overs, maidens: line.maidens, runs: line.runs, wickets: line.wickets,
    });
    expect(brk.crease!.thisOver).toEqual(last.balls);
    expect(last.balls.length, "premise: the last over has balls").toBeGreaterThan(0);
  });

  it("all out: the last man and the batter whose fall closed the innings; the unfinished last over's balls", () => {
    const l = new CricketLedger(T2);
    l.ball({ bat: 2 });
    let wickets = 0;
    while (l.scorecard().live !== null && wickets < 20) {
      l.ball({ out: true });
      wickets++;
    }
    const sc = l.scorecard();
    const inn = sc.innings[0]!;
    expect(inn.closed, "premise: the innings closed").toBe(true);
    expect(inn.total.wickets, "premise: all out").toBe(wickets);
    expect(inn.total.legalBalls, "premise: before the quota").toBeLessThan(12);
    const brk = bundleOf(l).bundle.inningsBreak!;
    const kept = lastCreaseOf(inn);
    expect(kept.length, "premise: one not out and the last wicket").toBe(2);
    expect(brk.crease!.batters.map((b) => b.name)).toEqual(kept.map((b) => b.person));
    expect(brk.crease!.thisOver).toEqual(inn.overs.at(-1)!.balls);
  });

  it("a split last over (Law 17.8, CK-BC-1): the bowler kept is the one who finished it, with his own figures", () => {
    const l = new CricketLedger(T2);
    l.dots(6);
    l.ball({ bat: 1 });
    l.ball({ bat: 4, boundary: 4 });
    const away = [...l.lineups.away.slots].sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0)).map((x) => x.personId);
    const relief = away.at(-3)!;
    l.push("cricket.bowler.change", { bowler: relief, reason: "incapacitated" });
    l.ball({ bat: 2 });
    l.closeInnings();
    const inn = l.scorecard().innings[0]!;
    const last = inn.overs.at(-1)!;
    expect(last.bowlers, "premise: the engine logged the split").toHaveLength(2);
    expect(last.bowlers!.at(-1), "premise: the relief finished it").toBe(relief);
    expect(last.bowler, "premise: `bowler` stays the over's first").not.toBe(relief);
    const line = inn.bowling.find((b) => b.person === relief)!;
    expect(bundleOf(l).bundle.inningsBreak!.crease!.bowler).toEqual({
      name: relief, overs: line.overs, maidens: line.maidens, runs: line.runs, wickets: line.wickets,
    });
  });

  it("two innings a side: each break names its own side (home, away, home)", () => {
    const l = new CricketLedger({ inningsPerSide: 2, ballsPerInnings: null });
    const rows: number[] = [];
    for (let k = 0; k < 3; k++) {
      l.ball({ bat: 2 });
      l.push("cricket.innings.declare", {});
      const brk = bundleOf(l).bundle.inningsBreak!;
      const inn = l.scorecard().innings[k]!;
      expect(brk.side, `innings ${k + 1}`).toBe(sidesOf(l).indexOf(inn.side));
      rows.push(brk.side!);
    }
    expect(rows, "the engine's own batting order of the innings").toEqual([0, 1, 0]);
  });

  it("the names: every kept person is looked up (the loader's id list) and named; no id reaches the wire", () => {
    const l = new CricketLedger(T2);
    l.ball({ bat: 1 });
    l.closeInnings();
    const bundle = bundleOf(l).bundle;
    // Mid-break the crease and the closed over hold nobody (the engine states no live innings): only the break names them.
    expect(bundle.live, "premise: no live crease at the break").toBeNull();
    const brk = bundle.inningsBreak!;
    const people = [...brk.crease!.batters.map((b) => b.name!), brk.crease!.bowler!.name!];
    expect(people.length, "anti-vacuity").toBe(3);
    const ids = cricketBundlePersonIdsIn(bundle);
    for (const id of people) expect(ids, `${id} is looked up`).toContain(id);
    const named = nameCricketBundle(bundle, (id) =>
      typeof id === "string" ? { name: `Name of ${id}`, masked: id === people[0] } : undefined,
    ).inningsBreak!;
    expect(named.crease!.batters.map((b) => b.name)).toEqual(people.slice(0, 2).map((id) => `Name of ${id}`));
    expect(named.crease!.batters[0]!.masked, "the consent layer's marker rides (I2)").toBe(true);
    expect(named.crease!.bowler!.name).toBe(`Name of ${people[2]}`);
    expect({ seq: named.seq, inningsIndex: named.inningsIndex, target: named.target, side: named.side }).toEqual({
      seq: brk.seq, inningsIndex: brk.inningsIndex, target: brk.target, side: brk.side,
    });
    for (const id of people) expect(JSON.stringify(named), "no person id on the wire").not.toContain(`"${id}"`);
  });
});
