// Model 4 (design §6.6): mexicano seating and pairing, checked against the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §5 RB7-B1, B6 (ruling 326); §8 RB7-M2, M3, M4; §2 E5, E6). The places it is
// handed are already a strict order (L1 with L6's split done by the caller). Every expected value is derived by hand.
import { describe, expect, it } from "vitest";
import { MexicanoRefused, referenceMexicanoSeating } from "./mexicano-seating.ts";
import type { Pair } from "./americano-rotation.ts";

const places = (n: number): string[] => Array.from({ length: n }, (_, i) => `r${i + 1}`); // r1 is first place
const zeros = (ids: readonly string[]): Map<string, number> => new Map(ids.map((i) => [i, 0]));

describe("RB7-E5 E6 model 4: the empty case first", () => {
  it("RB7-E5 no players left: refused by name, never an empty round", () => {
    expect(() => referenceMexicanoSeating({ places: [], rotation: new Map(), courts: 1, history: [] })).toThrow(MexicanoRefused);
    expect(() => referenceMexicanoSeating({ places: [], rotation: new Map(), courts: 1, history: [] })).toThrow(/mexicano_needs_four/);
  });
  it("RB7-E6 fewer than 4 present: refused by name", () => {
    const p = places(3);
    expect(() => referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 1, history: [] })).toThrow(/mexicano_needs_four/);
  });
  it("RB7-E3 no court, a duplicate, or a player with no rotation is refused by name (assumptions as guards)", () => {
    const p = places(4);
    expect(() => referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 0, history: [] })).toThrow(/americano_needs_court/);
    expect(() => referenceMexicanoSeating({ places: [...p, "r1"], rotation: zeros(p), courts: 1, history: [] })).toThrow(/duplicate_player/);
    expect(() => referenceMexicanoSeating({ places: p, rotation: zeros(p.slice(1)), courts: 1, history: [] })).toThrow(/rotation_missing/);
  });
});

describe("RB7-M2 M3 model 4: courts by place, p1+p4 v p2+p3", () => {
  it("RB7-M3 one court of 4, no history: r1+r4 v r2+r3", () => {
    const p = places(4);
    expect(referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 1, history: [] })).toEqual({ sitters: [], courts: [{ team1: ["r1", "r4"], team2: ["r2", "r3"] }] });
  });
  it("RB7-M2 8 players, 2 courts: places 1–4 on court 1, 5–8 on court 2", () => {
    const p = places(8);
    expect(referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 2, history: [] }).courts).toEqual([
      { team1: ["r1", "r4"], team2: ["r2", "r3"] },
      { team1: ["r5", "r8"], team2: ["r6", "r7"] },
    ]);
  });
  it("RB7-M2 A1 spare courts are not seated: 8 players, 5 courts → 2 courts (c* = ⌊8/4⌋), no sitter", () => {
    const p = places(8);
    const s = referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 5, history: [] });
    expect(s.courts.length).toBe(2);
    expect(s.sitters).toEqual([]);
  });
});

describe("RB7-B1 B6 model 4: who sits (ruling 326)", () => {
  it("RB7-B6 a rotation tie on one court of 5 → the lowest placed sits", () => {
    const p = places(5);
    const s = referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 1, history: [] });
    expect(s.sitters).toEqual(["r5"]);
    expect(s.courts).toEqual([{ team1: ["r1", "r4"], team2: ["r2", "r3"] }]);
  });
  it("RB7-B6 B1 fewest sit-outs sit first, whatever the place: the leader who never sat sits before a last place who has", () => {
    const p = places(5);
    const rot = new Map([["r1", 0], ["r2", 1], ["r3", 1], ["r4", 1], ["r5", 1]]);
    const s = referenceMexicanoSeating({ places: p, rotation: rot, courts: 1, history: [] });
    expect(s.sitters).toEqual(["r1"]);
    expect(s.courts).toEqual([{ team1: ["r2", "r5"], team2: ["r3", "r4"] }]); // the playing four re-placed 1–4: r2, r3, r4, r5
  });
  it("RB7-B6 two sitters among a three-way tie on sit-outs: the two lowest placed of the tied", () => {
    const p = places(6);
    const rot = new Map([["r1", 0], ["r2", 1], ["r3", 0], ["r4", 1], ["r5", 0], ["r6", 1]]);
    // tied on 0: r1, r3, r5 → the two lowest placed of them sit: r5, r3
    expect(referenceMexicanoSeating({ places: p, rotation: rot, courts: 1, history: [] }).sitters).toEqual(["r3", "r5"]);
  });
});

describe("RB7-M4 model 4: the repeat-avoiding fallback", () => {
  const p = places(4);
  const run = (history: Pair[]) => referenceMexicanoSeating({ places: p, rotation: zeros(p), courts: 1, history }).courts[0];
  it("RB7-M4 1+4 repeats → 1+3 v 2+4", () => {
    expect(run([["r4", "r1"]])).toEqual({ team1: ["r1", "r3"], team2: ["r2", "r4"] });
  });
  it("RB7-M4 1+4 and 1+3 shapes both repeat → 1+2 v 3+4", () => {
    expect(run([["r1", "r4"], ["r2", "r4"]])).toEqual({ team1: ["r1", "r2"], team2: ["r3", "r4"] });
  });
  it("RB7-M4 all three repeat → the fewest repeats: shape 3 repeats one partnership, shapes 1 and 2 two", () => {
    expect(run([["r1", "r4"], ["r2", "r3"], ["r1", "r3"], ["r2", "r4"], ["r1", "r2"]])).toEqual({ team1: ["r1", "r2"], team2: ["r3", "r4"] });
  });
  it("RB7-M4 all three repeat equally → the earliest shape, 1+4 v 2+3", () => {
    expect(run([["r1", "r4"], ["r1", "r3"], ["r1", "r2"]])).toEqual({ team1: ["r1", "r4"], team2: ["r2", "r3"] });
  });
  it("RB7-M4 repeats count earlier occurrences (controller ruling, F2): a twice-met pair costs 2, so 1+2 v 3+4 (cost 1) beats 1+4 v 2+3 (cost 2) — a count of distinct repeated partnerships (1 each) would take 1+4 v 2+3", () => {
    // 1+4 met twice; 1+3 and 2+4 once each; 1+2 once. Shape costs by occurrences: S1 = 2 + 0, S2 = 1 + 1, S3 = 1 + 0.
    expect(run([["r1", "r4"], ["r4", "r1"], ["r1", "r3"], ["r2", "r4"], ["r1", "r2"]])).toEqual({ team1: ["r1", "r2"], team2: ["r3", "r4"] });
  });
  it("RB7-M4 occurrences tie → the earliest shape: 1+4 twice (2) against 1+3 and 2+4 once each (2) and 1+2, 3+4 once each (2)", () => {
    expect(run([["r1", "r4"], ["r1", "r4"], ["r1", "r3"], ["r2", "r4"], ["r1", "r2"], ["r3", "r4"]])).toEqual({ team1: ["r1", "r4"], team2: ["r2", "r3"] });
  });
  it("RB7-M4 a partnership from another court's players does not count against this court", () => {
    expect(run([["r1", "r9"]])).toEqual({ team1: ["r1", "r4"], team2: ["r2", "r3"] });
  });
});
