// The double-elimination dead-seat table, checked against the rulebook alone
// (rulebook-W6-double-elim.md §3 structure, §4 losers'-bracket shape, §5 byes and dead seats).
// Every expected value below is derived BY HAND from the rule text or a worked example, with the derivation beside it.
// Nothing here is read from the product or the engine (R9).
import { describe, expect, it } from "vitest";
import { doubleElimDeadLines, NoDoubleElimBracket, type DeadLine } from "./draw-dead-seats.ts";

const line = (round: number, game: number, dead: 1 | 2): DeadLine => ({ round, game, dead });
const frameOf = (n: number): number => {
  let f = 2;
  while (f < n) f *= 2;
  return f;
};

// rulebook rows: RB6-E3, RB6-D1 (frame), RB6-B1 (no bye -> no dead seat), RB6-E1/E2 (refusals)
describe("X-DE-7 W6 dead seats: the empty case first", () => {
  // A power of two fills its frame: no bye, so no dead seat. These are NAMED cases, never an empty pass.
  const POWERS = [2, 4, 8, 16, 32, 64] as const;
  it("a power of two has no dead line (frame = n, so no bye)", () => {
    for (const n of POWERS) expect(doubleElimDeadLines(n), `n=${n}`).toEqual([]);
    expect(POWERS.length, "named powers checked").toBe(6);
  });

  it("0 and 1 entrants have no bracket: refused by name, never an empty answer", () => {
    expect(() => doubleElimDeadLines(0)).toThrow(NoDoubleElimBracket);
    expect(() => doubleElimDeadLines(1)).toThrow(NoDoubleElimBracket);
  });

  it("a field that is not a whole number of entrants is refused the same way", () => {
    for (const n of [-1, 2.5, Number.NaN]) expect(() => doubleElimDeadLines(n), `n=${n}`).toThrow(NoDoubleElimBracket);
  });
});

// rulebook rows: RB6-E4, RB6-B3, §5 examples
describe("X-DE-7 W6 dead seats: the rulebook's own examples (this IS the oracle)", () => {
  // Frame 8 -> byes to seeds 1..8-n. WB round 1 on the rulebook's chalk example: 1v8, 4v5, 3v6, 2v7 (games 1..4).
  // LB 1.j = loser of WB 1.(2j-1) v loser of WB 1.(2j) (RB6-X1). LB 2.p = winner of LB 1.p v a WB loser (RB6-X2).
  it("n=3 -> LB 1.1 has one dead seat", () => {
    // frame 4: byes to seed 1 (game 1v4). LB 1.1 = loser(1v4) [dead] v loser(2v3) [live] -> 1 dead.
    expect(doubleElimDeadLines(3)).toEqual([line(1, 1, 1)]);
  });

  it("n=5 -> LB 1.1 (1), LB 1.2 (2), LB 2.2 (1)", () => {
    // byes: seeds 1,2,3 = games 1 (1v8), 3 (3v6), 4 (2v7); game 2 (4v5) is real.
    // LB 1.1 = games 1,2 -> 1 dead.  LB 1.2 = games 3,4 -> 2 dead (void).
    // LB 2.2 = winner of LB 1.2 [dead, its line is void] v loser of WB 2.1 [live] -> 1 dead. LB 2.1's feeder LB 1.1 is a bye line, its winner is live.
    expect(doubleElimDeadLines(5)).toEqual([line(1, 1, 1), line(1, 2, 2), line(2, 2, 1)]);
  });

  it("n=6 -> LB 1.1 (1), LB 1.2 (1); LB round 1 has no match (rulebook section 5 example)", () => {
    // byes: seeds 1,2 = games 1 (1v8) and 4 (2v7). LB 1.1 = games 1,2 -> 1 dead. LB 1.2 = games 3,4 -> 1 dead.
    expect(doubleElimDeadLines(6)).toEqual([line(1, 1, 1), line(1, 2, 1)]);
  });

  it("n=7 -> LB 1.1 (1) (rulebook section 5 example)", () => {
    // bye: seed 1 = game 1 (1v8). LB 1.1 = games 1,2 -> 1 dead. LB 1.2 = games 3,4, both real -> none.
    expect(doubleElimDeadLines(7)).toEqual([line(1, 1, 1)]);
  });

  it("on a frame of 8 the number of LB lines with a dead seat is the number of byes: 3, 2, 1", () => {
    const byesOfFrame8 = [
      [5, 3],
      [6, 2],
      [7, 1],
    ] as const;
    for (const [n, byes] of byesOfFrame8) expect(doubleElimDeadLines(n).length, `n=${n}`).toBe(byes);
    expect(byesOfFrame8.length, "sizes checked").toBe(3);
  });
});

