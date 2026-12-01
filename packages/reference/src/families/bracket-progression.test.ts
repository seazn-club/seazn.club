// The bracket-progression family's tests (W4 app B, Task 14; design §6.4). Every expected value is read from the signed
// rulebook (docs/superpowers/specs/2026-09-27-format-matrix-prompts/rulebook-W4-knockout.md): each `it` names its RB4
// row, and each expected value is hand-derived from that row — never from engine or app code (R8). Every sweep counts
// what it examined and zero is a failure (R25).
import { describe, expect, it } from "vitest";
import {
  ProgressionOutOfScope,
  ProgressionRuledOut,
  bracketProgression,
  doubleElimFeeds,
  dropSeatRB6,
  earliestRematchRound,
  earliestRematchRoundOf,
  favouriteWinsRematches,
  simulateDoubleElim,
  type Feed,
  type FeedLine,
  type LateLine,
  type RankInput,
} from "./bracket-progression.ts";

const ids = (n: number): string[] => Array.from({ length: n }, (_, i) => `e${i + 1}`);
const seedsOf = (n: number, k: number): Map<string, number> => new Map(ids(k).map((e, i) => [e, i + 1]));
const place = (r: readonly { entrant: string; rank: number }[]): Record<string, number> => Object.fromEntries(r.map((p) => [p.entrant, p.rank]));

