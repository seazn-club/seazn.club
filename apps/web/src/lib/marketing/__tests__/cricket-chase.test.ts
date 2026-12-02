// The product pages' cricket chase (cricket-chase.ts): the small model behind "one tap, four screens". Over length is
// the engine's own declaration, never a number typed here.
import { describe, expect, it } from "vitest";
import { cricketPadRules } from "@seazn/engine/pad";
import { BALLS_PER_OVER } from "../cricket-chase-rules";
import { BATTERS, BOWLERS, CHASE, ballsLeft, chaseOver, needText, openingChase, oversText, requiredRate, tap, undo, type ChaseKey, type ChaseState, chaseMoment } from "../cricket-chase";

const KEYS: ChaseKey[] = ["0", "1", "2", "3", "4", "6", "wide", "out"];
const ENGINE_BPO = cricketPadRules.ballsPerOver({});
const strip = (s: ChaseState) => ({ runs: s.runs, wkts: s.wkts, balls: s.balls, over: s.over, last: s.last });

describe("cricket chase model", () => {
  it("premise: the engine declares a positive over length and the model uses it", () => {
    expect(ENGINE_BPO).toBeGreaterThan(0);
    expect(BALLS_PER_OVER).toBe(ENGINE_BPO);
  });

  it("opening state is 27/2 after 3.1 overs chasing 49", () => {
    const s = openingChase();
    expect(strip(s)).toMatchObject({ runs: 27, wkts: 2, balls: 19 });
    expect(CHASE.target).toBe(49);
    expect(oversText(s.balls, ENGINE_BPO)).toBe(`${Math.floor(19 / ENGINE_BPO)}.${19 % ENGINE_BPO}`);
    expect(needText(s).runs).toBe(22);
    expect(chaseOver(s)).toBeNull();
  });

  it("a run adds to runs and balls; a wide adds one run and no ball", () => {
    const s = openingChase();
    expect(strip(tap(s, "4", ENGINE_BPO))).toMatchObject({ runs: 31, balls: 20, wkts: 2 });
    const w = tap(s, "wide", ENGINE_BPO);
    expect(w.runs).toBe(28);
    expect(w.balls).toBe(s.balls);
  });

  it("out adds a wicket and a ball and no runs", () => {
    const s = tap(openingChase(), "out", ENGINE_BPO);
    expect(strip(s)).toMatchObject({ runs: 27, wkts: 3, balls: 20 });
  });

  it("the over strip resets after the engine's balls-per-over legal balls", () => {
    let s = openingChase();
    const left = ENGINE_BPO - (s.balls % ENGINE_BPO);
    for (let i = 0; i < left; i++) s = tap(s, "0", ENGINE_BPO);
    expect(s.balls % ENGINE_BPO).toBe(0);
    expect(s.over.length).toBeGreaterThanOrEqual(left);
    s = tap(s, "wide", ENGINE_BPO); // a wide opens the next over's strip without using a ball
    expect(s.over).toEqual(["wd"]);
    s = tap(s, "1", ENGINE_BPO);
    expect(s.over).toEqual(["wd", "1"]);
  });

  it("undo restores the exact previous state, any number of times, and is a no-op at the opening state", () => {
    const a = openingChase();
    const b = tap(a, "2", ENGINE_BPO);
    const c = tap(b, "out", ENGINE_BPO);
    expect(strip(undo(c))).toEqual(strip(b));
    expect(strip(undo(undo(c)))).toEqual(strip(a));
    const back = undo(undo(c));
    expect(undo(back)).toBe(back);
    expect(undo(a)).toBe(a);
  });

  it("reaching the target ends the chase: further taps return the same object", () => {
    let s = openingChase();
    while (!chaseOver(s)) s = tap(s, "6", ENGINE_BPO);
    expect(chaseOver(s)).toBe("won");
    expect(s.runs).toBeGreaterThanOrEqual(CHASE.target);
    for (const k of KEYS) expect(tap(s, k, ENGINE_BPO)).toBe(s);
    expect(needText(s).runs).toBe(0);
  });

  it("ten wickets ends the chase the same way", () => {
    let s = openingChase();
    while (!chaseOver(s)) s = tap(s, "out", ENGINE_BPO);
    expect(chaseOver(s)).toBe("allOut");
    expect(s.wkts).toBe(CHASE.wicketsToFall);
    for (const k of KEYS) expect(tap(s, k, ENGINE_BPO)).toBe(s);
  });

  it("sweep: no sequence of taps yields negative runs, an eleventh wicket, or a tap accepted after the end", () => {
    let visited = 0;
    const walk = (s: ChaseState, depth: number) => {
      for (const k of KEYS) {
        const n = tap(s, k, ENGINE_BPO);
        visited++;
        expect(n.runs).toBeGreaterThanOrEqual(s.runs);
        expect(n.wkts).toBeLessThanOrEqual(CHASE.wicketsToFall);
        expect(n.balls - s.balls === 0 || n.balls - s.balls === 1).toBe(true);
        if (chaseOver(s)) expect(n).toBe(s);
        else if (depth > 1) walk(n, depth - 1);
      }
    };
    walk(openingChase(), 4);
    let nearWin = openingChase();
    while (CHASE.target - nearWin.runs > 6) nearWin = tap(nearWin, "4", ENGINE_BPO);
    walk(nearWin, 3);
    let nearOut = openingChase();
    while (nearOut.wkts < CHASE.wicketsToFall - 1) nearOut = tap(nearOut, "out", ENGINE_BPO);
    walk(nearOut, 3);
    expect(visited).toBeGreaterThan(1000);
  });
});

