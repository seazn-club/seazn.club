// Model 1 (design §6.6): americano rotation coverage, checked against the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §4, RB7-A1–A6, A5a (ruling 325), A10, A12, E1–E4, E8, E14; §12 edge table).
// Every expected value is derived by hand beside it. The schedules below are LITERALS (a whist base round developed
// by hand), never the engine's output (R9). The engine is judged by tools/matrix/__tests__/reference-americano.test.ts.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  EXACT_WHIST_SIZES_RB7,
  RotationRefused,
  courtsUsed,
  fullLength,
  isExact,
  minPartnerRepeats,
  noRepeatBar,
  rotationVerdict,
  type Pair,
  type RefRound,
} from "./americano-rotation.ts";

const id = (i: number | string): string => `p${i}`;
/** One table as the rulebook writes it: a+b v c+d. */
const table = (a: number | string, b: number | string, c: number | string, d: number | string): { team1: Pair; team2: Pair } => ({ team1: [id(a), id(b)], team2: [id(c), id(d)] });

/** 8 players: Z7 ∪ {∞}, base round ∞+0 v 1+3, 2+6 v 4+5, developed mod 7 (a whist base round, hand-checked: ∞ partners
 *  each point once as 0 develops; the finite partner differences are {1,3} → ±2, {2,6} → ±3 (6 − 2 = 4 ≡ −3),
 *  {4,5} → ±1, each class once, so every pair partners exactly once over the 7 developed rounds; RB7-A2). */
function whist8(rounds = 7): RefRound[] {
  const base = [["inf", 0, 1, 3], [2, 6, 4, 5]] as const;
  const out: RefRound[] = [];
  for (let t = 0; t < rounds; t++) {
    const mv = (x: number | "inf"): string => (x === "inf" ? "inf" : String((x + t) % 7));
    out.push({ matches: base.map(([a, b, c, d]) => table(mv(a), mv(b), mv(c), mv(d))), byes: [] });
  }
  return out;
}
/** 9 players: Z3 × Z3 (x = 3a + b), base round 1+2 v 3+6, 4+8 v 5+7 with 0 sitting, developed by the 9 translations
 *  (Z9 has no whist base round, Z3×Z3 does; _INDEX W7 "found false" 8). Each translate sits a different point: each
 *  player sits exactly once (RB7-A3). */
function whist9(): RefRound[] {
  const add = (x: number, t: number): number => ((Math.floor(x / 3) + Math.floor(t / 3)) % 3) * 3 + ((x % 3) + (t % 3)) % 3;
  const base = [[1, 2, 3, 6], [4, 8, 5, 7]] as const;
  const out: RefRound[] = [];
  for (let t = 0; t < 9; t++) out.push({ matches: base.map(([a, b, c, d]) => table(add(a, t), add(b, t), add(c, t), add(d, t))), byes: [id(add(0, t))] });
  return out;
}

describe("RB7-E1 E2 E3 E8 E14 model 1: the empty and degenerate cases first (R13)", () => {
  it("RB7-E1 rotationVerdict(0, 1, []) refuses by name: no empty schedule is ever a verdict", () => {
    expect(() => rotationVerdict(0, 1, [])).toThrow(RotationRefused);
    expect(() => rotationVerdict(0, 1, [])).toThrow(/americano_needs_four/);
  });
  it("RB7-E2 E3 E8 E14 1–3 players, 0 courts, 0 rounds and 33 players each refuse with their own reason", () => {
    const cases: [number, number, RefRound[], string][] = [
      [3, 1, whist8(1), "americano_needs_four"], // E2: n < 4
      [8, 0, whist8(1), "americano_needs_court"], // E3: c = 0
      [8, 1.5, whist8(1), "americano_needs_court"], // E3: a court count is an integer
      [8, 2, [], "no_rounds"], // E8: R = 0
      [33, 8, whist8(1), "americano_field_cap"], // E14: more than 32 (A11)
    ];
    for (const [n, c, r, reason] of cases) expect(() => rotationVerdict(n, c, r), `${n}/${c}/${r.length}`).toThrow(reason);
    expect(cases.length, "refusals checked").toBe(5);
  });
});