describe("draw — RB4-D1, D2, D3, D4, D5, E1, E2", () => {
  it("RB4-D1: eight seeds sit on the standard fold — 1 top, 2 bottom, 3 above it, 4 under 1's quarter", () => {
    const d = bracketProgression.draw(ids(8), seedsOf(8, 8), 1);
    expect(d.size).toBe(8);
    expect(d.slots).toEqual(["e1", "e8", "e5", "e4", "e3", "e6", "e7", "e2"]);
  });

  it("RB4-D1: sixteen seeds — the classic sheet, round-1 seeds summing to 17 (counted over every round-1 match)", () => {
    const d = bracketProgression.draw(ids(16), seedsOf(16, 16), 1);
    expect(d.slots).toEqual(["e1", "e16", "e9", "e8", "e5", "e12", "e13", "e4", "e3", "e14", "e11", "e6", "e7", "e10", "e15", "e2"]);
    let checked = 0;
    const n = (e: string | null) => Number(e!.slice(1));
    for (let i = 0; i < 16; i += 2) {
      expect(n(d.slots[i]!) + n(d.slots[i + 1]!), `round-1 match at ${i}`).toBe(17); // round 1 pairs sum to 2^4 + 1
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("RB4-D2: five entrants fill eight positions; the three byes face the TOP three seeds", () => {
    const d = bracketProgression.draw(ids(5), seedsOf(5, 5), 1);
    expect(d.slots).toEqual(["e1", null, "e5", "e4", "e3", null, null, "e2"]);
    expect(d.byeHolders).toEqual(["e1", "e2", "e3"]);
  });

  it("RB4-E3: two entrants are one final with no byes", () => {
    const d = bracketProgression.draw(ids(2), seedsOf(2, 2), 1);
    expect(d.slots).toEqual(["e1", "e2"]);
    expect(d.byeHolders).toEqual([]);
  });

  it("RB4-E1, E2: no entrants and one entrant are refused by name, never an empty bracket", () => {
    for (const n of [0, 1]) expect(() => bracketProgression.draw(ids(n), new Map(), 1), `n=${n}`).toThrow(ProgressionRuledOut);
  });

  it("RB4-D2 sweep: for every n 2..33 every entrant sits once and each bye faces a top seed (counted)", () => {
    let checked = 0;
    for (let n = 2; n <= 33; n++) {
      const d = bracketProgression.draw(ids(n), seedsOf(n, n), 7);
      const size = [2, 4, 8, 16, 32, 64].find((s) => s >= n)!;
      expect(d.size, `n=${n}`).toBe(size);
      expect(d.slots.filter((s) => s !== null).sort(), `n=${n}`).toEqual(ids(n).sort());
      expect(d.slots.filter((s) => s === null).length, `n=${n} byes`).toBe(size - n);
      // a bye's opposite number holds seed 1..(size-n): the top seeds
      for (let i = 0; i < size; i += 2) {
        const [a, b] = [d.slots[i], d.slots[i + 1]];
        if (a === null || b === null) {
          const holder = (a ?? b)!;
          expect(Number(holder.slice(1)), `n=${n} bye holder`).toBeLessThanOrEqual(size - n);
        }
      }
      checked++;
    }
    expect(checked).toBe(32);
  });

  it("RB4-D3: the unseeded are drawn, not left in registration order — across ten seeds the order moves", () => {
    const orders = new Set<string>();
    for (let s = 1; s <= 10; s++) orders.add(bracketProgression.draw(ids(8), new Map(), s).order.join());
    expect(orders.size).toBeGreaterThan(1);
    expect(orders.size).toBeGreaterThanOrEqual(5); // ten seeds, ten different shuffles of eight: far from one answer
  });

  it("RB4-D4, D5: the same seed and the same entrants give the same bracket, every time (counted)", () => {
    let checked = 0;
    for (let s = 1; s <= 20; s++) {
      const a = bracketProgression.draw(ids(11), seedsOf(11, 3), s);
      const b = bracketProgression.draw(ids(11), seedsOf(11, 3), s);
      expect(b, `seed ${s}`).toEqual(a);
      checked++;
    }
    expect(checked).toBe(20);
  });

  it("RB4-D1 + D3: a seeded entrant never moves with the draw seed; only the unseeded do (counted)", () => {
    let checked = 0;
    for (let s = 1; s <= 20; s++) {
      const d = bracketProgression.draw(ids(6), seedsOf(6, 2), s);
      expect(d.order.slice(0, 2), `seed ${s}`).toEqual(["e1", "e2"]);
      expect([...d.order.slice(2)].sort(), `seed ${s}`).toEqual(["e3", "e4", "e5", "e6"]);
      checked++;
    }
    expect(checked).toBe(20);
  });

  it("R6: seeds that are not 1..k (a gap, a repeat) are refused — the rows are silent on them", () => {
    expect(() => bracketProgression.draw(ids(4), new Map([["e1", 1], ["e2", 3]]), 1)).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.draw(ids(4), new Map([["e1", 1], ["e2", 1]]), 1)).toThrow(ProgressionRuledOut);
  });
});

describe("lateEntryCase — RB4-L3 … L8", () => {
  const bye = (position: number, seed: number | null, holderStarted = false): LateLine => ({ kind: "bye", position, seed, holderStarted });
  const withdrawn = (position: number, started = false): LateLine => ({ kind: "withdrawn", position, started });
  const played = (position: number): LateLine => ({ kind: "played", position });

  it("RB4-L3, L4: with several open byes the LOWEST-seeded holder's bye is reversed", () => {
    expect(bracketProgression.lateEntryCase([bye(0, 1), bye(2, 3), bye(4, 2), played(6)], false)).toEqual({ case: "bye", position: 2 });
  });

  it("RB4-L3: a bye whose holder has started round 2 is not open; the next-lowest seed's is", () => {
    expect(bracketProgression.lateEntryCase([bye(0, 1), bye(2, 3, true), bye(4, 2)], true)).toEqual({ case: "bye", position: 4 });
  });

  it("RB4-L4: seeds tie by draw position; an unseeded holder is lowest of all", () => {
    expect(bracketProgression.lateEntryCase([bye(4, null), bye(2, null), bye(0, 1)], false)).toEqual({ case: "bye", position: 2 });
  });

  it("RB4-L5: no open bye, a withdrawn slot before its first match takes the entrant", () => {
    expect(bracketProgression.lateEntryCase([bye(0, 1, true), withdrawn(2, true), withdrawn(4), played(6)], true)).toEqual({ case: "withdrawn_slot", position: 4 });
  });

  it("RB4-L3 before L5: an open bye outranks an open withdrawn slot", () => {
    expect(bracketProgression.lateEntryCase([withdrawn(0), bye(2, 2)], false)).toEqual({ case: "bye", position: 2 });
  });

  it("RB4-L6: nothing open — refused, and Rebuild is offered only while nothing has started", () => {
    const lines = [played(0), played(2), bye(4, 1, true)];
    expect(bracketProgression.lateEntryCase(lines, true)).toEqual({ case: "refused" });
    expect(bracketProgression.lateEntryCase(lines, false)).toEqual({ case: "rebuild_offered" });
  });

  it("RB4-L8: a stepladder or page playoff takes case (2) only — its bye is never reversed", () => {
    expect(bracketProgression.lateEntryCase([bye(0, 1), withdrawn(2)], false, "stepladder")).toEqual({ case: "withdrawn_slot", position: 2 });
    expect(bracketProgression.lateEntryCase([bye(0, 1)], true, "page_playoff")).toEqual({ case: "refused" });
  });

  it("R6: a bracket with no round-1 lines, or two lines at one position, is refused", () => {
    expect(() => bracketProgression.lateEntryCase([], false)).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.lateEntryCase([played(0), played(0)], false)).toThrow(ProgressionRuledOut);
  });
});

describe("plateField — RB4-P1, P2, E6", () => {
  const fm = (entrant: string, round: number, position: number, result: "won" | "lost" | "lost_by_forfeit" | "pending") => ({ entrant, round, position, result });

  it("RB4-P1: every first loss enters — a round-1 loser and a bye holder's round-2 loss — ordered by round then position", () => {
    const f = bracketProgression.plateField([fm("a", 0, 0, "lost"), fm("b", 0, 1, "won"), fm("c", 1, 0, "lost"), fm("d", 0, 2, "lost")]);
    expect(f).toMatchObject({ complete: true, outcome: "field", losers: ["a", "d", "c"], excluded: [], pending: [] });
  });

  it("RB4-P2: a first loss by walkover, withdrawal or retirement is excluded, never entered", () => {
    const f = bracketProgression.plateField([fm("a", 0, 0, "lost"), fm("b", 0, 1, "lost_by_forfeit"), fm("c", 0, 2, "lost"), fm("d", 0, 3, "won")]);
    expect(f.losers).toEqual(["a", "c"]);
    expect(f.excluded).toEqual(["b"]);
  });

  it("RB4-P3: a first match still to play keeps the field open — the plate waits, it is not 'not enough'", () => {
    const f = bracketProgression.plateField([fm("a", 0, 0, "lost"), fm("b", 1, 0, "pending")]);
    expect(f).toMatchObject({ complete: false, outcome: "waiting", pending: ["b"] });
  });

  it("RB4-E6: a complete field under two is a NAMED outcome, never an empty success", () => {
    expect(bracketProgression.plateField([fm("a", 0, 0, "lost"), fm("b", 0, 1, "won")])).toMatchObject({ complete: true, outcome: "not_enough", losers: ["a"] });
    expect(bracketProgression.plateField([fm("a", 0, 0, "lost_by_forfeit"), fm("b", 0, 1, "won")])).toMatchObject({ complete: true, outcome: "not_enough", losers: [] });
  });

  it("empty case: no first matches at all is no main draw yet — never complete", () => {
    expect(bracketProgression.plateField([])).toMatchObject({ complete: false, outcome: "waiting", losers: [], excluded: [], pending: [] });
  });
});

describe("luckyLoser — RB4-V2 … V5, E7", () => {
  const cand = (entrant: string, rank: number, seed: number | null, lostBy: "play" | "walkover" | "withdrawal" | "disqualification" = "play") => ({ entrant, rank, seed, lostBy });

  it("RB4-V2: the highest-ranked qualifying entrant below the cut is the lucky loser (rank q+1 first)", () => {
    expect(bracketProgression.luckyLoser([cand("c", 6, 6), cand("a", 5, 5), cand("b", 7, 7)], 1, false)).toEqual({ kind: "lucky_loser", entrant: "a" });
  });

  it("RB4-V2: a tie on rank goes to the better seed, an unseeded entrant after every seed", () => {
    expect(bracketProgression.luckyLoser([cand("x", 5, null), cand("y", 5, 9), cand("z", 5, 4)], 1, false)).toEqual({ kind: "lucky_loser", entrant: "z" });
    expect(bracketProgression.luckyLoser([cand("x", 5, null), cand("y", 5, 9)], 1, false)).toEqual({ kind: "lucky_loser", entrant: "y" });
  });

  it("RB4-V2, V5: a tie on rank and seed is random — by the destination stage's draw seed, replayable, and both sides occur (counted)", () => {
    const pool = [cand("p", 5, null), cand("q", 5, null)];
    const seen = new Set<string>();
    let checked = 0;
    for (let s = 1; s <= 40; s++) {
      const a = bracketProgression.luckyLoser(pool, s, false);
      expect(bracketProgression.luckyLoser(pool, s, false), `seed ${s} replays`).toEqual(a);
      if (a.kind === "lucky_loser") seen.add(a.entrant);
      checked++;
    }
    expect(checked).toBe(40);
    expect([...seen].sort()).toEqual(["p", "q"]);
  });

  it("RB4-V5: a loser by walkover, withdrawal or disqualification is not eligible", () => {
    expect(bracketProgression.luckyLoser([cand("a", 5, 1, "walkover"), cand("b", 6, 2, "withdrawal"), cand("c", 7, 3, "disqualification"), cand("d", 8, 4)], 1, false)).toEqual({ kind: "lucky_loser", entrant: "d" });
  });

  it("RB4-E7: an empty pool, or one with no eligible entrant, leaves the vacancy to walk over", () => {
    expect(bracketProgression.luckyLoser([], 1, false)).toEqual({ kind: "walkover" });
    expect(bracketProgression.luckyLoser([cand("a", 5, 1, "walkover")], 1, false)).toEqual({ kind: "walkover" });
  });

  it("RB4-V3: once the qualifier's first main-draw match has started the vacancy is a walkover, whoever is in the pool", () => {
    expect(bracketProgression.luckyLoser([cand("a", 5, 1)], 1, true)).toEqual({ kind: "walkover" });
  });
});

describe("ranks — RB4-T2, T3, T4, T6, C1, C3, C4, R1, R2", () => {
  const base = (over: Partial<RankInput>): RankInput => ({ thirdPlace: "shared", title: { kind: "champion", champion: "A", runnerUp: "B" }, semiLosers: [], others: [], ...over });

  it("RB4-C1: n=2 — the final's winner is 1st, its loser 2nd", () => {
    expect(place(bracketProgression.ranks(base({})))).toEqual({ A: 1, B: 2 });
  });

  it("RB4-E5: n=3 — the single semi-final loser ranks 3rd alone", () => {
    expect(place(bracketProgression.ranks(base({ semiLosers: ["C"] })))).toEqual({ A: 1, B: 2, C: 3 });
  });

  it("RB4-T2: shared — both semi-final losers rank 3rd and nobody ranks 4th", () => {
    expect(place(bracketProgression.ranks(base({ semiLosers: ["C", "D"] })))).toEqual({ A: 1, B: 2, C: 3, D: 3 });
  });

  it("RB4-T2, R2: shared 3rd is followed by 5th, and below the semi-finals ranks are strict: round, then seed, then id", () => {
    const r = place(
      bracketProgression.ranks(
        base({
          semiLosers: ["C", "D"],
          others: [
            { entrant: "q8", eliminatedRound: 0, seed: 8 },
            { entrant: "q5", eliminatedRound: 0, seed: 5 },
            { entrant: "q7", eliminatedRound: 0, seed: 7 },
            { entrant: "q6", eliminatedRound: 0, seed: 6 },
          ],
        }),
      ),
    );
    expect(r).toEqual({ A: 1, B: 2, C: 3, D: 3, q5: 5, q6: 6, q7: 7, q8: 8 });
  });

  it("RB4-R2: a later elimination round beats a better seed; an unseeded entrant ranks after the seeded; the id is the last key", () => {
    const r = place(
      bracketProgression.ranks(
        base({
          semiLosers: ["C", "D"],
          others: [
            { entrant: "early-seed1", eliminatedRound: 0, seed: 1 },
            { entrant: "late-seed9", eliminatedRound: 1, seed: 9 },
            { entrant: "late-none-b", eliminatedRound: 1, seed: null },
            { entrant: "late-none-a", eliminatedRound: 1, seed: null },
          ],
        }),
      ),
    );
    expect(r).toEqual({ A: 1, B: 2, C: 3, D: 3, "late-seed9": 5, "late-none-a": 6, "late-none-b": 7, "early-seed1": 8 });
  });

  it("RB4-T3: a play-off decides 3rd and 4th", () => {
    const r = bracketProgression.ranks(base({ thirdPlace: "playoff", semiLosers: ["C", "D"], playoff: { kind: "decided", winner: "D", loser: "C" } }));
    expect(place(r)).toEqual({ A: 1, B: 2, D: 3, C: 4 });
  });

  it("RB4-T6: a play-off walked over (one side out) is 3rd and 4th as played", () => {
    const r = bracketProgression.ranks(base({ thirdPlace: "playoff", semiLosers: ["C", "D"], playoff: { kind: "walkover", winner: "C", loser: "D" } }));
    expect(place(r)).toEqual({ A: 1, B: 2, C: 3, D: 4 });
  });

  it("RB4-T6: a play-off with both sides out leaves 3rd VACANT and both rank 4th; the entrants below still start at 5th (the four semi-finalists hold places 1 to 4)", () => {
    const r = place(bracketProgression.ranks(base({ thirdPlace: "playoff", semiLosers: ["C", "D"], playoff: { kind: "both_out" }, others: [{ entrant: "x", eliminatedRound: 0, seed: 5 }] })));
    expect(r).toEqual({ A: 1, B: 2, C: 4, D: 4, x: 5 });
  });

  it("RB4-C3: both finalists out — nobody ranks 1st, both rank 2nd, the semi-final losers still 3rd", () => {
    const r = place(bracketProgression.ranks(base({ title: { kind: "vacant", finalists: ["A", "B"] }, semiLosers: ["C", "D"] })));
    expect(r).toEqual({ A: 2, B: 2, C: 3, D: 3 });
  });

  it("RB4-C4: joint winners both rank 1st; the next place is 3rd", () => {
    const r = place(bracketProgression.ranks(base({ title: { kind: "joint", winners: ["A", "B"] }, semiLosers: ["C", "D"] })));
    expect(r).toEqual({ A: 1, B: 1, C: 3, D: 3 });
  });

  it("RB4-C3 / C4 with a play-off, and on a two-entrant bracket", () => {
    const po = { thirdPlace: "playoff" as const, semiLosers: ["C", "D"], playoff: { kind: "decided" as const, winner: "C", loser: "D" } };
    expect(place(bracketProgression.ranks(base({ ...po, title: { kind: "joint", winners: ["A", "B"] } })))).toEqual({ A: 1, B: 1, C: 3, D: 4 });
    expect(place(bracketProgression.ranks(base({ ...po, title: { kind: "vacant", finalists: ["A", "B"] } })))).toEqual({ A: 2, B: 2, C: 3, D: 4 });
    expect(place(bracketProgression.ranks(base({ title: { kind: "vacant", finalists: ["A", "B"] } })))).toEqual({ A: 2, B: 2 });
    expect(place(bracketProgression.ranks(base({ title: { kind: "joint", winners: ["A", "B"] } })))).toEqual({ A: 1, B: 1 });
  });

  it("RB4-R1: every entrant appears exactly once, over a counted grid of title × third-place × field size", () => {
    let checked = 0;
    const titles: RankInput["title"][] = [
      { kind: "champion", champion: "A", runnerUp: "B" },
      { kind: "joint", winners: ["A", "B"] },
      { kind: "vacant", finalists: ["A", "B"] },
    ];
    for (const title of titles) {
      for (const thirdPlace of ["shared", "playoff"] as const) {
        for (let n = 2; n <= 20; n++) {
          if (thirdPlace === "playoff" && n < 4) continue;
          const semi = n === 2 ? [] : n === 3 ? ["s1"] : ["s1", "s2"];
          const others = ids(Math.max(0, n - 2 - semi.length)).map((e, i) => ({ entrant: `o${e}`, eliminatedRound: i % 3, seed: i % 2 === 0 ? i + 3 : null }));
          const r = bracketProgression.ranks({ title, thirdPlace, semiLosers: semi, others, ...(thirdPlace === "playoff" ? { playoff: { kind: "decided" as const, winner: "s1", loser: "s2" } } : {}) });
          expect(r.map((p) => p.entrant).sort(), `${title.kind}/${thirdPlace}/n=${n}`).toEqual(["A", "B", ...semi, ...others.map((o) => o.entrant)].sort());
          checked++;
        }
      }
    }
    expect(checked).toBe(3 * (19 + 17));
  });

  it("RB4-T4, E5, T3: a play-off below four entrants, a play-off result under Shared, and a missing play-off result are refused", () => {
    expect(() => bracketProgression.ranks(base({ thirdPlace: "playoff", semiLosers: ["C"] }))).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.ranks(base({ thirdPlace: "shared", semiLosers: ["C", "D"], playoff: { kind: "both_out" } }))).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.ranks(base({ thirdPlace: "playoff", semiLosers: ["C", "D"] }))).toThrow(ProgressionRuledOut);
  });

  it("R6: an entrant named twice, or three semi-final losers, is refused", () => {
    expect(() => bracketProgression.ranks(base({ semiLosers: ["A"] }))).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.ranks(base({ semiLosers: ["C", "D", "E"] }))).toThrow(ProgressionRuledOut);
  });
});