describe("cricket chase: balls left", () => {
  it("counts down from the innings' overs at the engine's over length", async () => {
    const { ballsLeft } = await import("../cricket-chase");
    const s = openingChase();
    expect(ballsLeft(s, ENGINE_BPO)).toBe(CHASE.overs * ENGINE_BPO - s.balls);
    expect(ballsLeft(tap(s, "1", ENGINE_BPO), ENGINE_BPO)).toBe(ballsLeft(s, ENGINE_BPO) - 1);
    expect(ballsLeft(tap(s, "wide", ENGINE_BPO), ENGINE_BPO)).toBe(ballsLeft(s, ENGINE_BPO));
  });
});

// What the stream tile announces after a tap. Expected values are worked by hand from the laws (a boundary is a four
// or a six; an over is `ballsPerOver` LEGAL balls; a wide is one run and not a ball), never read from the model.
describe("chaseMoment", () => {
  const play = (keys: ChaseKey[], bpo = 6) => keys.reduce((s, k) => tap(s, k, bpo), openingChase());

  it("nothing before the first tap, and nothing for a ball that is not a moment", () => {
    expect(chaseMoment(openingChase(), 6)).toEqual({ ball: null, endOfOver: null });
    for (const key of ["0", "1", "2", "3", "wide"] as const) expect(chaseMoment(play([key]), 6), key).toEqual({ ball: null, endOfOver: null });
  });

  it("a six, a four and a wicket each announce themselves, and are told apart", () => {
    expect(chaseMoment(play(["6"]), 6).ball).toBe("six");
    expect(chaseMoment(play(["4"]), 6).ball).toBe("four");
    expect(chaseMoment(play(["out"]), 6).ball).toBe("out");
    // Only the LAST ball: a six followed by a single is no longer a moment.
    expect(chaseMoment(play(["6", "1"]), 6).ball).toBeNull();
  });

  it("the sixth legal ball ends the over: its number, and every run scored in it, wides included", () => {
    // The demo opens 19 balls in (3.1) with a single on the strip. Five more legal balls and one wide finish over 4.
    const s = play(["2", "wide", "4", "0", "1", "6"]);
    expect(s.balls).toBe(24);
    expect(chaseMoment(s, 6)).toEqual({ ball: "six", endOfOver: { over: 4, runs: 1 + 2 + 1 + 4 + 0 + 1 + 6 } });
    // One ball earlier it had not ended.
    expect(chaseMoment(play(["2", "wide", "4", "0", "1"]), 6).endOfOver).toBeNull();
  });

  it("a wide after the over has ended is the next over's ball, not a second end of over", () => {
    const s = play(["2", "4", "0", "1", "6", "wide"]);
    expect(s.balls).toBe(24);
    expect(chaseMoment(s, 6).endOfOver).toBeNull();
  });

  it("the over length is the parameter's: five-ball overs end the over one legal ball in", () => {
    expect(chaseMoment(play(["1"], 5), 5).endOfOver).toEqual({ over: 4, runs: 2 });
    expect(chaseMoment(play(["1"], 6), 6).endOfOver).toBeNull();
  });

  it("taking the ball back takes its moment back", () => {
    expect(chaseMoment(undo(play(["6"])), 6)).toEqual({ ball: null, endOfOver: null });
  });
});