describe("RB7-A1 A3 A10 E4 model 1: courts used, the exact case and its length", () => {
  it("RB7-A1 E4 c* = min(c, ⌊n/4⌋)", () => {
    expect(courtsUsed(8, 2)).toBe(2);
    expect(courtsUsed(8, 5)).toBe(2); // more courts than fours: ⌊8/4⌋ = 2
    expect(courtsUsed(12, 2)).toBe(2); // E4: fewer courts than fours, c* = c
    expect(courtsUsed(7, 3)).toBe(1);
  });
  it("RB7-A10 the exact sizes are 4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24, and exact needs c ≥ ⌊n/4⌋ (E4)", () => {
    expect([...EXACT_WHIST_SIZES_RB7]).toEqual([4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24]);
    expect(isExact(8, 2)).toBe(true);
    expect(isExact(8, 1)).toBe(false); // E4: c < ⌊n/4⌋ → A5
    expect(isExact(12, 2)).toBe(false); // §12: 12 players, 2 courts
    expect(isExact(6, 1)).toBe(false); // 6 ≢ 0, 1 (mod 4)
    expect(isExact(25, 6)).toBe(false); // 25 ≡ 1 (mod 4) but outside A10's table → A5 (A5: "any n outside RB7-A10's table")
  });
  it("RB7-A3 A4 full length: n − 1 rounds when n ≡ 0, n rounds when n ≡ 1 (mod 4); the A4 worked rounds", () => {
    // A4: n=4: 3, n=5: 5, n=8: 7, n=9: 9, n=12: 11, n=13: 13, n=16: 15, n=17: 17
    const A4: [number, number][] = [[4, 3], [5, 5], [8, 7], [9, 9], [12, 11], [13, 13], [16, 15], [17, 17]];
    for (const [n, R] of A4) expect(fullLength(n), `n=${n}`).toBe(R);
    expect(fullLength(6)).toBeNull(); // no exact length off 0, 1 (mod 4)
    expect(A4.length).toBe(8);
  });
});

describe("RB7-A2 A3 A6 model 1: the exact case is whist, and every prefix is repeat-free", () => {
  it("RB7-A2 n = 4, one court, 3 rounds: whist, 6 pairs (A4: n=4 → 3 rounds, 6 pairs = 4·3/2)", () => {
    const rounds: RefRound[] = [{ matches: [table(1, 2, 3, 4)], byes: [] }, { matches: [table(1, 3, 2, 4)], byes: [] }, { matches: [table(1, 4, 2, 3)], byes: [] }];
    const v = rotationVerdict(4, 1, rounds);
    expect(v).toMatchObject({ legal: true, exact: true, whist: true, partnerPairs: 6, repeats: 0, meetsBar: true, noRepeatBar: 3, problems: [] });
  });
  it("§12 8 players, 2 courts, 7 rounds: 28/28 pairs, each exactly once, 0 byes (A3: 8·7/2 = 28; per round 2c* = 4 pairs × 7)", () => {
    const v = rotationVerdict(8, 2, whist8());
    expect(v).toMatchObject({ legal: true, exact: true, whist: true, partnerPairs: 28, repeats: 0, meetsBar: true, noRepeatBar: 7 });
  });
  it("§12 8 players, 2 courts, 5 rounds: 20 distinct pairs, 0 repeats (A6: a prefix of a whist schedule; 4 pairs × 5)", () => {
    const v = rotationVerdict(8, 2, whist8(5));
    expect(v).toMatchObject({ legal: true, exact: true, whist: null, partnerPairs: 20, repeats: 0, meetsBar: true });
  });
  it("§12 9 players, 2 courts, 9 rounds: 36/36 pairs (A3: 9·8/2; (n−1)/2 = 4 pairs × 9), each player sits exactly once", () => {
    const rounds = whist9();
    const v = rotationVerdict(9, 2, rounds);
    expect(v).toMatchObject({ legal: true, exact: true, whist: true, partnerPairs: 36, repeats: 0, meetsBar: true, noRepeatBar: 9 });
    const sat = new Map<string, number>();
    for (const r of rounds) for (const b of r.byes) sat.set(b, (sat.get(b) ?? 0) + 1);
    expect(sat.size).toBe(9);
    expect([...sat.values()].every((x) => x === 1)).toBe(true);
  });
  it("RB7-A2 the opposition half: every pair partners exactly once but one round's courts are regrouped, so oppositions are off — not whist (review I2)", () => {
    // Round 1 keeps its four partnerships (∞+0, 1+3, 2+6, 4+5) but plays ∞+0 v 2+6 and 1+3 v 4+5 instead of
    // ∞+0 v 1+3 and 2+6 v 4+5: partners stay once each (28 pairs, 0 repeats); ∞–1 now opposes once and ∞–2 three times.
    const rounds = whist8();
    const r1 = rounds[0]!;
    const [m1, m2] = r1.matches as [{ team1: Pair; team2: Pair }, { team1: Pair; team2: Pair }];
    const regrouped: RefRound = { matches: [{ team1: m1.team1, team2: m2.team1 }, { team1: m1.team2, team2: m2.team2 }], byes: [] };
    const v = rotationVerdict(8, 2, [regrouped, ...rounds.slice(1)]);
    expect(v).toMatchObject({ legal: true, exact: true, partnerPairs: 28, repeats: 0, meetsBar: true, whist: false });
  });
  it("RB7-A2 the whist test is not vacuous: a full-length 8-player schedule that repeats one partnership is not whist", () => {
    const rounds = whist8();
    // round 7 replaced by round 1 again: 4 repeated partnerships, 4 pairs never met
    const bad = [...rounds.slice(0, 6), rounds[0]!];
    const v = rotationVerdict(8, 2, bad);
    expect(v).toMatchObject({ legal: true, exact: true, whist: false, partnerPairs: 24, repeats: 4, meetsBar: false });
  });
});