describe("ladderSeats — RB4-S1 … S5", () => {
  const seeds = (k: number) => ids(k);

  it("RB4-S1: a stepladder of four — the lowest two play first, each winner meets the next seed up, the last rung is against seed 1", () => {
    const r = bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(4), withdrawn: [], decide: { 1: "home", 2: "home", 3: "home" } });
    expect(r.matches.map((m) => [m.home, m.away])).toEqual([["e3", "e4"], ["e2", "e3"], ["e1", "e2"]]);
    expect(place(r.ranks)).toEqual({ e1: 1, e2: 2, e3: 3, e4: 4 });
  });

  it("RB4-S1: a climber who wins every rung is champion", () => {
    const r = bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(4), withdrawn: [], decide: { 1: "away", 2: "away", 3: "away" } });
    expect(r.matches.map((m) => [m.home, m.away])).toEqual([["e3", "e4"], ["e2", "e4"], ["e1", "e4"]]);
    expect(place(r.ranks)).toEqual({ e4: 1, e1: 2, e2: 3, e3: 4 });
  });

  it("RB4-S3, S4: a withdrawn stepladder seed walks the rung over and ranks as the loser of the rung it was due to enter", () => {
    const r = bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(4), withdrawn: ["e2"], decide: { 1: "home", 3: "home" } });
    expect(r.matches.map((m) => m.walkover)).toEqual([null, "away", null]);
    expect(r.matches[1]).toMatchObject({ home: "e2", away: "e3" });
    expect(r.matches[2]).toMatchObject({ home: "e1", away: "e3" });
    expect(place(r.ranks)).toEqual({ e1: 1, e3: 2, e2: 3, e4: 4 });
  });

  it("RB4-S4: a withdrawn bottom seed loses the first rung by walkover and ranks last", () => {
    const r = bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(3), withdrawn: ["e3"], decide: { 2: "home" } });
    expect(r.matches[0]).toMatchObject({ home: "e2", away: "e3", walkover: "home" });
    expect(place(r.ranks)).toEqual({ e1: 1, e2: 2, e3: 3 });
  });

  it("RB4-S4: every seed appears once in the ranks, over a counted grid of ladder size × one withdrawn seed", () => {
    let checked = 0;
    for (let k = 3; k <= 8; k++) {
      for (const w of [...seeds(k), null]) {
        const decide: Record<number, "home"> = {};
        for (let j = 1; j < k; j++) decide[j] = "home"; // a walked-over rung ignores its entry: the withdrawn side loses it
        const r = bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(k), withdrawn: w === null ? [] : [w], decide });
        expect(r.ranks.map((p) => p.entrant).sort(), `k=${k} w=${w}`).toEqual(seeds(k).sort());
        expect(new Set(r.ranks.map((p) => p.rank)).size, `k=${k} w=${w} distinct`).toBe(k);
        checked++;
      }
    }
    expect(checked).toBe(4 + 5 + 6 + 7 + 8 + 9); // k seeds withdrawn one at a time, plus the unwithdrawn run, for each size
  });

  it("RB4-S2: a page playoff — Q1 1v2, E 3v4, Q2 loser(Q1) v winner(E), Final winner(Q1) v winner(Q2)", () => {
    const r = bracketProgression.ladderSeats({ kind: "page_playoff", seeds: seeds(4), withdrawn: [], decide: { Q1: "home", E: "home", Q2: "home", F: "home" } });
    expect(r.matches.map((m) => [m.label, m.home, m.away])).toEqual([["Q1", "e1", "e2"], ["E", "e3", "e4"], ["Q2", "e2", "e3"], ["F", "e1", "e2"]]);
    expect(place(r.ranks)).toEqual({ e1: 1, e2: 2, e3: 3, e4: 4 });
  });

  it("RB4-S5: a Q1 withdrawal walks Q1 over, then Q2 over to E's winner; the withdrawn ranks below everyone still in the stage", () => {
    const r = bracketProgression.ladderSeats({ kind: "page_playoff", seeds: seeds(4), withdrawn: ["e1"], decide: { E: "home", F: "home" } });
    const byLabel = Object.fromEntries(r.matches.map((m) => [m.label, m]));
    expect(byLabel.Q1).toMatchObject({ home: "e1", away: "e2", walkover: "away" });
    expect(byLabel.Q2).toMatchObject({ home: "e1", away: "e3", walkover: "away" });
    expect(byLabel.F).toMatchObject({ home: "e2", away: "e3", walkover: null });
    expect(place(r.ranks)).toEqual({ e2: 1, e3: 2, e4: 3, e1: 4 });
  });

  it("RB4-S5: Q1's other side withdrawing is the same shape — the withdrawn is last, E's loser 3rd", () => {
    const r = bracketProgression.ladderSeats({ kind: "page_playoff", seeds: seeds(4), withdrawn: ["e2"], decide: { E: "home", F: "away" } });
    expect(r.matches.find((m) => m.label === "Q1")).toMatchObject({ walkover: "home" });
    expect(r.matches.find((m) => m.label === "Q2")).toMatchObject({ home: "e2", away: "e3", walkover: "away" });
    expect(place(r.ranks)).toEqual({ e3: 1, e1: 2, e4: 3, e2: 4 });
  });

  it("RB4-S3: an E withdrawal walks E over and the withdrawn ranks 4th as E's loser", () => {
    const r = bracketProgression.ladderSeats({ kind: "page_playoff", seeds: seeds(4), withdrawn: ["e3"], decide: { Q1: "home", Q2: "home", F: "home" } });
    expect(r.matches.find((m) => m.label === "E")).toMatchObject({ walkover: "away" });
    expect(place(r.ranks)).toEqual({ e1: 1, e2: 2, e4: 3, e3: 4 });
  });

  it("R6: a played match nobody decided, a one-seed ladder, a page playoff of three, two withdrawals in a page playoff and a double walkover on rung one are refused by name", () => {
    expect(() => bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(3), withdrawn: [], decide: { 1: "home" } })).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(1), withdrawn: [], decide: {} })).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.ladderSeats({ kind: "page_playoff", seeds: seeds(3), withdrawn: [], decide: {} })).toThrow(ProgressionRuledOut);
    expect(() => bracketProgression.ladderSeats({ kind: "page_playoff", seeds: seeds(4), withdrawn: ["e1", "e3"], decide: {} })).toThrow(ProgressionOutOfScope);
    expect(() => bracketProgression.ladderSeats({ kind: "stepladder", seeds: seeds(4), withdrawn: ["e3", "e4"], decide: { 2: "home", 3: "home" } })).toThrow(ProgressionOutOfScope);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
