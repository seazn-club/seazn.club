// Model 3 (design §6.6): personal points and the one order, checked against the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §5 B4, B5, B10; §7 RB7-L1–L5, L4a (ruling 328); E11). Every expected value is
// derived by hand beside it.
import { describe, expect, it } from "vitest";
import { OrderRefused, referenceCredit, referenceOrder, type RefRow } from "./americano-order.ts";

const row = (id: string, pointsWon: number, pointsConceded: number, matchesWon: number, gamesPlayed: number, byes: number): RefRow => ({ id, pointsWon, pointsConceded, matchesWon, gamesPlayed, byes });

describe("RB7-E11 model 3: the empty case first", () => {
  it("RB7-E11 no rows → no places (an empty table is the caller's to refuse; the order over nothing is nothing)", () => {
    expect(referenceOrder([])).toEqual([]);
  });
  it("RB7-E11 a table with no decided match: every player at 0, all tied, shared place 1", () => {
    const rows = ["a", "b", "c"].map((id) => row(id, 0, 0, 0, 0, 0));
    expect(referenceOrder(rows)).toEqual([{ id: "a", place: 1 }, { id: "b", place: 1 }, { id: "c", place: 1 }]);
  });
  it("RB7-B5 a player with 0 games has an average of 0, so the credit is 0 (§12: 5 players, a player with 0 games sits round 1)", () => {
    expect(referenceCredit({ won: 0, games: 0, byes: 1 }, "average")).toBe(0);
  });
  it("RB7-L1 a negative, fractional or NaN field is refused by name (assumption as a guard)", () => {
    expect(() => referenceCredit({ won: -1, games: 1, byes: 0 }, "average")).toThrow(OrderRefused);
    expect(() => referenceCredit({ won: 1.5, games: 1, byes: 0 }, "average")).toThrow(/row_invalid/);
    expect(() => referenceOrder([row("a", Number.NaN, 0, 0, 0, 0)])).toThrow(/row_invalid/);
  });
});

describe("RB7-B5 L4a model 3: the credit, to one decimal, half-up (ruling 328)", () => {
  it("RB7-L4a 21 points over 4 games with 1 bye = 21 + 21/4 = 26.25 → 26.3 = 263 tenths; 23 over 7 with 1 bye = 23 + 23/7 = 26.2857… → 26.3 = 263", () => {
    expect(referenceCredit({ won: 21, games: 4, byes: 1 }, "average")).toBe(263);
    expect(referenceCredit({ won: 23, games: 7, byes: 1 }, "average")).toBe(263);
  });
  it("RB7-L4a half-up at exactly .x5: 5 over 4 games with 1 bye = 5 + 1.25 = 6.25 → 6.3 = 63; 1 over 4 with 1 bye = 1.25 → 1.3 = 13", () => {
    expect(referenceCredit({ won: 5, games: 4, byes: 1 }, "average")).toBe(63);
    expect(referenceCredit({ won: 1, games: 4, byes: 1 }, "average")).toBe(13);
    expect(referenceCredit({ won: 1, games: 8, byes: 1 }, "average")).toBe(11); // 1.125 → 1.1 (below .x5 goes down)
  });
  it("RB7-B5 byes × average: 30 over 4 games with 2 byes = 30 + 15 = 45.0 = 450; no byes = 10 × points", () => {
    expect(referenceCredit({ won: 30, games: 4, byes: 2 }, "average")).toBe(450);
    expect(referenceCredit({ won: 17, games: 3, byes: 0 }, "average")).toBe(170);
  });
  it("RB7-B4 credit 'nothing': a bye earns 0, so the total is the points won", () => {
    expect(referenceCredit({ won: 21, games: 4, byes: 1 }, "none")).toBe(210);
  });
});

describe("RB7-L1 L2 L4 L4a L5 model 3: one order", () => {
  it("RB7-L4a the 328 pair: both 263 tenths, so point difference decides — +6 before 0 (exact fractions would put 26.2857 first)", () => {
    const a = row("a", 21, 15, 1, 4, 1); // diff +6
    const b = row("b", 23, 23, 1, 7, 1); // diff 0
    expect(referenceOrder([b, a])).toEqual([{ id: "a", place: 1 }, { id: "b", place: 2 }]);
  });
  it("RB7-L1 each rung decides alone, in order: points, then diff, then matches won, then a shared place", () => {
    // points: c (30) over d (29) though d's diff and wins are larger
    expect(referenceOrder([row("d", 29, 0, 5, 5, 0), row("c", 30, 40, 0, 5, 0)]).map((x) => x.id)).toEqual(["c", "d"]);
    // diff: equal points; f (+3) over e (+1) though e won more
    expect(referenceOrder([row("e", 20, 19, 4, 5, 0), row("f", 20, 17, 1, 5, 0)]).map((x) => x.id)).toEqual(["f", "e"]);
    // matches won: equal points and diff; h (3) over g (2)
    expect(referenceOrder([row("g", 20, 18, 2, 5, 0), row("h", 20, 18, 3, 5, 0)]).map((x) => x.id)).toEqual(["h", "g"]);
  });
  it("RB7-L4 competition ranking: 1, 2=, 2=, 4 — a shared place takes one number and skips the next", () => {
    const rows = [row("z", 10, 5, 1, 2, 0), row("y", 20, 5, 2, 2, 0), row("x", 10, 5, 1, 2, 0), row("w", 5, 5, 0, 2, 0)];
    expect(referenceOrder(rows)).toEqual([{ id: "y", place: 1 }, { id: "x", place: 2 }, { id: "z", place: 2 }, { id: "w", place: 4 }]);
  });
  it("RB7-L4 L5 the order never reads the id: renaming every player leaves every place where it was (no head-to-head, no by-id break)", () => {
    const rows = [row("m", 12, 10, 1, 3, 1), row("n", 12, 10, 1, 3, 1), row("o", 15, 9, 2, 3, 0)];
    const places = referenceOrder(rows);
    const renamed = referenceOrder(rows.map((r) => ({ ...r, id: `zz-${r.id === "m" ? "3" : r.id === "n" ? "1" : "2"}` })));
    const byStats = (ps: { id: string; place: number }[], ids: string[]) => ids.map((i) => ps.find((p) => p.id === i)!.place);
    expect(byStats(places, ["m", "n", "o"])).toEqual(byStats(renamed, ["zz-3", "zz-1", "zz-2"]));
    expect(byStats(places, ["m", "n", "o"])).toEqual([1, 1, 3]); // m, n: 12 + 12/3 = 16.0; o: 15.0

  });
  it("RB7-B10 L2 a credited sit-out is not a game: 12 points in 3 games and 1 credited sit-out = 12 + 4 = 16.0 (a game in the denominator would give 15.0)", () => {
    expect(referenceCredit({ won: 12, games: 3, byes: 1 }, "average")).toBe(160);
  });
  it("RB7-B4 with 'none', a bye never lifts a player: 20 + 1 bye ties 20 with no bye on points, and diff decides", () => {
    expect(referenceOrder([row("a", 20, 20, 2, 4, 1), row("b", 20, 18, 1, 5, 0)], "none")).toEqual([{ id: "b", place: 1 }, { id: "a", place: 2 }]);
    expect(referenceOrder([row("a", 20, 20, 2, 4, 1), row("b", 20, 18, 1, 5, 0)], "average")).toEqual([{ id: "a", place: 1 }, { id: "b", place: 2 }]); // 25.0 v 20.0
  });
});