describe("RB7-A5 A5a E4 model 1: the ruling-325 bar off the exact case", () => {
  it("§12 12 players, 2 courts: c < ⌊n/4⌋ = 3, the fewest-repeats path, and a bar of 11 = min(⌊12·11/(4·2)⌋ = 16, 11)", () => {
    expect(isExact(12, 2)).toBe(false);
    expect(noRepeatBar(12, 2)).toBe(11);
  });
  it("§12 10 players, 2 courts, 9 rounds: bar min(⌊90/8⌋ = 11, 9) = 9, so 9 rounds owe zero repeats (A5 bound max(0, 36 − 45) = 0 agrees)", () => {
    expect(noRepeatBar(10, 2)).toBe(9);
  });
  it("RB7-A5a the bar without the cap would exceed n − 1: n = 6, c = 1 → min(⌊30/4⌋ = 7, 5) = 5; n = 7, c = 1 → min(10, 6) = 6", () => {
    expect(noRepeatBar(6, 1)).toBe(5);
    expect(noRepeatBar(7, 1)).toBe(6);
    expect(noRepeatBar(32, 1)).toBe(31); // ⌊32·31/4⌋ = 248, capped at 31
  });
  it("RB7-A5a the n − 1 cap gives the bar on these cells (the first term ties or exceeds it under c*): n = 32, c = 8 is not in A10 → min(⌊992/32⌋ = 31, 31) = 31; n = 30, c = 7 → min(⌊870/28⌋ = 31, 29) = 29; n = 11, c = 2 → min(⌊110/8⌋ = 13, 10) = 10", () => {
    expect(noRepeatBar(32, 8)).toBe(31);
    expect(noRepeatBar(30, 7)).toBe(29);
    expect(noRepeatBar(11, 2)).toBe(10);
    expect(noRepeatBar(6, 1)).toBe(5);
  });
  it("RB7-A5a a repeat inside the bar is a miss; the same repeat past the bar is not judged by the bar", () => {
    // n = 6, c = 1: bar 5. Round 2 repeats round 1's partnerships → miss.
    const r = (a: number, b: number, c: number, d: number, byes: number[]): RefRound => ({ matches: [table(a, b, c, d)], byes: byes.map(id) });
    const early = [r(1, 2, 3, 4, [5, 6]), r(1, 2, 5, 6, [3, 4])];
    expect(rotationVerdict(6, 1, early)).toMatchObject({ legal: true, exact: false, repeats: 1, meetsBar: false, noRepeatBar: 5 });
    // the literal zero-repeat 6/1/6 below, with round 6 swapped for a repeat: rounds 1–5 are repeat-free, round 6 is past the bar
    const late = [...SIX_ONE_SIX.slice(0, 5), r(2, 3, 4, 5, [0, 1])];
    expect(rotationVerdict(6, 1, late)).toMatchObject({ legal: true, repeats: 2, meetsBar: true });
  });
});