// The stream strip draws the crease and the bowler beside the score (the redrawn demo), so the model carries them. Every
// expected value below is worked by hand from the laws of the game, never read back from the model: a run off the bat
// goes to the facing batter and to the bowler; a wide is one run to the bowler and to nobody on the bat; the batters
// cross on an odd run and at the end of an over; a wicket brings in the next batter in the order.
describe("cricket chase: the crease and the bowler", () => {
  const play = (keys: ChaseKey[], from = openingChase(), bpo = 6) => keys.reduce((s, k) => tap(s, k, bpo), from);
  const strikerOf = (s: ChaseState) => s.crease[0]!;
  const orders = (s: ChaseState) => s.crease.map((b) => b.order);

  it("the opening crease and spells add up to the opening score, balls and wickets", () => {
    const s = openingChase();
    expect(s.crease).toHaveLength(2);
    expect(s.spells.reduce((n, sp) => n + sp.runs, 0)).toBe(s.runs);
    expect(s.spells.reduce((n, sp) => n + sp.balls, 0)).toBe(s.balls);
    expect(s.spells.reduce((n, sp) => n + sp.wkts, 0)).toBe(s.wkts);
    expect(s.lastOut).toBeNull();
    // the over on the strip is the bowler's: one ball so far
    expect(s.spells[s.bowler]).toMatchObject({ runs: 1, balls: 1 });
  });

  it("a four goes to the facing batter and his bowler, and nobody crosses", () => {
    const before = openingChase();
    const s = play(["4"]);
    expect(s.crease[0]).toEqual({ ...strikerOf(before), runs: strikerOf(before).runs + 4, balls: strikerOf(before).balls + 1 });
    expect(s.crease[1]).toEqual(before.crease[1]);
    expect(s.spells[s.bowler]).toEqual({ runs: 1 + 4, wkts: 0, balls: 2 });
  });

  it("a single and a three cross the batters; a dot and a two do not", () => {
    const before = openingChase();
    const crossed = [before.crease[1]!.order, before.crease[0]!.order];
    expect(orders(play(["1"]))).toEqual(crossed);
    expect(orders(play(["3"]))).toEqual(crossed);
    expect(orders(play(["0"]))).toEqual(orders(before));
    expect(orders(play(["2"]))).toEqual(orders(before));
  });

  it("a wide is a run to the bowler and to nobody on the bat, and no ball faced", () => {
    const before = openingChase();
    const s = play(["wide"]);
    expect(s.crease).toEqual(before.crease);
    expect(s.spells[s.bowler]).toEqual({ runs: 1 + 1, wkts: 0, balls: 1 });
  });

  it("the end of an over crosses the batters, and an odd run on its last ball crosses them back", () => {
    const before = openingChase();
    // five more legal balls finish over 4 (the demo opens one ball in): dots, so only the over's end moves them
    const dots = play(["0", "0", "0", "0", "0"]);
    expect(dots.balls % 6).toBe(0);
    expect(orders(dots)).toEqual([before.crease[1]!.order, before.crease[0]!.order]);
    expect(orders(play(["0", "0", "0", "0", "1"]))).toEqual(orders(before));
  });

  it("the next over is a new bowler with clean figures; the old one keeps his", () => {
    const done = play(["0", "0", "0", "0", "0"]);
    const next = play(["2"], done);
    expect(next.bowler).toBe((done.bowler + 1) % BOWLERS.length);
    expect(next.spells[next.bowler]).toEqual({ runs: 2, wkts: 0, balls: 1 });
    expect(next.spells[done.bowler]).toEqual(done.spells[done.bowler]);
    // a wide to open the over is the new bowler's too
    expect(play(["wide"], done).bowler).toBe(next.bowler);
  });

  it("a wicket sends in the next batter in the order and names the one who went", () => {
    const before = openingChase();
    const s = play(["out"]);
    expect(s.wkts).toBe(3);
    expect(s.lastOut).toEqual({ ...strikerOf(before), balls: strikerOf(before).balls + 1 });
    expect(s.crease[0]).toEqual({ order: 3 + 1, runs: 0, balls: 0 });
    expect(s.crease[1]).toEqual(before.crease[1]);
    expect(s.spells[s.bowler]).toEqual({ runs: 1, wkts: 1, balls: 2 });
    // the next ball is no longer his dismissal
    expect(play(["out", "1"]).lastOut).toBeNull();
    expect(BATTERS[s.crease[0]!.order]).toBeTruthy();
  });

  it("the tenth wicket leaves one batter and nobody is sent in", () => {
    let s = openingChase();
    while (!chaseOver(s)) s = tap(s, "out", 6);
    expect(s.wkts).toBe(10);
    expect(s.crease).toHaveLength(1);
    expect(BATTERS.length).toBe(CHASE.wicketsToFall + 1);
  });

  it("the required rate is the runs needed per over of the balls left, and none with no ball left", () => {
    expect(requiredRate(openingChase(), 6)).toBeCloseTo((22 * 6) / (20 * 6 - 19), 10);
    let s = openingChase();
    for (let i = 0; i < 101; i++) s = tap(s, "0", 6);
    expect(ballsLeft(s, 6)).toBe(0);
    expect(requiredRate(s, 6)).toBeNull();
  });

  it("sweep: from many states, every key keeps the bowlers' figures equal to the score, the balls and the wickets", () => {
    let visited = 0;
    const walk = (s: ChaseState, depth: number) => {
      for (const k of KEYS) {
        const n = tap(s, k, ENGINE_BPO);
        visited++;
        expect(n.spells.reduce((x, sp) => x + sp.runs, 0), "runs").toBe(n.runs);
        expect(n.spells.reduce((x, sp) => x + sp.balls, 0), "balls").toBe(n.balls);
        expect(n.spells.reduce((x, sp) => x + sp.wkts, 0), "wkts").toBe(n.wkts);
        expect(n.crease.length, "crease").toBe(n.wkts < CHASE.wicketsToFall ? 2 : 1);
        expect(new Set(orders(n)).size, "different batters").toBe(n.crease.length);
        for (const b of n.crease) expect(BATTERS[b.order], `batter ${b.order} has a name`).toBeTruthy();
        expect(BOWLERS[n.bowler], "the bowler has a name").toBeTruthy();
        // taking it back puts the crease and the bowlers back exactly
        if (n !== s) expect(undo(n)).toBe(s);
        if (!chaseOver(s) && depth > 1) walk(n, depth - 1);
      }
    };
    walk(openingChase(), 4);
    let nearEnd = openingChase();
    while (nearEnd.wkts < CHASE.wicketsToFall - 1) nearEnd = tap(nearEnd, "out", ENGINE_BPO);
    walk(nearEnd, 3);
    expect(visited).toBeGreaterThan(1000);
  });
});