// rulebook rows: RB6-X1 (LB round 1 pairing), RB6-B3 (dead seats down both edges)
describe("X-DE-7 W6 dead seats: a frame of 16, derived from the rulebook's n=16 chalk draw", () => {
  // The chalk draw: 1v16, 8v9, 5v12, 4v13, 3v14, 6v11, 7v10, 2v15 = WB round-1 games 1..8, so the better seed of
  // game g is  1, 8, 5, 4, 3, 6, 7, 2.  Byes go to seeds 1..16-n, so game g is a bye iff its better seed <= 16-n.
  // LB 1.j = games 2j-1, 2j (RB6-X1). A dead:2 line in round 1 voids; LB 2.p is fed by the winner of LB 1.p (RB6-X2).
  it("n=9 (byes: seeds 1..7): LB 1.1 (1); LB 1.2, 1.3, 1.4 (2 each); LB 2.2, 2.3, 2.4 (1 each)", () => {
    // game 2 (8v9) is the only real game: LB 1.1 = {1 bye, 8 real} -> 1.  LB 1.2 = {5,4} both byes, LB 1.3 = {3,6}, LB 1.4 = {7,2} -> 2 each.
    expect(doubleElimDeadLines(9)).toEqual([
      line(1, 1, 1), line(1, 2, 2), line(1, 3, 2), line(1, 4, 2),
      line(2, 2, 1), line(2, 3, 1), line(2, 4, 1),
    ]);
  });

  it("n=10 (byes: seeds 1..6): LB 1.1 (1), 1.2 (2), 1.3 (2), 1.4 (1); LB 2.2, 2.3 (1 each)", () => {
    // real games: 2 (8v9) and 7 (7v10). LB 1.1 = {1 bye, 8 real} -> 1.  LB 1.2 = {5,4} -> 2.  LB 1.3 = {3,6} -> 2.  LB 1.4 = {7 real, 2 bye} -> 1.
    expect(doubleElimDeadLines(10)).toEqual([
      line(1, 1, 1), line(1, 2, 2), line(1, 3, 2), line(1, 4, 1),
      line(2, 2, 1), line(2, 3, 1),
    ]);
  });

  it("n=11 (byes: seeds 1..5): LB 1.1 (1), 1.2 (2), 1.3 (1), 1.4 (1); LB 2.2 (1)", () => {
    // real games: 2 (8), 6 (6), 7 (7). LB 1.1 = {1 bye, 8} -> 1.  LB 1.2 = {5,4} -> 2.  LB 1.3 = {3 bye, 6} -> 1.  LB 1.4 = {7, 2 bye} -> 1.
    expect(doubleElimDeadLines(11)).toEqual([
      line(1, 1, 1), line(1, 2, 2), line(1, 3, 1), line(1, 4, 1),
      line(2, 2, 1),
    ]);
  });

  it("n=12 (byes: seeds 1..4): one dead seat on every LB round-1 line, no void line, nothing in round 2", () => {
    // byes: games 1 (1), 4 (4), 5 (3), 8 (2). LB 1.1 = {1,8 real}, LB 1.2 = {5 real, 4}, LB 1.3 = {3, 6 real}, LB 1.4 = {7 real, 2} -> 1 each.
    expect(doubleElimDeadLines(12)).toEqual([line(1, 1, 1), line(1, 2, 1), line(1, 3, 1), line(1, 4, 1)]);
  });
});