/** A zero-repeat 6/1/6 (hand search, printed in the Task 3 report): sitters {0,1},{2,3},{4,5} twice over. */
const SIX_ONE_SIX: RefRound[] = [
  [[2, 3], [4, 5], [0, 1]], [[0, 4], [1, 5], [2, 3]], [[0, 2], [1, 3], [4, 5]],
  [[2, 4], [3, 5], [0, 1]], [[0, 5], [1, 4], [2, 3]], [[0, 3], [1, 2], [4, 5]],
].map(([t1, t2, by]) => ({ matches: [table(t1![0]!, t1![1]!, t2![0]!, t2![1]!)], byes: by!.map(id) }));

describe("RB7-A5 B2 model 1: the brute force (n ≤ 9) derives the achieved minimum", () => {
  it("§12 6 players, 1 court, 6 rounds: bound max(0, 12 − 15) = 0, and 0 is achieved (the literal witness), so the minimum is 0", () => {
    const v = rotationVerdict(6, 1, SIX_ONE_SIX);
    expect(v).toMatchObject({ legal: true, repeats: 0, partnerPairs: 12 });
    expect(minPartnerRepeats({ players: ["a", "b", "c", "d", "e", "f"], courts: 1, rounds: 6 })).toBe(0);
  });
  it("RB7-A5 the brute force finds a forced repeat: 5 players, 1 court, 6 rounds → 12 partnerships over 10 pairs, so at least 2 (A5 bound max(0, 12 − 10) = 2), and 2 is reached", () => {
    expect(minPartnerRepeats({ players: ["a", "b", "c", "d", "e"], courts: 1, rounds: 6 })).toBe(2);
  });
  it("RB7-A5a the bar is achievable on every non-exact (n ≤ 9, c ≤ ⌊n/4⌋) cell: the brute force reaches 0 repeats at R = bar (so the bar never over-asks)", () => {
    let checked = 0;
    for (let n = 4; n <= 9; n++) {
      for (let c = 1; c <= Math.floor(n / 4); c++) {
        if (isExact(n, c)) continue;
        const players = Array.from({ length: n }, (_, i) => `q${i}`);
        expect(minPartnerRepeats({ players, courts: c, rounds: noRepeatBar(n, c) }), `${n}/${c}`).toBe(0);
        checked++;
      }
    }
    // non-exact cells n = 4…9: (6,1), (7,1), (8,1), (9,1) — 4 and 5 (c = 1), 8 and 9 (c = 2) are exact
    expect(checked).toBe(4);
  });
  it("RB7-A12 the brute force counts history: two players who partnered before, with 4 players and 1 round left, must not partner again when another split exists", () => {
    // history: a+b partnered. One round of 4: a+c v b+d or a+d v b+c avoid it → 0.
    expect(minPartnerRepeats({ players: ["a", "b", "c", "d"], courts: 1, rounds: 1, history: [["a", "b"]] })).toBe(0);
    // every split of 4 repeats when all 6 pairs met: 2 repeats per round
    const all: Pair[] = [["a", "b"], ["a", "c"], ["a", "d"], ["b", "c"], ["b", "d"], ["c", "d"]];
    expect(minPartnerRepeats({ players: ["a", "b", "c", "d"], courts: 1, rounds: 1, history: all })).toBe(2);
  });
  it("RB7-A5 the brute force refuses n > 9 and the empty field by name (its scope is the brief's n ≤ 9)", () => {
    expect(() => minPartnerRepeats({ players: Array.from({ length: 10 }, (_, i) => `x${i}`), courts: 2, rounds: 1 })).toThrow(/brute_force_scope/);
    expect(() => minPartnerRepeats({ players: [], courts: 1, rounds: 1 })).toThrow(/americano_needs_four/);
  });
});

