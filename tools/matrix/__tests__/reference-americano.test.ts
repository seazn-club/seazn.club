// W7a app PR B, Task 3 (design §6.6): the americano / mexicano ORACLE (@seazn/reference models 1–4, written from
// rulebook-W7-americano-mexicano-ladder.md and rulings 325, 326, 328) against the INSTALLED engine (12.0.0), over counted
// grids. The oracle's answers are the rulebook's; the engine is the product. A disagreement is a finding for the Task 3
// report — never an oracle edit to match (R8, R9). Every sweep asserts its exact count (R25, RB7-E12).
//
// differential: today (engine 11.2.0) fails — `fixtures/w7a-pairs-11.json` is the 11.2.0 draw (Task 2 Step 1,
// $S/pairs-11.json), and the reference refuses it on 82 of 109 non-exact cells and 5 exact cells (the regression below).
// No sport is read: the draw, the order and the seating are sport-free (R26 does not apply; R27: pure — the second call,
// the empty input (E1/E5/E6) and a leaver (9 → 8) are each below).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AMERICANO_MAX_PLAYERS,
  compareAmericanoRows,
  creditedPoints,
  drawMexicanoRound,
  generateAmericano,
  rankAmericano,
  redrawAmericano,
  type AmericanoRound,
  type AmericanoRow,
  type ByeCredit,
  type MexicanoRound,
} from "@seazn/engine/scheduling";
import {
  byeVerdict,
  expectedByes,
  fullLength,
  isExact,
  joinerBaseline,
  minPartnerRepeats,
  noRepeatBar,
  referenceCredit,
  referenceMexicanoSeating,
  referenceOrder,
  rotationVerdict,
  type Pair,
  type RefRound,
  type RefRow,
} from "@seazn/reference";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const ids = (n: number, prefix = "p"): string[] => Array.from({ length: n }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`);
const toRef = (rounds: readonly AmericanoRound[]): RefRound[] => rounds.map((r) => ({ matches: r.matches.map((m) => ({ team1: m.team1, team2: m.team2 })), byes: r.byes }));
const SEED = 20261203;
/** The field the rulebook covers: n = 4 … 32 (RB7-A11; E14 refuses more). The cap is the engine's declaration. */
const SIZES = Array.from({ length: AMERICANO_MAX_PLAYERS - 3 }, (_, i) => i + 4);
const pairsOf = (rounds: readonly AmericanoRound[]): Pair[] => rounds.flatMap((r) => r.matches.flatMap((m) => [m.team1, m.team2]));
const pk = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

describe("X-AM-1 X-AM-2 RB7-A2 A3 A6 A10 the installed draw is whist on every exact size, and every prefix is repeat-free", () => {
  it("X-AM-1 X-AM-2 RB7-A2 A6 the installed draw is whist on every exact size, and every prefix is repeat-free — 143 prefixes (Σ full lengths), 1 156 pairs (Σ n(n−1)/2)", () => {
    let prefixes = 0;
    let pairs = 0;
    let cells = 0;
    for (const n of SIZES) {
      const c = Math.floor(n / 4);
      if (!isExact(n, c)) continue;
      cells++;
      const L = fullLength(n)!;
      const players = ids(n);
      const full = generateAmericano(players, { courtCount: c, rounds: L, drawSeed: SEED + n });
      const v = rotationVerdict(n, c, toRef(full));
      expect(v.problems, `${n}/${c}`).toEqual([]);
      expect(v.whist, `${n}/${c} whist`).toBe(true);
      expect(v.partnerPairs, `${n}/${c}: n(n−1)/2`).toBe((n * (n - 1)) / 2);
      pairs += v.partnerPairs;
      for (let R = 1; R <= L; R++) {
        const drawn = generateAmericano(players, { courtCount: c, rounds: R, drawSeed: SEED + n });
        const pv = rotationVerdict(n, c, toRef(drawn));
        expect(pv.legal && pv.repeats === 0 && pv.meetsBar, `${n}/${c}/${R}: ${pv.problems.join("; ")} repeats ${pv.repeats}`).toBe(true);
        const sv = rotationVerdict(n, c, toRef(full.slice(0, R)));
        expect(sv.repeats, `${n}/${c} prefix ${R} of the full draw`).toBe(0);
        prefixes++;
      }
    }
    expect(cells, "exact sizes (A10)").toBe(11);
    expect(prefixes).toBe(143); // 3+5+7+9+11+13+15+17+19+21+23
    expect(pairs).toBe(1156); // 6+10+28+36+66+78+120+136+190+210+276
  }, 300_000);
});

describe("X-AM-3 RB7-A5 A5a E4 the installed draw meets the ruling-325 bar on every non-exact cell", () => {
  it("X-AM-3 RB7-A5a the installed draw meets the ruling-325 bar on every non-exact cell — 109 cells (120 − 11 exact), drawn at R = the bar", () => {
    let cells = 0;
    let all = 0;
    const misses: string[] = [];
    for (const n of SIZES) {
      for (let c = 1; c <= Math.floor(n / 4); c++) {
        all++;
        if (isExact(n, c)) continue;
        const bar = noRepeatBar(n, c);
        const drawn = generateAmericano(ids(n), { courtCount: c, rounds: bar, drawSeed: SEED });
        const v = rotationVerdict(n, c, toRef(drawn));
        if (!v.legal || !v.meetsBar || v.repeats !== 0) misses.push(`${n}/${c}/R=${bar}: repeats ${v.repeats} ${v.problems.join("; ")}`);
        cells++;
      }
    }
    expect(all).toBe(120);
    expect(cells).toBe(109);
    expect(misses).toEqual([]);
  }, 300_000);

  it("X-AM-3 RB7-A5a regression (pairs-11): the 11.2.0 draw fails the reference — 82 of 109 non-exact cells repeat inside the bar, and 5 exact full-length cells miss n(n−1)/2", () => {
    const rec = JSON.parse(readFileSync(join(HERE, "fixtures", "w7a-pairs-11.json"), "utf8")) as { cells: { n: number; c: number; R: number; distinctPairs: number; repeats: number }[] };
    let judged = 0;
    let barFails = 0;
    let exactJudged = 0;
    let exactFails = 0;
    for (const { n, c, R, distinctPairs, repeats } of rec.cells) {
      if (isExact(n, c)) {
        if (R === fullLength(n)) {
          exactJudged++;
          if (distinctPairs !== (n * (n - 1)) / 2) exactFails++;
        }
        continue;
      }
      if (R > noRepeatBar(n, c)) continue;
      judged++;
      if (repeats > 0) barFails++;
    }
    expect(rec.cells.length).toBe(120);
    expect(judged).toBe(109); // R = n − 1 ≤ the bar on every non-exact cell
    expect(barFails).toBeGreaterThanOrEqual(1);
    expect(barFails).toBe(82);
    expect(exactJudged).toBe(6); // n ≡ 0 (mod 4): 4, 8, 12, 16, 20, 24 at R = n − 1
    expect(exactFails).toBe(5); // all but n = 4 (A4 "today: 8 → 21/28, 12 → 33/66, 16 → 45/120")
  });
});

describe("X-AM-5 RB7-B1 B2 sit-outs rotate within 1", () => {
  it("X-AM-5 RB7-B1 B2 sit-outs rotate within 1 — 298 draws = Σ_{n=4}^{32} 2(⌊n/4⌋+1) (c = 1…⌊n/4⌋+1, R ∈ {1, n})", () => {
    let draws = 0;
    const misses: string[] = [];
    for (const n of SIZES) {
      for (let c = 1; c <= Math.floor(n / 4) + 1; c++) {
        for (const R of [1, n]) {
          const players = ids(n);
          const drawn = toRef(generateAmericano(players, { courtCount: c, rounds: R, drawSeed: SEED + c }));
          const v = byeVerdict(drawn, () => players, new Map());
          const { min, max } = expectedByes(n, c, R);
          const off = [...v.perPlayer].filter(([, b]) => b < min || b > max);
          const legal = rotationVerdict(n, c, drawn);
          if (v.maxGap > 1 || off.length > 0 || !legal.legal || v.checkedRounds !== R) misses.push(`${n}/${c}/${R}: gap ${v.maxGap}, off-B2 ${off.length}, ${legal.problems.join("; ")}`);
          draws++;
        }
      }
    }
    expect(draws).toBe(298);
    expect(misses).toEqual([]);
  }, 300_000);
});

describe("X-AM-7 RB7-A12 O6 O8 O9 B9 a redraw from a 3-round history is legal and meets the bar", () => {
  /** Judge a redraw. Legal on the present field (A1), nobody twice and no leaver seated (O9), only rounds ≥ fromRound
   *  drawn (O6), B1 over every round of the night with the joiner's B9 baseline, the same redraw on a second call
   *  (A8, R27). The bar (A12 runs A5 as amended by 325): when the whole night fits under the present field's bar,
   *  zero new repeat partners are owed — "whenever that bound is achievable" (A5), which the brute force (n ≤ 9)
   *  decides from the same history and rotation. Past the bar, legality and B1 only (325: then fewest repeats, never
   *  checked against an optimum). */
  function judge(label: string, before: readonly string[], after: readonly string[], courts: number, R: number, history: readonly AmericanoRound[], drawSeed: number) {
    const rot = new Map(before.map((p) => [p, 0]));
    for (const r of history) for (const b of r.byes) rot.set(b, rot.get(b)! + 1);
    const presentRot = new Map(after.filter((p) => rot.has(p)).map((p) => [p, rot.get(p)!]));
    const base = joinerBaseline(presentRot); // B9
    const sitOuts = new Map(after.map((p) => [p, rot.get(p) ?? base]));
    const input = { players: after, courtCount: courts, fromRound: history.length + 1, toRound: R, history: history.map((r) => ({ roundNo: r.roundNo, matches: r.matches })), sitOuts, drawSeed };
    const redrawn = redrawAmericano(input);
    expect(redrawAmericano(input), `${label} second call`).toEqual(redrawn);
    expect(redrawn.map((r) => r.roundNo), label).toEqual(Array.from({ length: R - history.length }, (_, i) => history.length + 1 + i));
    const v = rotationVerdict(after.length, courts, toRef(redrawn));
    expect(v.problems, `${label} legal (O9: nobody twice, nobody outside the present field)`).toEqual([]);
    const leavers = before.filter((p) => !after.includes(p));
    for (const r of redrawn) for (const m of r.matches) for (const p of [...m.team1, ...m.team2]) expect(leavers, `${label} O9 a leaver seated`).not.toContain(p);
    const joiners = after.filter((p) => !before.includes(p));
    const byes = byeVerdict([...toRef(history), ...toRef(redrawn)], (r) => (r <= history.length ? before : after), new Map(joiners.map((j) => [j, base])));
    expect(byes.maxGap, `${label} B1 over every round, B9 baseline ${base}`).toBeLessThanOrEqual(1);
    expect(byes.checkedRounds).toBe(R);
    // new partnerships repeating a pair met before (in the history or an earlier redrawn round)
    const seen = new Set(pairsOf(history).map(([a, b]) => pk(a, b)));
    let newRepeats = 0;
    for (const [a, b] of pairsOf(redrawn)) {
      if (seen.has(pk(a, b))) newRepeats++;
      seen.add(pk(a, b));
    }
    const bar = noRepeatBar(after.length, courts);
    const underBar = R <= bar;
    // the brute force answers only what the bar asks: is zero reachable from this history? (n ≤ 9)
    const achievable = underBar && newRepeats > 0 ? minPartnerRepeats({ players: after, courts, rounds: R - history.length, history: pairsOf(history), rotation: sitOuts }) : null;
    const owedZero = underBar && (newRepeats === 0 || achievable === 0);
    if (owedZero) expect(newRepeats, `${label}: R = ${R} ≤ bar ${bar} and zero is achievable`).toBe(0);
    return { newRepeats, bar, underBar, achievable, base };
  }

  it("X-AM-7 RB7-A12 O6 B9 8 → 9: a joiner before round 4 of 7 (2 courts): rounds 4–7 redrawn, legal, B1 held with a B9 baseline of 0, under the bar (7 ≤ bar(9, 2) = 9, exact: A3)", () => {
    const before = ids(8);
    const after = ids(9);
    const history = generateAmericano(before, { courtCount: 2, rounds: 7, drawSeed: SEED }).slice(0, 3);
    const j = judge("8→9", before, after, 2, 7, history, SEED);
    expect(j.base).toBe(0); // 8 players on 2 courts never sit: the field minimum is 0
    expect(j.bar).toBe(9);
    expect(j.underBar).toBe(true);
  }, 120_000);

  it("X-AM-7 RB7-A12 O8 O9 9 → 8: a leaver after round 3 of 7 (2 courts): rounds 4–7 redrawn without them, legal, under the bar (7 ≤ bar(8, 2) = 7, exact: A3)", () => {
    const before = ids(9);
    const history = generateAmericano(before, { courtCount: 2, rounds: 7, drawSeed: SEED }).slice(0, 3);
    const leaver = history[0]!.matches[0]!.team1[0];
    const after = before.filter((p) => p !== leaver);
    const j = judge("9→8", before, after, 2, 7, history, SEED);
    expect(j.bar).toBe(7);
    expect(j.underBar).toBe(true);
  }, 120_000);

  it("X-AM-7 RB7-A12 O6 O8 O9 B9 a redraw sweep — 72 redraws: 6 joins and leaves (n ≤ 9 after) × 4 seeds × fromRound 2, 3, 4", () => {
    const SHAPES: [number, number, number, number][] = [[8, 9, 2, 7], [9, 8, 2, 7], [9, 8, 2, 9], [6, 7, 1, 6], [7, 6, 1, 6], [10, 9, 2, 8]]; // [before, after, courts, R]
    let redraws = 0;
    let underBar = 0;
    let bruteForced = 0;
    for (const [nb, na, c, R] of SHAPES) {
      for (const seed of [1, 2, 3, SEED]) {
        for (let from = 2; from <= 4; from++) {
          const before = ids(Math.max(nb, na)).slice(0, nb);
          const history = generateAmericano(before, { courtCount: c, rounds: R, drawSeed: seed }).slice(0, from - 1);
          const after = na < nb ? before.filter((p) => p !== history[0]!.matches[0]!.team1[0]) : ids(na);
          const j = judge(`${nb}→${na} c${c} R${R} from ${from} seed ${seed}`, before, after, c, R, history, seed);
          redraws++;
          if (j.underBar) underBar++;
          if (j.achievable !== null) bruteForced++;
        }
      }
    }
    expect(redraws).toBe(72);
    expect(underBar, "redraws whose night fits under the bar").toBeGreaterThan(0);
    expect(bruteForced, "under-bar redraws with a repeat, decided by the brute force").toBeGreaterThan(0);
  }, 300_000);
});

describe("X-AM-8 RB7-L1–L5 L4a B5 B10 the installed comparator and creditedPoints agree with the reference", () => {
  /** A row with its rotation drawn apart from its byes (review I1): the credit reads byes (B5, B7), never rotation. */
  type Row8 = RefRow & { rotation: number };
  const toRow = (r: Row8): AmericanoRow => ({ playerId: r.id, pointsWon: r.pointsWon, pointsConceded: r.pointsConceded, matchesWon: r.matchesWon, gamesPlayed: r.gamesPlayed, byes: r.byes, rotation: r.rotation });
  /** What the reference is handed as the credited sit-outs: the row's byes (the one line mutation I1-b swaps). */
  const creditByes = (r: Row8): number => r.byes;
  function agree(rows: readonly Row8[], credit: ByeCredit): string[] {
    const bad: string[] = [];
    for (const r of rows) {
      const want = referenceCredit({ won: r.pointsWon, games: r.gamesPlayed, byes: creditByes(r) }, credit);
      const got = creditedPoints(toRow(r), credit).pointsTenths;
      if (got !== want) bad.push(`${credit} ${JSON.stringify(r)}: pointsTenths ${got}, reference ${want}`);
    }
    const ref = new Map(referenceOrder(rows.map((r) => ({ ...r, byes: creditByes(r) })), credit).map((p) => [p.id, p.place]));
    for (const p of rankAmericano(rows.map(toRow), credit)) if (p.rank !== ref.get(p.playerId)) bad.push(`${credit} ${p.playerId}: rank ${p.rank}, reference ${ref.get(p.playerId)} in ${JSON.stringify(rows)}`);
    for (const a of rows) {
      for (const b of rows) {
        const s = Math.sign(compareAmericanoRows(toRow(a), toRow(b), credit));
        const want = Math.sign(ref.get(a.id)! - ref.get(b.id)!);
        if (s !== want) bad.push(`${credit} compare(${a.id}, ${b.id}) = ${s}, reference ${want}`);
      }
    }
    return bad;
  }

  it("X-AM-8 RB7-L4a the Task 0 pair: 21/15 over 4 games + 1 bye and 23/23 over 7 + 1 bye both credit 263 tenths; diff +6 ranks first", () => {
    const a: Row8 = { id: "a", pointsWon: 21, pointsConceded: 15, matchesWon: 1, gamesPlayed: 4, byes: 1, rotation: 2 }; // a joiner baseline of 1
    const b: Row8 = { id: "b", pointsWon: 23, pointsConceded: 23, matchesWon: 1, gamesPlayed: 7, byes: 1, rotation: 1 };
    expect(referenceCredit({ won: 21, games: 4, byes: 1 }, "average")).toBe(263);
    expect(referenceCredit({ won: 23, games: 7, byes: 1 }, "average")).toBe(263);
    expect(compareAmericanoRows(toRow(a), toRow(b), "average")).toBeLessThan(0);
    expect(agree([a, b], "average")).toEqual([]);
    expect(agree([a, b], "none")).toEqual([]);
  });

  it("X-AM-8 RB7-L1–L5 L4a the installed comparator and creditedPoints agree with the reference — 500 fast-check sets, both credits, rotation drawn apart from byes", () => {
    let sets = 0;
    let rowsChecked = 0;
    let shared = 0;
    let with328 = 0;
    let rotationMovesCredit = 0;
    const row = fc.record({
      // narrow ranges so whole-chain ties (L4) and 328-style credit coincidences occur; wide enough for every rung
      pointsWon: fc.integer({ min: 0, max: 24 }),
      pointsConceded: fc.integer({ min: 0, max: 12 }),
      matchesWon: fc.integer({ min: 0, max: 3 }),
      gamesPlayed: fc.integer({ min: 0, max: 7 }),
      byes: fc.integer({ min: 0, max: 2 }),
      baseline: fc.integer({ min: 0, max: 2 }), // rotation = byes + a joiner baseline (B9): the credit must not move
    });
    fc.assert(
      fc.property(fc.array(row, { minLength: 1, maxLength: 12 }), fc.array(fc.nat(), { maxLength: 6 }), fc.boolean(), (raw, dupes, add328) => {
        // a few rows copied from another row: a shared place by construction
        const copied = raw.map((r, i) => {
          const d = dupes.length > 0 ? dupes[i % dupes.length]! : 1;
          return i > 0 && d % 2 === 0 ? raw[d % i]! : r;
        });
        const rows: Row8[] = copied.map(({ baseline, ...r }, i) => ({ id: `x${String(i).padStart(2, "0")}`, ...r, rotation: r.byes + baseline }));
        // the 328 pair (26.25 and 26.2857…, both 263 tenths) rides in about half the sets, so a ranking by the exact
        // fraction would split them where the rulebook shares the credit (L4a)
        if (add328) {
          rows.push({ id: "y328a", pointsWon: 21, pointsConceded: 15, matchesWon: 1, gamesPlayed: 4, byes: 1, rotation: 1 }, { id: "y328b", pointsWon: 23, pointsConceded: 17, matchesWon: 1, gamesPlayed: 7, byes: 1, rotation: 3 });
          with328++;
        }
        const bad = [...agree(rows, "average"), ...agree(rows, "none")];
        expect(bad).toEqual([]);
        sets++;
        rowsChecked += rows.length;
        const places = referenceOrder(rows).map((p) => p.place);
        if (new Set(places).size < places.length) shared++;
        // I1 witness: a reader crediting on rotation would give another credit somewhere in this set
        const onRotation = rows.some((r) => referenceCredit({ won: r.pointsWon, games: r.gamesPlayed, byes: r.rotation }, "average") !== referenceCredit({ won: r.pointsWon, games: r.gamesPlayed, byes: r.byes }, "average"));
        if (onRotation) rotationMovesCredit++;
      }),
      { numRuns: 500, seed: SEED },
    );
    expect(sets).toBe(500);
    expect(rowsChecked).toBeGreaterThan(500);
    expect(shared, "sets holding a shared place (L4)").toBeGreaterThan(0);
    expect(with328, "sets holding the 328 pair").toBeGreaterThan(0);
    expect(rotationMovesCredit, "sets where crediting on rotation instead of byes changes a credit (I1)").toBeGreaterThan(0);
  }, 120_000);
});

describe("X-MX-1 X-MX-2 X-MX-3 X-MX-4 X-MX-5 RB7-M1–M4 B6 L6 E5 E6 the installed mexicano draw seats as the reference does", () => {
  /** A seeded generator (mulberry32): the inputs are the test's own, the same every run. */
  function prng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const canonCourt = (t1: Pair, t2: Pair): string => [pk(...t1), pk(...t2)].sort().join(" v ");
  /** Every strict order consistent with the reference's shared places (L6: the seed splits a shared place). */
  function* extensions(groups: string[][]): Generator<string[]> {
    if (groups.length === 0) {
      yield [];
      return;
    }
    const [g, ...rest] = groups;
    const perms = (xs: string[]): string[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])));
    for (const p of perms(g!)) for (const tail of extensions(rest)) yield [...p, ...tail];
  }
  const fact = (k: number): number => (k <= 1 ? 1 : k * fact(k - 1));

  it("X-MX-5 RB7-E5 E6 below 4 present (0–3): the installed draw and the reference both refuse, naming mexicano_needs_four", () => {
    let checked = 0;
    for (const n of [0, 1, 2, 3]) {
      const players = ids(n);
      const rows: AmericanoRow[] = players.map((p) => ({ playerId: p, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 }));
      let reason: unknown;
      try {
        drawMexicanoRound({ roundNo: 2, courtCount: 1, rows, credit: "average", partnerHistory: [], drawSeed: SEED });
      } catch (e) {
        reason = (e as { data?: { reason?: string } }).data?.reason;
      }
      expect(reason, `n=${n}`).toBe("mexicano_needs_four");
      expect(() => referenceMexicanoSeating({ places: players, rotation: new Map(players.map((p) => [p, 0])), courts: 1, history: [] }), `n=${n}`).toThrow(/mexicano_needs_four/);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("X-MX-1 X-MX-2 X-MX-3 X-MX-4 RB7-M1–M4 B6 L6 the installed mexicano draw seats as the reference does — 400 rounds: histories with pairs partnered 2+ times (F2: cases 7 and 81), and 200 with rotation ≠ byes (I1)", () => {
    const rnd = prng(SEED);
    const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));
    // Rounds 200–399 hold rotation ≠ byes (review I1): sitters read rotation (B6, B9, B10), the credit reads byes (B5,
    // B7). The baseline comes from its own stream, so rounds 0–199 (and F2's cases 7 and 81) are the same inputs as before.
    const rnd2 = prng(SEED + 1);
    const disagreements: string[] = [];
    const tally = { rounds: 0, round1Seeded: 0, withSitters: 0, withShared: 0, fallback: 0, splitReported: 0, multiCourt: 0, twiceMet: 0, rotationDiffers: 0, sitterFieldMatters: 0, creditFieldMatters: 0 };
    const countsDiffer: number[] = [];
    for (let k = 0; k < 400; k++) {
      const split = k >= 200;
      const n = int(4, 14);
      const courtCount = int(1, 4);
      const players = ids(n, "m");
      const credit: ByeCredit = k % 3 === 0 ? "none" : "average";
      const round1 = k % 10 === 0; // M1: round 1 by seed
      const drawSeed = int(1, 1_000_000);
      let rows: AmericanoRow[];
      const history: Pair[] = [];
      let seeds: Map<string, number> | undefined;
      let places: string[][]; // the reference's shared places, in place order
      if (round1) {
        rows = players.map((p) => ({ playerId: p, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 }));
        const order = [...players].sort(() => rnd() - 0.5);
        seeds = new Map(order.map((p, i) => [p, i + 1]));
        places = order.map((p) => [p]); // seed 1 first
        tally.round1Seeded++;
      } else {
        const floor = int(0, 2);
        rows = [];
        for (const p of players) {
          const prev = rows[rows.length - 1];
          if (prev !== undefined && rnd() < 0.3) {
            rows.push({ ...prev, playerId: p }); // a whole-chain tie: a shared place (L6)
            continue;
          }
          const games = int(1, 6);
          const rot = int(0, 1) + floor; // the B1 spread (≤ 1) lives on rotation
          const baseline = split && rot > 0 && rnd2() < 0.5 ? 1 : 0; // part of the rotation that is no bye (B9 joiner baseline)
          rows.push({ playerId: p, pointsWon: int(0, k % 2 === 0 ? 12 : 60), pointsConceded: int(0, 40), matchesWon: int(0, games), gamesPlayed: games, byes: rot - baseline, rotation: rot });
        }
        // Random earlier partnerships, a pair often more than once: M4 counts each shape's earlier OCCURRENCES
        // (controller ruling, Task 3 F2). This is the stream that found F2 (cases 7 and 81).
        const hist = int(0, 2 * n);
        for (let h = 0; h < hist; h++) {
          const a = players[int(0, n - 1)]!;
          const b = players[int(0, n - 1)]!;
          if (a !== b) history.push([a, b]);
        }
        const ref = referenceOrder(rows.map((r) => ({ id: r.playerId, pointsWon: r.pointsWon, pointsConceded: r.pointsConceded, matchesWon: r.matchesWon, gamesPlayed: r.gamesPlayed, byes: r.byes })), credit);
        const byPlace = new Map<number, string[]>();
        for (const p of ref) byPlace.set(p.place, [...(byPlace.get(p.place) ?? []), p.id]);
        places = [...byPlace.keys()].sort((a, b) => a - b).map((pl) => byPlace.get(pl)!);
      }
      const got: MexicanoRound = drawMexicanoRound({ roundNo: round1 ? 1 : int(2, 6), courtCount, rows, credit, partnerHistory: history, drawSeed, ...(seeds ? { seeds } : {}) });
      const gotSitters = [...got.byes].sort().join(",");
      const gotCourts = [...got.matches].sort((a, b) => a.court - b.court).map((m) => canonCourt(m.team1, m.team2));
      const rotation = new Map(rows.map((r) => [r.playerId, r.rotation])); // B6 sits by rotation (the line mutation I1-a swaps)
      const shared = places.filter((g) => g.length > 1);
      const ways = places.reduce((acc, g) => acc * fact(g.length), 1);
      expect(ways, `case ${k}: linear extensions to enumerate`).toBeLessThanOrEqual(1_000_000);
      let matched: { order: string[]; sitters: string[]; courts: { team1: Pair; team2: Pair }[] } | null = null;
      for (const order of extensions(places)) {
        const s = referenceMexicanoSeating({ places: order, rotation, courts: courtCount, history });
        if ([...s.sitters].sort().join(",") === gotSitters && s.courts.map((c) => canonCourt(c.team1, c.team2)).join(" / ") === gotCourts.join(" / ")) {
          matched = { order, sitters: s.sitters, courts: s.courts };
          break;
        }
      }
      if (matched === null) {
        const strict = referenceMexicanoSeating({ places: places.flat(), rotation, courts: courtCount, history });
        disagreements.push(`case ${k} n=${n} c=${courtCount} credit=${credit} round1=${round1}: engine sitters [${gotSitters}] courts [${gotCourts.join(" / ")}]; reference (ties in id order) sitters [${strict.sitters.join(",")}] courts [${strict.courts.map((c) => canonCourt(c.team1, c.team2)).join(" / ")}]; history ${JSON.stringify(history)}; places ${JSON.stringify(places)}; rotation ${JSON.stringify([...rotation])}`);
      } else {
        // X-MX-4 / L6: the shared runs the seed ordered are reported, except one wholly among sitters
        const sitting = new Set(matched.sitters);
        const want = shared.filter((g) => !g.every((p) => sitting.has(p))).map((g) => [...g].sort().join(",")).sort();
        const have = got.splitByDrawSeed.map((g) => [...g].sort().join(",")).sort();
        if (JSON.stringify(want) !== JSON.stringify(have)) disagreements.push(`case ${k}: splitByDrawSeed ${JSON.stringify(have)}, reference ${JSON.stringify(want)}`);
        if (have.length > 0) tally.splitReported++;
        // M4: a court whose seating is not M3's p1+p4 v p2+p3 took a fallback shape
        const playing = matched.order.filter((p) => !sitting.has(p));
        if (matched.courts.some((c, i) => pk(...c.team1) !== pk(playing[4 * i]!, playing[4 * i + 3]!))) tally.fallback++;
        // F2's witness: would counting DISTINCT repeated partnerships (0, 1, 2) have picked another shape on some court?
        const occ = new Map<string, number>();
        for (const [a, b] of history) occ.set(pk(a, b), (occ.get(pk(a, b)) ?? 0) + 1);
        if (history.length !== occ.size) tally.twiceMet++;
        const distinctPick = (q: string[]): string => {
          const [p1, p2, p3, p4] = q as [string, string, string, string];
          const shapes: [Pair, Pair][] = [[[p1, p4], [p2, p3]], [[p1, p3], [p2, p4]], [[p1, p2], [p3, p4]]];
          const cost = ([x, y]: [Pair, Pair]): number => (occ.has(pk(...x)) ? 1 : 0) + (occ.has(pk(...y)) ? 1 : 0);
          let best = shapes[0]!;
          for (const sh of shapes) if (cost(sh) < cost(best)) best = sh;
          return canonCourt(best[0], best[1]);
        };
        if (matched.courts.some((c, i) => distinctPick(playing.slice(4 * i, 4 * i + 4)) !== canonCourt(c.team1, c.team2))) countsDiffer.push(k);
      }
      if (split && !round1) {
        // I1 witnesses: would the wrong field have picked other sitters, or another order?
        if (rows.some((r) => r.rotation !== r.byes)) tally.rotationDiffers++;
        if (matched !== null) {
          const byByes = referenceMexicanoSeating({ places: matched.order, rotation: new Map(rows.map((r) => [r.playerId, r.byes])), courts: courtCount, history });
          if ([...byByes.sitters].sort().join(",") !== [...matched.sitters].sort().join(",")) tally.sitterFieldMatters++;
        }
        const orderBy = (field: "byes" | "rotation"): string => JSON.stringify(referenceOrder(rows.map((r) => ({ id: r.playerId, pointsWon: r.pointsWon, pointsConceded: r.pointsConceded, matchesWon: r.matchesWon, gamesPlayed: r.gamesPlayed, byes: r[field] })), credit));
        if (orderBy("byes") !== orderBy("rotation")) tally.creditFieldMatters++;
      }
      tally.rounds++;
      if (got.byes.length > 0) tally.withSitters++;
      if (shared.length > 0) tally.withShared++;
      if (got.matches.length > 1) tally.multiCourt++;
    }
    expect(tally.rounds).toBe(400);
    expect(tally.round1Seeded, "M1 round-1 cases").toBe(40);
    expect(tally.rotationDiffers, "I1: rounds holding a row whose rotation ≠ byes").toBeGreaterThan(0);
    expect(tally.sitterFieldMatters, "I1: rounds where sitting by byes would pick other sitters").toBeGreaterThan(0);
    expect(tally.creditFieldMatters, "I1: rounds where crediting on rotation would give another order").toBeGreaterThan(0);
    expect(tally.withSitters, "B6 cases with sitters").toBeGreaterThan(0);
    expect(tally.withShared, "L6 cases with a shared place").toBeGreaterThan(0);
    expect(tally.splitReported, "X-MX-4 cases with a reported split").toBeGreaterThan(0);
    expect(tally.fallback, "M4 cases taking a fallback shape").toBeGreaterThan(0);
    expect(tally.multiCourt, "M2 cases with more than one court").toBeGreaterThan(0);
    expect(tally.twiceMet, "rounds whose history holds a pair partnered 2+ times").toBeGreaterThan(0);
    // F2: where occurrences and distinct partnerships pick different shapes, the model (occurrences) and the engine agree —
    // cases 7 and 81 are the two Task 3 found
    expect(countsDiffer, "rounds where the two counts pick different shapes").toEqual(expect.arrayContaining([7, 81]));
    expect(disagreements.join("\n")).toBe("");
  }, 300_000);
});