// rulebook rows: RB6-B1 to RB6-B3
describe("X-DE-7 W6 dead seats: what the bye rules state, swept over n = 2..64", () => {
  // The rule text, not an order of games: every bye (n < frame) removes one WB loser, so round 1 holds exactly
  // `frame - n` dead seats (RB6-B1). The dead seats sit on LB 1.j = games 2j-1, 2j. The rulebook's chalk draws show the
  // better seeds of the two games that share an LB 1 line sum to M+1, M = frame/2 games (frame 16: 1+8, 5+4, 3+6, 7+2 = 9;
  // frame 8: 1+4, 3+2 = 5), so one line's two better seeds are {s, M+1-s}, s = 1..M/2. A game is a bye iff its
  // better seed <= byes. That gives each round-1 line's dead count without any game order.
  const SIZES = Array.from({ length: 63 }, (_, i) => i + 2);

  const roundOne = (n: number) => doubleElimDeadLines(n).filter((l) => l.round === 1);

  it("round 1 holds exactly frame - n dead seats (each bye's loser seat is dead)", () => {
    let checked = 0;
    for (const n of SIZES) {
      const byes = frameOf(n) - n;
      const seats = roundOne(n).reduce((s, l) => s + l.dead, 0);
      expect(seats, `n=${n}`).toBe(byes);
      checked++;
    }
    expect(checked, "sizes checked").toBe(63);
  });

  it("each round-1 line's dead count is the number of byes among its two games (1 = bye line, 2 = void)", () => {
    let checked = 0;
    for (const n of SIZES) {
      const frame = frameOf(n);
      const byes = frame - n;
      const M = frame / 2;
      // the multiset of dead counts over the M/2 round-1 lines, from the seed pairs {s, M+1-s}
      const expected: number[] = [];
      for (let s = 1; s <= M / 2; s++) {
        const dead = (s <= byes ? 1 : 0) + (M + 1 - s <= byes ? 1 : 0);
        if (dead > 0) expected.push(dead);
      }
      const got = roundOne(n).map((l) => l.dead);
      expect([...got].sort(), `n=${n}`).toEqual([...expected].sort());
      checked++;
    }
    expect(checked, "sizes checked").toBe(63);
  });

  it("(i) a dead:2 line in round 1 is a pair of two byes: the closed form max(0, byes - frame/4)", () => {
    // pairs {s, M+1-s} with both <= byes: s >= M+1-byes and s <= M/2 -> max(0, byes - M/2) lines, M = frame/2.
    let checked = 0;
    let voidLines = 0;
    for (const n of SIZES) {
      const frame = frameOf(n);
      const expected = Math.max(0, frame - n - frame / 4);
      const got = roundOne(n).filter((l) => l.dead === 2).length;
      expect(got, `n=${n}`).toBe(expected);
      voidLines += got;
      checked++;
    }
    expect(checked, "sizes checked").toBe(63);
    expect(voidLines, "the sweep reaches void lines").toBeGreaterThan(0);
  });

  it("(ii) a line in round >= 2 is listed only where the line whose winner feeds it is dead:2, game for game", () => {
    // LB round 2 game p is fed by the winner of LB round 1 game p (RB6-X2: it meets "the winner of LB (2r-3).p").
    let checked = 0;
    let handedOn = 0;
    for (const n of SIZES) {
      const all = doubleElimDeadLines(n);
      const voidGames = all.filter((l) => l.round === 1 && l.dead === 2).map((l) => l.game);
      const later = all.filter((l) => l.round >= 2);
      // a drop round's other seat is a WB loser from round 2 or later, which always exists; a survivor round needs two dead
      // winners and a drop line never has two dead seats, so nothing past LB round 2 can be dead.
      expect(Math.max(0, ...later.map((l) => l.round)), `n=${n} deepest listed round`).toBeLessThanOrEqual(2);
      expect(later.map((l) => l.game), `n=${n}`).toEqual(voidGames);
      for (const l of later) expect(l.dead, `n=${n} LB ${l.round}.${l.game}`).toBe(1);
      handedOn += later.length;
      checked++;
    }
    expect(checked, "sizes checked").toBe(63);
    expect(handedOn, "the sweep reaches the winner edge").toBeGreaterThan(0);
  });

  it("the table is ordered by round then game and names each line once", () => {
    let checked = 0;
    for (const n of SIZES) {
      const all = doubleElimDeadLines(n);
      const keys = all.map((l) => l.round * 1000 + l.game);
      expect(keys, `n=${n}`).toEqual([...keys].sort((a, b) => a - b));
      expect(new Set(keys).size, `n=${n}`).toBe(keys.length);
      checked += all.length;
    }
    expect(checked, "lines checked").toBeGreaterThan(0);
  });

  it("every call answers afresh: a second call returns an equal table, and changing the first answer never leaks into it", () => {
    const first = doubleElimDeadLines(5) as DeadLine[];
    expect(first.length, "n=5 lists three lines").toBe(3);
    first.pop(); // a caller that edits its copy ...
    expect(doubleElimDeadLines(5)).toEqual([line(1, 1, 1), line(1, 2, 2), line(2, 2, 1)]); // ... leaves the next call whole
    expect(doubleElimDeadLines(2)).toEqual([]); // and an empty call after a non-empty one is still empty
  });
});