describe("RB7-A1 model 1: legality", () => {
  it("RB7-A1 a round seating too few courts, a player twice, a stranger or a wrong bye count is illegal, each named", () => {
    const ok = whist8(1)[0]!;
    const twice: RefRound = { matches: [table(1, 2, 3, 4), table(1, 5, 6, "inf")], byes: [] };
    const fewCourts: RefRound = { matches: [ok.matches[0]!], byes: ok.matches[1]!.team1.concat(ok.matches[1]!.team2) };
    const v1 = rotationVerdict(8, 2, [ok, twice]);
    expect(v1.legal).toBe(false);
    expect(v1.problems.join("|")).toMatch(/round 2: .*twice/);
    const v2 = rotationVerdict(8, 2, [fewCourts]);
    expect(v2.legal).toBe(false);
    expect(v2.problems.join("|")).toMatch(/round 1: 1 courts seated, 2 owed/);
    const stranger: RefRound = { matches: ok.matches, byes: [] };
    const v3 = rotationVerdict(8, 2, [ok, { ...stranger, matches: [ok.matches[0]!, table(2, 6, 4, "zz")] }]);
    expect(v3.legal).toBe(false);
    expect(v3.problems.join("|")).toMatch(/round 2: .*field/);
  });
});

describe("model 1's boundary: packages/reference imports neither @seazn/engine/scheduling nor @seazn/engine/competition (R8; the plan's agent rule)", () => {
  const PKG = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const FORBIDDEN = ["@seazn/engine/" + "scheduling", "@seazn/engine/" + "competition"];
  /** Every module specifier a TS source names: after `from`, after a bare `import`, inside `import(…)` and `require(…)`. */
  const specifiers = (src: string): string[] => [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'`]([^"'`]+)["'`]/g)].map((m) => m[1]!);
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (f === "node_modules") return [];
      return statSync(p).isDirectory() ? walk(p) : /\.[cm]?[jt]sx?$/.test(f) ? [p] : [];
    });
  it("the detector sees each import shape (a guard nothing kills is not tested)", () => {
    // the keywords are spliced so this file's own text names no import for a source scanner (workspace-wiring) to judge
    const [IMP, FROM] = ["im" + "port", "fr" + "om"];
    for (const shape of [`${IMP} { x } ${FROM} "${FORBIDDEN[0]}";`, `export * ${FROM} '${FORBIDDEN[1]}'`, `await ${IMP}("${FORBIDDEN[0]}")`, `${IMP} "${FORBIDDEN[1]}";`]) {
      expect(specifiers(shape).some((s) => FORBIDDEN.includes(s)), shape).toBe(true);
    }
  });
  /** Files that named a forbidden subpath before W7a, each with its reason. Nothing else may. */
  const PREDATES_W7A: Readonly<Record<string, string>> = {
    "src/families/swiss-legality.test.ts": "W3's swiss differential test imports the engine's pairRound to judge it (a test, not the oracle; Task 3 report)",
    "test/boundary-gate.test.ts": "the boundary gate's own refused-import fixtures, written as strings",
  };
  it("every source and test file under packages/reference (src and test) names neither subpath, but for the two that predate W7a", () => {
    const files = [...walk(join(PKG, "src")), ...walk(join(PKG, "test"))];
    const rel = (f: string): string => f.slice(PKG.length + 1).split("\\").join("/");
    const hits = files.flatMap((f) => specifiers(readFileSync(f, "utf8")).filter((s) => FORBIDDEN.some((x) => s === x || s.startsWith(`${x}/`))).map((s) => `${rel(f)}: ${s}`));
    expect(files.length, "files scanned").toBeGreaterThan(10);
    for (const f of ["americano-rotation", "americano-byes", "americano-order", "mexicano-seating"]) {
      expect(files.filter((x) => x.includes(`/families/${f}.`)).length, `${f} and its test are in the scan`).toBe(2);
    }
    expect(hits.filter((h) => !(h.split(":")[0]! in PREDATES_W7A))).toEqual([]);
    for (const f of Object.keys(PREDATES_W7A)) expect(files.map(rel), `${f} still exists (else drop it from the list)`).toContain(f);
  });
});