// W6 app PR B, Task 1 — the double elimination's losers' bracket (rulebook-W6-double-elim.md §3, §4: RB6-D1..D3, X1..X8;
// engine rows X-DE-2..X-DE-6 as installed in engine 11.2.0). Every expected value below is typed from the rulebook's tables
// and sentences — the worked tables (§4), the order table, E(n) (RB6-X6), the chalk draws — never read off the code under
// test and never from the engine or the app (R8). Seat order inside a match is not ruled (RB6-D6), so a line's two seats are
// compared as a pair, never as home and away.
// ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════════

/** "L WB 2.2" / "W LB 1.1": the rulebook's seat notation (§4 worked tables) — the loser of a WB line, the winner of an LB line. */
function seat(s: string): Feed {
  const m = /^([WL]) ([WL]B \d+\.\d+)$/.exec(s);
  if (m?.[1] === undefined || m[2] === undefined) throw new Error(`test: bad seat ${s}`);
  return { line: m[2], side: m[1] === "W" ? "winner" : "loser" };
}
const seatText = (f: Feed): string => `${f.side === "winner" ? "W" : "L"} ${f.line}`;
const seatsOf = (l: Pick<FeedLine, "home" | "away">): string[] => [seatText(l.home), seatText(l.away)].sort();
const log2 = (n: number): number => {
  let k = 0;
  while (2 ** k < n) k++;
  return k;
};

type Row = readonly [line: string, a: string, b: string];

/** §4 "Worked table, n=4" (rulebook lines 127-134). */
const WORKED_4: readonly Row[] = [
  ["LB 1.1", "L WB 1.1", "L WB 1.2"],
  ["LB 2.1", "W LB 1.1", "L WB 2.1"],
];
/** §4 "Worked table, n=8" (lines 136-145). */
const WORKED_8: readonly Row[] = [
  ["LB 1.1", "L WB 1.1", "L WB 1.2"],
  ["LB 1.2", "L WB 1.3", "L WB 1.4"],
  ["LB 2.1", "W LB 1.1", "L WB 2.2"],
  ["LB 2.2", "W LB 1.2", "L WB 2.1"],
  ["LB 3.1", "W LB 2.1", "W LB 2.2"],
  ["LB 4.1", "W LB 3.1", "L WB 3.1"],
];
/** §4 "Worked table, n=16" (lines 151-164). */
const WORKED_16: readonly Row[] = [
  ["LB 1.1", "L WB 1.1", "L WB 1.2"],
  ["LB 1.2", "L WB 1.3", "L WB 1.4"],
  ["LB 1.3", "L WB 1.5", "L WB 1.6"],
  ["LB 1.4", "L WB 1.7", "L WB 1.8"],
  ["LB 2.1", "W LB 1.1", "L WB 2.4"],
  ["LB 2.2", "W LB 1.2", "L WB 2.3"],
  ["LB 2.3", "W LB 1.3", "L WB 2.2"],
  ["LB 2.4", "W LB 1.4", "L WB 2.1"],
  ["LB 3.1", "W LB 2.1", "W LB 2.2"],
  ["LB 3.2", "W LB 2.3", "W LB 2.4"],
  ["LB 4.1", "W LB 3.1", "L WB 3.1"],
  ["LB 4.2", "W LB 3.2", "L WB 3.2"],
  ["LB 5.1", "W LB 4.1", "W LB 4.2"],
  ["LB 6.1", "W LB 5.1", "L WB 4.1"],
];
/**
 * n=32. The rulebook gives no cell table for 32, only the order table (§4 "Which order each size uses", line 124): WB round 2
 * reversed, round 3 reversed then switched, round 4 switched (two games: a swap), round 5 one game. Each word is A1's
 * (Smoothcomp, RB6-X2's source): regular = top to bottom, reversed = bottom to top, switched = the two halves of the column
 * change places. Expanded here by hand: round 2 (8 games) reversed = 8..1; round 3 (4 games) reversed = 4,3,2,1 then the halves
 * switch = 2,1,4,3; round 4 (2 games) switched = 2,1; round 5 one game.
 */
const WORKED_32: readonly Row[] = [
  ["LB 1.1", "L WB 1.1", "L WB 1.2"], ["LB 1.2", "L WB 1.3", "L WB 1.4"], ["LB 1.3", "L WB 1.5", "L WB 1.6"], ["LB 1.4", "L WB 1.7", "L WB 1.8"],
  ["LB 1.5", "L WB 1.9", "L WB 1.10"], ["LB 1.6", "L WB 1.11", "L WB 1.12"], ["LB 1.7", "L WB 1.13", "L WB 1.14"], ["LB 1.8", "L WB 1.15", "L WB 1.16"],
  ["LB 2.1", "W LB 1.1", "L WB 2.8"], ["LB 2.2", "W LB 1.2", "L WB 2.7"], ["LB 2.3", "W LB 1.3", "L WB 2.6"], ["LB 2.4", "W LB 1.4", "L WB 2.5"],
  ["LB 2.5", "W LB 1.5", "L WB 2.4"], ["LB 2.6", "W LB 1.6", "L WB 2.3"], ["LB 2.7", "W LB 1.7", "L WB 2.2"], ["LB 2.8", "W LB 1.8", "L WB 2.1"],
  ["LB 3.1", "W LB 2.1", "W LB 2.2"], ["LB 3.2", "W LB 2.3", "W LB 2.4"], ["LB 3.3", "W LB 2.5", "W LB 2.6"], ["LB 3.4", "W LB 2.7", "W LB 2.8"],
  ["LB 4.1", "W LB 3.1", "L WB 3.2"], ["LB 4.2", "W LB 3.2", "L WB 3.1"], ["LB 4.3", "W LB 3.3", "L WB 3.4"], ["LB 4.4", "W LB 3.4", "L WB 3.3"],
  ["LB 5.1", "W LB 4.1", "W LB 4.2"], ["LB 5.2", "W LB 4.3", "W LB 4.4"],
  ["LB 6.1", "W LB 5.1", "L WB 4.2"], ["LB 6.2", "W LB 5.2", "L WB 4.1"],
  ["LB 7.1", "W LB 6.1", "W LB 6.2"],
  ["LB 8.1", "W LB 7.1", "L WB 5.1"],
];
/** The cells of each table (two seats per line), counted from the typed tables themselves: 6 + 14 + 30 lines. */
const TABLE_CELLS = (WORKED_8.length + WORKED_16.length + WORKED_32.length) * 2;

