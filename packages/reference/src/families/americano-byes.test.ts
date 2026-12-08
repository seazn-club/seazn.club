// Model 2 (design §6.6): bye fairness, checked against the RULEBOOK alone (rulebook-W7-americano-mexicano-ladder.md §5,
// RB7-B1, B2, B7, B9, B10; §12 edge table). Every expected value is derived by hand beside it; the schedules are literals.
import { describe, expect, it } from "vitest";
import { ByeRefused, byeVerdict, expectedByes, joinerBaseline } from "./americano-byes.ts";
import type { RefRound } from "./americano-rotation.ts";

const p = (i: number): string => `p${i}`;
const ALL = (n: number) => (): string[] => Array.from({ length: n }, (_, i) => p(i));
/** A round of one court seating `seat` and sitting `byes` (partnerships do not matter to model 2). */
const round = (seat: number[], byes: number[]): RefRound => ({ matches: [{ team1: [p(seat[0]!), p(seat[1]!)], team2: [p(seat[2]!), p(seat[3]!)] }], byes: byes.map(p) });

describe("RB7-B1 model 2: the empty case first", () => {
  it("RB7-E12 zero rounds is refused by name, never a gap of 0 over nothing", () => {
    expect(() => byeVerdict([], ALL(4), new Map())).toThrow(ByeRefused);
    expect(() => byeVerdict([], ALL(4), new Map())).toThrow(/no_rounds/);
  });
  it("RB7-B9 the empty present field's minimum is 0 (nobody to stay level with)", () => {
    expect(joinerBaseline(new Map())).toBe(0);
  });
});

describe("RB7-B1 B2 model 2: even rotation", () => {
  it("§12 6 players, 1 court, 6 rounds: 2 byes a round, 12 over 6 players = 2 each (B2: ⌊6·2/6⌋ = ⌈6·2/6⌉ = 2), gap ≤ 1 after every round", () => {
    const rounds = [round([2, 3, 4, 5], [0, 1]), round([0, 1, 4, 5], [2, 3]), round([0, 1, 2, 3], [4, 5]), round([2, 3, 4, 5], [0, 1]), round([0, 1, 4, 5], [2, 3]), round([0, 1, 2, 3], [4, 5])];
    const v = byeVerdict(rounds, ALL(6), new Map());
    expect(v.checkedRounds).toBe(6);
    expect(v.maxGap).toBe(1); // after round 1: {0,1} on 1, the rest on 0
    expect([...v.perPlayer.values()]).toEqual([2, 2, 2, 2, 2, 2]);
    expect(expectedByes(6, 1, 6)).toEqual({ min: 2, max: 2 });
  });
  it("§12 10 players, 2 courts, 9 rounds: 18 byes over 10 players → 1 or 2 each (B2: ⌊9·2/10⌋ = 1, ⌈1.8⌉ = 2)", () => {
    expect(expectedByes(10, 2, 9)).toEqual({ min: 1, max: 2 });
  });
  it("RB7-B2 E4 12 players, 2 courts: c* = 2, 4 byes a round; after 3 rounds 12 byes over 12 → exactly 1 each", () => {
    expect(expectedByes(12, 2, 3)).toEqual({ min: 1, max: 1 });
    expect(expectedByes(8, 2, 7)).toEqual({ min: 0, max: 0 }); // no byes at n = 4c*
    expect(expectedByes(8, 5, 7)).toEqual({ min: 0, max: 0 }); // spare courts are no byes: c* = 2
  });
  it("RB7-B1 B3 a player sitting twice before another sat once is a gap of 2 (today's pivot defect, B3)", () => {
    // 5 players, 1 court: p4 sits rounds 1 and 2 while p0 has never sat
    const rounds = [round([0, 1, 2, 3], [4]), round([0, 1, 2, 3], [4])];
    const v = byeVerdict(rounds, ALL(5), new Map());
    expect(v.maxGap).toBe(2);
    expect(v.perPlayer.get(p(4))).toBe(2);
    expect(v.perPlayer.get(p(0))).toBe(0);
  });
});

describe("RB7-B7 B9 B10 model 2: joiners, missed rounds and the baseline", () => {
  it("RB7-B9 a joiner starts at the present field's minimum, so B1 holds among present players (a joiner at 0 would open a gap of 2)", () => {
    // 5 players p0..p4, 1 court; each sits once in rounds 1–5. Before round 6, p5 joins: field minimum = 1 → baseline 1.
    const first = [0, 1, 2, 3, 4].map((s) => round([0, 1, 2, 3, 4].filter((x) => x !== s).slice(0, 4), [s]));
    const present = (r: number): string[] => (r <= 5 ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5]).map(p);
    const counts = new Map([0, 1, 2, 3, 4].map((i) => [p(i), 1]));
    expect(joinerBaseline(counts)).toBe(1);
    // round 6: 6 present, 1 court → 2 byes; p0 and p5 sit
    const r6 = round([1, 2, 3, 4], [0, 5]);
    const v = byeVerdict([...first, r6], present, new Map([[p(5), 1]]));
    expect(v.maxGap).toBe(1); // rotation: p0 2, p5 2 (1 + 1), the rest 1
    expect(v.checkedRounds).toBe(6);
    expect(v.perPlayer.get(p(5))).toBe(1); // byes are the seats withheld, the baseline is not a bye (B7)
    // a joiner held at 0 who plays while two of the field sit a second time opens the gap; the B9 baseline closes it:
    const r6b = round([0, 5, 1, 2], [3, 4]);
    expect(byeVerdict([...first, r6b], present, new Map()).maxGap).toBe(2); // p3, p4 on 2, p5 on 0
    expect(byeVerdict([...first, r6b], present, new Map([[p(5), 1]])).maxGap).toBe(1);
  });
  it("RB7-B7 a missed round (absent) is not a bye and counts in no gap", () => {
    // p4 absent in round 1 (not yet joined): not seated, not a bye. Round 1 seats p0..p3.
    const rounds = [round([0, 1, 2, 3], [])];
    const v = byeVerdict(rounds, () => [0, 1, 2, 3].map(p), new Map());
    expect(v.perPlayer.get(p(4))).toBeUndefined();
    expect(v.maxGap).toBe(0);
  });
  it("RB7-B1 a bye or a seat naming a player who is not present is refused by name (assumption as a guard)", () => {
    expect(() => byeVerdict([round([0, 1, 2, 3], [4])], () => [0, 1, 2, 3].map(p), new Map())).toThrow(/not_present/);
    expect(() => byeVerdict([round([0, 1, 2, 9], [])], () => [0, 1, 2, 3].map(p), new Map())).toThrow(/not_present/);
  });
  it("RB7-B10 a credited sit-out carried in the baseline counts for rotation exactly as a bye", () => {
    // p0 holds a credited sit-out (baseline 1). 5 players, 1 court: p0 sitting round 1 would make 2 v 0 → gap 2.
    const v = byeVerdict([round([1, 2, 3, 4], [0])], ALL(5), new Map([[p(0), 1]]));
    expect(v.maxGap).toBe(2);
    const w = byeVerdict([round([0, 2, 3, 4], [1])], ALL(5), new Map([[p(0), 1]]));
    expect(w.maxGap).toBe(1);
  });
});