describe("X-DE-7 W6 dead seats: the frame-32 fold", () => {
  // The standard recursive fold, extended from the rulebook's frame 8 and frame 16 chalk draws (section 4 worked tables).
  // Better seed of WB round-1 games 1..16 on a frame of 32: 1,16,9,8,5,12,13,4,3,14,11,6,7,10,15,2
  // (pairs of games = LB round-1 lines 1..8: (1,16) (9,8) (5,12) (13,4) (3,14) (11,6) (7,10) (15,2)).
  // The fold is private, so it is pinned through the table: giving seed s its bye (n = 32 - s) adds one dead seat,
  // and it lands on the LB round-1 line holding the game whose better seed is s.
  const FOLD = [1, 16, 9, 8, 5, 12, 13, 4, 3, 14, 11, 6, 7, 10, 15, 2];
  it("each bye lands on the LB round-1 line the fold gives its seed", () => {
    const deadByLine = (n: number): number[] => {
      const out = Array.from({ length: 8 }, () => 0);
      for (const l of doubleElimDeadLines(n)) if (l.round === 1) out[l.game - 1] = l.dead;
      return out;
    };
    let checked = 0;
    for (let s = 1; s <= 15; s++) {
      const before = deadByLine(32 - (s - 1));
      const after = deadByLine(32 - s);
      const grew = after.flatMap((d, i) => (d - before[i]! === 1 ? [i + 1] : d === before[i] ? [] : [-1]));
      const expectedLine = Math.ceil((FOLD.indexOf(s) + 1) / 2); // game g sits on line ceil(g/2) (LB 1.j = games 2j-1, 2j)
      expect(grew, `seed ${s} gets its bye`).toEqual([expectedLine]);
      checked++;
    }
    expect(checked, "seeds checked").toBe(15);
  });
});

// rulebook row: RB6-B3 ("the same shape appears at n = 9 to 11 and 17 to 23")
describe("X-DE-7 W6 dead seats: the winner edge is reached at n = 9 to 11 and 17 to 23", () => {
  const REACHED = [9, 10, 11, 17, 18, 19, 20, 21, 22, 23];
  it("each of those ten sizes lists at least one line in round >= 2", () => {
    let checked = 0;
    for (const n of REACHED) {
      expect(doubleElimDeadLines(n).some((l) => l.round >= 2), `n=${n}`).toBe(true);
      checked++;
    }
    expect(checked, "sizes checked").toBe(10);
  });

  it("and not elsewhere: n = 12..15 and 24..31 have no void line in round 1, so nothing is handed on (the positive case's pair)", () => {
    // frame 16: void lines = max(0, 16-n-4) = 0 for n >= 12; frame 32: max(0, 32-n-8) = 0 for n >= 24.
    let checked = 0;
    for (const n of [12, 13, 14, 15, 24, 25, 26, 27, 28, 29, 30, 31]) {
      expect(doubleElimDeadLines(n).filter((l) => l.round >= 2), `n=${n}`).toEqual([]);
      checked++;
    }
    expect(checked, "sizes checked").toBe(12);
  });
});