const PARSE = /^(WB|LB) (\d+)\.(\d+)$/;
const lineRound = (label: string): number => Number(PARSE.exec(label)?.[2]);
const lineGame = (label: string): number => Number(PARSE.exec(label)?.[3]);
/** The `.reason` a call is refused with (M3): pins WHICH rulebook row refuses, not just that the class threw. */
function reasonOf(call: () => unknown): string {
  try {
    call();
  } catch (e) {
    if (e instanceof ProgressionRuledOut) return e.reason;
    throw e;
  }
  return "(did not throw)";
}
/** The detail a refusal names (its message), for guards that share a `.reason`: the second guard of a pair (a loser that lands nowhere / two routes that never
 *  meet, both `de-feeds`) can only be told from its twin by what it says, so a test that pins the reason alone leaves each guard covering for the other. */
function messageOf(call: () => unknown): string {
  try {
    call();
  } catch (e) {
    if (e instanceof ProgressionRuledOut) return e.message;
    throw e;
  }
  return "(did not throw)";
}

describe("W6 double elimination — the losers' bracket's drop table (RB6-D1..D3, X1..X5; X-DE-2, X-DE-3, X-DE-4, X-DE-5)", () => {
  it("empty case first: a frame of 2 (n=2) has no losers' bracket — no line, no drop (RB6-E3); a frame that is not a power of two is refused by name", () => {
    expect(doubleElimFeeds(2)).toEqual([]);
    expect(reasonOf(() => dropSeatRB6(2, 2, 0))).toBe("de-no-lb"); // RB6-E3: there is no losers' bracket to drop to (differential: today "de-drop-round")
    for (const bad of [0, 1, 3, 6, 12, -4, 4.5]) expect(reasonOf(() => doubleElimFeeds(bad)), `frame ${bad}`).toBe("de-frame");
  });

  it("X-DE-4 the drop table reproduces the rulebook's three worked tables — frames 8, 16, 32, cell by cell", () => {
    // differential: straight drops (every drop round regular) put the loser of WB 2.1 on LB 2.1 at n=16; the worked table has LB 2.4
    expect(TABLE_CELLS).toBe(100); // 12 + 28 + 60: the rulebook's n=8 has 6 lines, n=16 has 14 (4+4+2+2+1+1), n=32 has 30 (8+8+4+4+2+2+1+1)
    let cells = 0;
    for (const [frame, table] of [[8, WORKED_8], [16, WORKED_16], [32, WORKED_32]] as const) {
      const feeds = doubleElimFeeds(frame);
      expect(feeds.map((l) => l.line), `frame ${frame}: the lines, in round then game order`).toEqual(table.map((r) => r[0]));
      table.forEach(([line, a, b], i) => {
        const got = feeds[i];
        expect(got?.line).toBe(line);
        expect(seatsOf(got!), `frame ${frame} ${line}`).toEqual([a, b].sort());
        cells += 2;
        // the drop seat of the same line, asked the other way round: the loser of WB r.i (r >= 2) lands on exactly this line
        for (const s of [a, b]) {
          const f = seat(s);
          if (f.side !== "loser" || lineRound(f.line) < 2) continue;
          const d = dropSeatRB6(frame, lineRound(f.line), lineGame(f.line) - 1);
          expect(`LB ${d.lbRound}.${d.lbGame + 1}`, `frame ${frame} ${s}`).toBe(line);
        }
      });
    }
    expect(cells).toBeGreaterThan(0);
    expect(cells).toBe(TABLE_CELLS);
  });

  it("X-DE-4 the n=4 worked table: LB round 1 pairs the two WB round-1 losers, the LB final takes the WB final's loser", () => {
    const feeds = doubleElimFeeds(4);
    expect(feeds.map((l) => l.line)).toEqual(WORKED_4.map((r) => r[0]));
    WORKED_4.forEach(([, a, b], i) => expect(seatsOf(feeds[i]!)).toEqual([a, b].sort()));
    expect(dropSeatRB6(4, 2, 0)).toMatchObject({ lbRound: 2, lbGame: 0 });
  });

  it("X-DE-4 dropSeatRB6 returns the LB round (rulebook, 1-based) and the 0-based LB game — and no seat side, which RB6-D6 leaves unruled", () => {
    // RB6-X2 at n=16, WB round 2 reversed: the loser of WB 2.1 (0-based game 0) is LB 2.4 (0-based game 3)
    expect(dropSeatRB6(16, 2, 0)).toEqual({ lbRound: 2, lbGame: 3 });
    expect(dropSeatRB6(16, 4, 0)).toEqual({ lbRound: 6, lbGame: 0 });
    expect(Object.keys(dropSeatRB6(8, 2, 1)).sort()).toEqual(["lbGame", "lbRound"]); // M2: the field the rulebook does not rule is not returned; compare the pair of entrants
    // the loser of WB r.i is one of the two seats of the line it lands on, whichever of home/away that is (D6)
    let drops = 0;
    for (const frame of [4, 8, 16, 32, 64]) {
      const feeds = doubleElimFeeds(frame);
      for (let r = 2; r <= log2(frame); r++) {
        for (let i = 0; i < frame / 2 ** r; i++) {
          const d = dropSeatRB6(frame, r, i);
          const line = feeds.find((l) => l.line === `LB ${d.lbRound}.${d.lbGame + 1}`);
          expect(line, `frame ${frame} WB ${r}.${i + 1}`).toBeDefined();
          expect([line!.home, line!.away], `frame ${frame} WB ${r}.${i + 1}`).toContainEqual({ line: `WB ${r}.${i + 1}`, side: "loser" });
          drops++;
        }
      }
    }
    expect(drops).toBe(1 + 3 + 7 + 15 + 31); // WB games of rounds >= 2: a frame has frame - 1 WB games and frame/2 of them are round 1, so frame/2 - 1, over frames 4..64
  });

  it("X-DE-4 every LB seat is fed exactly once — frames 4..256: a bijection per drop round, every WB loser lands once, every LB winner moves on once", () => {
    const frames = [4, 8, 16, 32, 64, 128, 256];
    let framesChecked = 0;
    let seatsChecked = 0;
    for (const frame of frames) {
      const k = log2(frame);
      const feeds = doubleElimFeeds(frame);
      const seatTexts = feeds.flatMap((l) => [seatText(l.home), seatText(l.away)]);
      expect(new Set(seatTexts).size, `frame ${frame}: a seat is fed twice`).toBe(seatTexts.length);
      seatsChecked += seatTexts.length;
      // every WB game has a loser and every loser lands once: frame - 1 WB games (RB6-D1), so frame - 1 loser seats
      const losers = seatTexts.filter((t) => t.startsWith("L "));
      expect(losers.length, `frame ${frame} loser seats`).toBe(frame - 1);
      const expectedLosers = new Set<string>();
      for (let r = 1; r <= k; r++) for (let i = 1; i <= frame / 2 ** r; i++) expectedLosers.add(`L WB ${r}.${i}`);
      expect(new Set(losers), `frame ${frame}`).toEqual(expectedLosers);
      // per drop round r (>= 2) the LB games hit are exactly 1..G, once each
      for (let r = 2; r <= k; r++) {
        const g = frame / 2 ** r;
        const hit = Array.from({ length: g }, (_, i) => dropSeatRB6(frame, r, i)).map((d) => d.lbGame).sort((a, b) => a - b);
        expect(hit, `frame ${frame} WB round ${r}`).toEqual(Array.from({ length: g }, (_, i) => i));
        for (let i = 0; i < g; i++) expect(dropSeatRB6(frame, r, i).lbRound).toBe(2 * (r - 1));
      }
      // every LB winner feeds exactly one later line, except the LB final's (it goes to GF1, RB6-X4)
      const winners = seatTexts.filter((t) => t.startsWith("W "));
      expect(new Set(winners).size).toBe(winners.length);
      expect(winners.length, `frame ${frame} winner seats`).toBe(feeds.length - 1);
      const finalLine = `LB ${2 * k - 2}.1`;
      expect(feeds.at(-1)?.line).toBe(finalLine);
      expect(winners, `frame ${frame}: the LB final's winner feeds no LB line`).not.toContain(`W ${finalLine}`);
      for (const l of feeds) if (l.line !== finalLine) expect(winners, `frame ${frame} ${l.line}`).toContain(`W ${l.line}`);
      framesChecked++;
    }
    expect(framesChecked).toBe(7);
    expect(seatsChecked).toBeGreaterThan(0);
  });

  it("X-DE-4 the four maps of RB6-X2 agree with A1's column words (regular, reversed, switched), frames 4..256 — the order table of §4 for 8..64, the four-step cycle past it", () => {
    // differential: a cycle of three maps (instead of four) disagrees with A1's column words from WB round 5, i.e. frame 32 up
    type Word = "regular" | "reversed" | "switched" | "reversed_switched";
    // RB6-X2: c = (r - 2) mod 4 = 0, 1, 2, 3
    const CYCLE: readonly Word[] = ["reversed", "reversed_switched", "switched", "regular"];
    // §4 "Which order each size uses", lines 119-125, WB round 2 first (a one-game round has nothing to order)
    const ROWS: Readonly<Record<number, readonly Word[]>> = {
      8: ["reversed"],
      16: ["reversed", "regular"],
      32: ["reversed", "reversed_switched", "switched"],
      64: ["reversed", "reversed_switched", "switched", "regular"],
    };
    // The LB game (1-based) taking WB game i (i = 1..g): the column the word describes, listed top to bottom.
    const column = (word: Word, g: number): number[] => {
      const up = Array.from({ length: g }, (_, i) => i + 1);
      if (g === 1) return up;
      const swap = (xs: number[]): number[] => [...xs.slice(g / 2), ...xs.slice(0, g / 2)];
      return word === "regular" ? up : word === "reversed" ? [...up].reverse() : word === "switched" ? swap(up) : swap([...up].reverse());
    };
    let compared = 0;
    for (const frame of [4, 8, 16, 32, 64, 128, 256]) {
      const k = log2(frame);
      for (let r = 2; r <= k; r++) {
        const g = frame / 2 ** r;
        const word = ROWS[frame]?.[r - 2] ?? CYCLE[(r - 2) % 4]!;
        const col = column(word, g);
        for (let i = 1; i <= g; i++) {
          expect(dropSeatRB6(frame, r, i - 1).lbGame + 1, `frame ${frame} WB ${r}.${i} (${word})`).toBe(col[i - 1]);
          compared++;
        }
      }
    }
    // WB games of round >= 2: frame/2 - 1 per frame, over 4..256
    expect(compared).toBe([4, 8, 16, 32, 64, 128, 256].reduce((a, f) => a + f / 2 - 1, 0));
    // the words differ where the rulebook says they do: at 32 WB round 3 reversed-then-switched is not reversed and not regular
    expect(column("reversed_switched", 4)).toEqual([2, 1, 4, 3]);
    expect(column("reversed", 4)).not.toEqual(column("reversed_switched", 4));
    expect(column("regular", 4)).not.toEqual(column("reversed_switched", 4));
  });

  it("X-DE-2 / X-DE-3 / X-DE-5 structure — the LB has 2(k-1) rounds, LB rounds 2r-3 and 2r-2 have 2^(k-r) games, round 1 pairs adjacent WB losers, survivor rounds pair neighbours (frames 4..256)", () => {
    let checked = 0;
    for (const frame of [4, 8, 16, 32, 64, 128, 256]) {
      const k = log2(frame);
      const feeds = doubleElimFeeds(frame);
      const rounds = feeds.map((l) => lineRound(l.line));
      expect(Math.max(...rounds), `frame ${frame} LB rounds`).toBe(2 * (k - 1));
      expect(feeds.length, `frame ${frame} LB lines`).toBe(frame - 2);
      for (let r = 2; r <= k; r++) {
        for (const round of [2 * r - 3, 2 * r - 2]) expect(feeds.filter((l) => lineRound(l.line) === round).length, `frame ${frame} LB round ${round}`).toBe(frame / 2 ** r);
      }
      // X-DE-3: LB 1.j = L WB 1.(2j-1) v L WB 1.(2j)
      for (let j = 1; j <= frame / 4; j++) {
        expect(seatsOf(feeds.find((l) => l.line === `LB 1.${j}`)!), `frame ${frame} LB 1.${j}`).toEqual([`L WB 1.${2 * j - 1}`, `L WB 1.${2 * j}`].sort());
        checked++;
      }
      // X-DE-5: LB (2r-1).j = W LB (2r-2).(2j-1) v W LB (2r-2).(2j), r = 2..k-1
      for (let r = 2; r <= k - 1; r++) {
        for (let j = 1; j <= frame / 2 ** (r + 1); j++) {
          expect(seatsOf(feeds.find((l) => l.line === `LB ${2 * r - 1}.${j}`)!), `frame ${frame} LB ${2 * r - 1}.${j}`).toEqual([`W LB ${2 * r - 2}.${2 * j - 1}`, `W LB ${2 * r - 2}.${2 * j}`].sort());
          checked++;
        }
      }
      // X-DE-2 / X-DE-5: a drop round's other seat is the winner of the same game number one round earlier
      for (let r = 2; r <= k; r++) {
        for (let p = 1; p <= frame / 2 ** r; p++) {
          const line = feeds.find((l) => l.line === `LB ${2 * r - 2}.${p}`)!;
          expect(seatsOf(line).filter((s) => s.startsWith("W ")), `frame ${frame} ${line.line}`).toEqual([`W LB ${2 * r - 3}.${p}`]);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("refusals are named: a WB round that is not a drop round, a round past the final, a game that does not exist", () => {
    expect(reasonOf(() => dropSeatRB6(8, 1, 0))).toBe("de-drop-round"); // WB round 1's losers pair up in LB round 1 (RB6-X1), they do not drop
    expect(reasonOf(() => dropSeatRB6(8, 4, 0))).toBe("de-drop-round"); // k = 3
    expect(reasonOf(() => dropSeatRB6(8, 2, 2))).toBe("de-wb-game"); // WB round 2 has 2 games
    expect(reasonOf(() => dropSeatRB6(8, 2, -1))).toBe("de-wb-game");
    expect(reasonOf(() => dropSeatRB6(6, 2, 0))).toBe("de-frame");
    expect(reasonOf(() => dropSeatRB6(8, 2.5, 0))).toBe("de-drop-round");
  });
});

describe("W6 double elimination — who can meet whom, and the favourite-wins rematch (RB6-X6, X7, X8; X-DE-6)", () => {
  /** A second table to test the enumerator against: the straight or alternating drops of §4's comparison table. `word(r)` gives
   *  the order of WB round r's drops (r >= 2): regular = game i to LB game i, reversed = bottom to top. */
  function feedsWith(frame: number, word: (r: number) => "regular" | "reversed"): FeedLine[] {
    const k = log2(frame);
    const out: FeedLine[] = [];
    const f = (s: string): Feed => seat(s);
    for (let j = 1; j <= frame / 4; j++) out.push({ line: `LB 1.${j}`, home: f(`L WB 1.${2 * j - 1}`), away: f(`L WB 1.${2 * j}`) });
    for (let r = 2; r <= k; r++) {
      const g = frame / 2 ** r;
      for (let p = 1; p <= g; p++) {
        const i = word(r) === "regular" ? p : g + 1 - p;
        out.push({ line: `LB ${2 * r - 2}.${p}`, home: f(`W LB ${2 * r - 3}.${p}`), away: f(`L WB ${r}.${i}`) });
      }
      if (r <= k - 1) for (let j = 1; j <= g / 2; j++) out.push({ line: `LB ${2 * r - 1}.${j}`, home: f(`W LB ${2 * r - 2}.${2 * j - 1}`), away: f(`W LB ${2 * r - 2}.${2 * j}`) });
    }
    return out.sort((a, b) => lineRound(a.line) - lineRound(b.line) || lineGame(a.line) - lineGame(b.line));
  }

  it("X-DE-6 E(frame) by enumeration equals the rulebook — E(4)=2, E(8)=3, E(16)=4, E(32)=5, E(64)=7, E(128)=8 (RB6-X6)", () => {
    const RULEBOOK_E: readonly (readonly [frame: number, e: number])[] = [[4, 2], [8, 3], [16, 4], [32, 5], [64, 7], [128, 8]];
    let checked = 0;
    for (const [frame, e] of RULEBOOK_E) {
      expect(earliestRematchRound(frame), `E(${frame})`).toBe(e);
      checked++;
    }
    expect(checked).toBe(6);
    // n=2 has no LB match, so the property does not apply and is refused by name (RB6-E3), never answered as an empty pass
    expect(reasonOf(() => earliestRematchRound(2))).toBe("de-no-lb");
  });

  it("X-DE-6 the enumerator reads the rulebook's comparison rows too — straight drops 2 at every frame, A1's alternating 3, 4, 4, 4, 4 — so a wrong table is told from the right one", () => {
    // differential: straight drops give E = 2 at every frame (a rematch in LB round 2 at n=128); the rulebook's table gives 8
    // §4 "How the sources compare" (lines 170-177): earliest LB round in which any rematch is possible, at 8, 16, 32, 64, 128
    const STRAIGHT = [2, 2, 2, 2, 2];
    const ALTERNATING = [3, 4, 4, 4, 4];
    const frames = [8, 16, 32, 64, 128];
    let checked = 0;
    frames.forEach((frame, i) => {
      expect(earliestRematchRoundOf(frame, feedsWith(frame, () => "regular")), `straight ${frame}`).toBe(STRAIGHT[i]);
      expect(earliestRematchRoundOf(frame, feedsWith(frame, (r) => (r % 2 === 0 ? "reversed" : "regular"))), `alternating ${frame}`).toBe(ALTERNATING[i]);
      expect(earliestRematchRound(frame), `this rulebook ${frame}`).toBeGreaterThan(STRAIGHT[i]!);
      checked += 3;
    });
    expect(checked).toBe(15);
  });

  it("X-DE-6 E(frame) is a floor and is reached: every result at frame 8 (8,192 result sets), 10,000 sampled at frames 16 and 32 — no LB rematch before E, and one in round E", () => {
    // Behavioural cross-check of the structural enumerator: play the bracket, results taken from a bit vector, and look at the
    // earliest LB round that holds a pair who had already met. The seed numbers only name the entrants; who wins is the vector.
    const slotsOf = (frame: number): number[] => Array.from({ length: frame }, (_, i) => i + 1);
    const earliest = (frame: number, bits: () => boolean): number => {
      const sim = simulateDoubleElim(frame, slotsOf(frame), (a, b) => (bits() ? a : b));
      return Math.min(...sim.lbMatches.filter((m) => m.rematch).map((m) => m.round), Number.POSITIVE_INFINITY);
    };
    // frame 8: 7 WB matches and 6 LB matches = 13 results, 2^13 vectors
    let minimum = Number.POSITIVE_INFINITY;
    let vectors = 0;
    for (let v = 0; v < 2 ** 13; v++) {
      let n = 0;
      minimum = Math.min(minimum, earliest(8, () => ((v >> n++) & 1) === 1));
      vectors++;
    }
    expect(vectors).toBe(8192);
    expect(minimum, "frame 8: the earliest rematch over every result").toBe(3);
    // frames 16 and 32: a deterministic sample (an LCG), the floor must hold and the earliest seen is reported against E
    for (const [frame, e] of [[16, 4], [32, 5]] as const) {
      let state = 12345 + frame;
      const rnd = (): boolean => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return (state >>> 16) % 2 === 1;
      };
      let seen = Number.POSITIVE_INFINITY;
      let samples = 0;
      for (let s = 0; s < 10000; s++) {
        seen = Math.min(seen, earliest(frame, rnd));
        samples++;
      }
      expect(samples).toBe(10000);
      expect(seen, `frame ${frame}: a rematch before E(${frame}) = ${e} is reachable`).toBeGreaterThanOrEqual(e);
      expect(seen, `frame ${frame}: E is not reached by the sample`).toBe(e);
    }
  }, 60_000);

  const numbers = (slots: readonly (string | null)[]): (number | null)[] => slots.map((s) => (s === null ? null : Number(s.slice(1))));
  const fold = (n: number): (number | null)[] => numbers(bracketProgression.draw(ids(n), seedsOf(n, n), 1).slots);
  const pairText = (m: { pair: readonly [number, number] }): string => [...m.pair].sort((a, b) => a - b).join("v");

  it("X-DE-6 favourite wins on a fully seeded field: exactly one LB rematch, the LB final, seed 3 v seed 2 — n = 8 and n = 16 (n = 4 is not a case: right and wrong agree there)", () => {
    // differential: straight drops give 3 rematches at n=8 and 7 at n=16 (rulebook RB6-X7's comparison); the rulebook's tables give exactly one
    // The rulebook's own chalk draws (lines 147-149, 166-168): n=8 on 1v8, 4v5, 3v6, 2v7; n=16 on 1v16, 8v9, 5v12, 4v13, 3v14, 6v11, 7v10, 2v15.
    const DRAW_8 = [1, 8, 4, 5, 3, 6, 2, 7];
    const DRAW_16 = [1, 16, 8, 9, 5, 12, 4, 13, 3, 14, 6, 11, 7, 10, 2, 15];
    const sim8 = simulateDoubleElim(8, DRAW_8, (a, b) => Math.min(a, b));
    const lb8 = Object.fromEntries(sim8.lbMatches.map((m) => [m.line, pairText(m)]));
    // "LB 1 gives 5 and 6; LB 2.1 is 5 v 3, LB 2.2 is 6 v 4; LB 3.1 is 3 v 4; the LB final is 3 v 2, the one rematch."
    expect(lb8).toEqual({ "LB 1.1": "5v8", "LB 1.2": "6v7", "LB 2.1": "3v5", "LB 2.2": "4v6", "LB 3.1": "3v4", "LB 4.1": "2v3" });
    expect(sim8.lbMatches.filter((m) => m.rematch).map((m) => `${m.line} ${pairText(m)}`)).toEqual(["LB 4.1 2v3"]);
    const sim16 = simulateDoubleElim(16, DRAW_16, (a, b) => Math.min(a, b));
    const lb16 = Object.fromEntries(sim16.lbMatches.map((m) => [m.line, pairText(m)]));
    // "LB 2 is 9 v 7, 12 v 6, 11 v 5, 10 v 8; LB 3 is 7 v 6 and 5 v 8; LB 4 is 6 v 4 and 5 v 3; LB 5 is 4 v 3; the LB final is 3 v 2"
    expect(Object.fromEntries(Object.entries(lb16).filter(([line]) => lineRound(line) >= 2))).toEqual({
      "LB 2.1": "7v9", "LB 2.2": "6v12", "LB 2.3": "5v11", "LB 2.4": "8v10", "LB 3.1": "6v7", "LB 3.2": "5v8", "LB 4.1": "4v6", "LB 4.2": "3v5", "LB 5.1": "3v4", "LB 6.1": "2v3",
    });
    expect(sim16.lbMatches.filter((m) => m.rematch).map((m) => `${m.line} ${pairText(m)}`)).toEqual(["LB 6.1 2v3"]);
    // and on the code's own fold (a mirror image of the rulebook's draw, RB6-X7): the same answer, counted
    let judged = 0;
    for (const n of [8, 16]) {
      const found = favouriteWinsRematches(n, fold(n));
      expect(found.map((m) => `${m.line} ${pairText(m)}`), `n=${n}`).toEqual([`LB ${2 * log2(n) - 2}.1 2v3`]);
      judged++;
    }
    expect(judged).toBe(2);
    // the wrong table (straight drops, "product today") gives 3 and 7 rematches at 8 and 16, and 1 at 4 where right and wrong agree (lines 183-185)
    const straight = (frame: number, slots: (number | null)[]) => simulateDoubleElim(frame, slots, (a, b) => Math.min(a, b), feedsWith(frame, () => "regular")).lbMatches.filter((m) => m.rematch).length;
    expect([4, 8, 16].map((n) => straight(n, fold(n)))).toEqual([1, 3, 7]);
    expect([4, 8, 16].map((n) => favouriteWinsRematches(n, fold(n)).length)).toEqual([1, 1, 1]);
  });

  it("X-DE-6 favourite wins, every fully seeded n from 3 to 64: exactly one LB rematch, the LB final, seed 3 v seed 2 (RB6-X7: n = 3 named; byes, dead and void lines included)", () => {
    let judged = 0;
    for (let n = 3; n <= 64; n++) {
      let frame = 2;
      while (frame < n) frame *= 2;
      const found = favouriteWinsRematches(frame, fold(n));
      expect(found.map((m) => `${m.line} ${pairText(m)}`), `n=${n}`).toEqual([`LB ${2 * log2(frame) - 2}.1 2v3`]);
      judged++;
    }
    expect(judged).toBe(62);
  });

  it("X-DE-6 a partly seeded draw: the oracle returns the rematch count FOR THAT DRAW, which is not always 1 (RB6-X7 does not claim it)", () => {
    // Seeds 1..4 on the fold, the other twelve (strengths 5..16) placed at random; the better strength wins every match.
    const foldSlots = fold(16);
    const top4 = foldSlots.map((s) => (s !== null && s <= 4 ? s : null));
    const open = top4.flatMap((s, i) => (s === null ? [i] : []));
    expect(open.length).toBe(12);
    let state = 99;
    const next = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const counts: number[] = [];
    let agreed = 0;
    for (let d = 0; d < 3000; d++) {
      const strengths = Array.from({ length: 12 }, (_, i) => i + 5);
      for (let i = strengths.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [strengths[i], strengths[j]] = [strengths[j]!, strengths[i]!];
      }
      const slots = [...top4];
      open.forEach((p, i) => (slots[p] = strengths[i]!));
      const count = favouriteWinsRematches(16, slots).length;
      counts.push(count);
      // an independent run of the same draw from the TYPED n=16 table (§4), not from the code under test
      expect(count, `draw ${d}`).toBe(countFromTable(WORKED_16, slots));
      agreed++;
    }
    expect(agreed).toBe(3000);
    expect(new Set(counts).size, "the count varies with the draw").toBeGreaterThan(1);
    expect(counts.some((c) => c > 1), "some draws hold two or more rematches").toBe(true);
    // RB6-X7: "about 28% of draws at 16 gave 2 or 3 LB rematches" (review 1, 3,000 draws)
    const share = counts.filter((c) => c >= 2).length / counts.length;
    expect(share, `share of draws with 2+ rematches: ${share}`).toBeGreaterThan(0.2);
    expect(share).toBeLessThan(0.36);
  });

  it("X-DE-6 / RB6-X8: GF1 and the reset are outside both properties — the simulation stops at the LB final and the WB final (nothing past them is counted)", () => {
    const sim = simulateDoubleElim(8, [1, 8, 4, 5, 3, 6, 2, 7], (a, b) => Math.min(a, b));
    expect(sim.wbMatches).toBe(7); // frame - 1: the WB final included, GF1 not
    expect(sim.lbMatches.length).toBe(6);
    expect(sim.lbMatches.every((m) => lineRound(m.line) <= 4)).toBe(true);
  });

  it("the simulator refuses what the rulebook excludes: a slot list of the wrong length, a repeated entrant, two empty slots in one game", () => {
    const chalk = (a: number, b: number): number => Math.min(a, b);
    expect(reasonOf(() => simulateDoubleElim(8, [1, 2, 3], chalk))).toBe("de-slots");
    expect(reasonOf(() => simulateDoubleElim(4, [1, 1, 2, 3], chalk))).toBe("de-slots");
    expect(reasonOf(() => simulateDoubleElim(4, [1, 2, null, null], chalk))).toBe("de-slots");
    expect(reasonOf(() => simulateDoubleElim(6, [1, 2, 3, 4, 5, 6], chalk))).toBe("de-frame");
    // I2 (the guard that answers a stranger): a decider that names somebody who is not in the match is no result — here entrant 99
    expect(reasonOf(() => simulateDoubleElim(4, [1, 2, 3, 4], () => 99))).toBe("de-slots");
    expect(messageOf(() => simulateDoubleElim(4, [1, 2, 3, 4], () => 99))).toMatch(/returned 99/); // the other de-slots guards (length, repeat, two empty) say something else
    // and a decider that names one of the two is no stranger (the positive pair): the same draw plays through
    expect(simulateDoubleElim(4, [1, 2, 3, 4], chalk).wbMatches).toBe(3);
  });

  // I2: the three `de-feeds` guards, each reached by a table the rulebook does not allow (RB6-X1..X3). Today (before this test) removing any of the
  // three left every other test green — each of the three tables below is read only through these guards.
  it("de-feeds, three ways: a WB loser that lands nowhere, two losers whose LB routes never meet, an LB line that reads a line played after it", () => {
    const fourFeeds = doubleElimFeeds(4); // LB 1.1 = L WB 1.1 v L WB 1.2; LB 2.1 = W LB 1.1 v L WB 2.1
    expect(fourFeeds.length).toBe(2);
    // (1) the line that takes WB 1.1's loser is missing: its loser lands nowhere
    const missing = doubleElimFeeds(8).filter((l) => l.line !== "LB 1.1");
    expect(missing.length).toBe(doubleElimFeeds(8).length - 1);
    expect(reasonOf(() => earliestRematchRoundOf(8, missing))).toBe("de-feeds");
    expect(messageOf(() => earliestRematchRoundOf(8, missing))).toMatch(/WB 1\.1's loser lands nowhere/); // THIS guard — without it the routes-never-meet guard below fires with the same reason
    // (2) every loser lands somewhere, but WB 2.1's loser goes to a line nobody feeds on to: the two losers' routes never share a line
    const apart: readonly FeedLine[] = [
      { line: "LB 1.1", home: { line: "WB 1.1", side: "loser" }, away: { line: "WB 1.2", side: "loser" } },
      { line: "LB 2.1", home: { line: "WB 2.1", side: "loser" }, away: { line: "WB 2.1", side: "loser" } },
    ];
    expect(reasonOf(() => earliestRematchRoundOf(4, apart))).toBe("de-feeds");
    expect(messageOf(() => earliestRematchRoundOf(4, apart))).toMatch(/never meet/);
    // (3) a line that reads the winner of one that is played after it: the table is not in bracket order
    const backwards: readonly FeedLine[] = [
      { line: "LB 1.1", home: { line: "LB 2.1", side: "winner" }, away: { line: "WB 1.2", side: "loser" } },
      { line: "LB 2.1", home: { line: "WB 1.1", side: "loser" }, away: { line: "WB 2.1", side: "loser" } },
    ];
    expect(reasonOf(() => simulateDoubleElim(4, [1, 2, 3, 4], (a, b) => Math.min(a, b), backwards))).toBe("de-feeds");
    expect(messageOf(() => simulateDoubleElim(4, [1, 2, 3, 4], (a, b) => Math.min(a, b), backwards))).toMatch(/LB 1\.1 reads LB 2\.1 before it is played/);
    // and the real table is accepted by all three (the positive pair of the three refusals)
    expect(earliestRematchRoundOf(4, fourFeeds)).toBe(2);
    expect(simulateDoubleElim(4, [1, 2, 3, 4], (a, b) => Math.min(a, b), fourFeeds).lbMatches.length).toBe(2);
  });

  /** The same favourite-wins play, run from a typed table of LB lines (rows of the rulebook), not from `doubleElimFeeds`. */
  function countFromTable(table: readonly Row[], slots: readonly (number | null)[]): number {
    const met = new Set<string>();
    const key = (a: number, b: number): string => `${Math.min(a, b)}v${Math.max(a, b)}`;
    const wbWinner = new Map<string, number>();
    const wbLoser = new Map<string, number>();
    let layer = slots.map((s) => s as number);
    for (let r = 1; layer.length > 1; r++) {
      const next: number[] = [];
      for (let i = 0; i < layer.length; i += 2) {
        const [a, b] = [layer[i]!, layer[i + 1]!];
        const w = Math.min(a, b);
        met.add(key(a, b));
        wbWinner.set(`WB ${r}.${i / 2 + 1}`, w);
        wbLoser.set(`WB ${r}.${i / 2 + 1}`, Math.max(a, b));
        next.push(w);
      }
      layer = next;
    }
    const lbWinner = new Map<string, number>();
    let rematches = 0;
    for (const [line, a, b] of table) {
      const who = (s: string): number => {
        const f = seat(s);
        return (f.side === "loser" ? wbLoser : f.line.startsWith("WB") ? wbWinner : lbWinner).get(f.line)!;
      };
      const [x, y] = [who(a), who(b)];
      if (met.has(key(x, y))) rematches++;
      met.add(key(x, y));
      lbWinner.set(line, Math.min(x, y));
    }
    return rematches;
  }
});
