// W4 app-A Task 4 (gap K3; X-RB-1): a knockout line's role key, against the ENGINE's own bracket (`generateSingleElim`
// declares the shape — pre-flight R9), stored the way the app stores it (engine-bracket-rows.ts). The expected roles
// come from the engine's flags and winner feeds (`isFinal`, `thirdPlace`, each line's path to the final), never from the
// key function under test.
//
// single-sport: none — a bracket's shape reads no sport field.
import { describe, expect, it } from "vitest";
import {
  BracketHasNoFinalError,
  UnknownDoubleElimLineError,
  bracketRoleKey,
  doubleElimLane,
  doubleElimLaneFinals,
  doubleElimRoleKey,
  finalRoundOf,
  type BracketRoleRow,
} from "@/lib/bracket-role";
import { generate } from "@/server/usecases/stages/generators";
import { expectedDeRoles } from "./double-elim-roles";
import { engineBracketRows } from "./engine-bracket-rows";

describe("W4 T4 finalRoundOf and bracketRoleKey (X-RB-1)", () => {
  it("the empty case first: a bracket with no line has no final, and says so by name", () => {
    expect(() => finalRoundOf([])).toThrow(BracketHasNoFinalError);
    // A third-place line alone is no final either: it is told apart by its key, not its round.
    expect(() => finalRoundOf([{ pool_id: null, round_no: 3, seq_in_round: 2, ext_key: "se-3p" }])).toThrow(BracketHasNoFinalError);
  });

  // R16: a third-place match exists only with two semi-finals (n >= 4); the engine 4.0.0 refuses one below that.
  const CASES: { n: number; thirdPlace: boolean }[] = [
    { n: 2, thirdPlace: false },
    { n: 3, thirdPlace: false },
    { n: 8, thirdPlace: true },
    { n: 9, thirdPlace: true },
    { n: 16, thirdPlace: true },
    { n: 8, thirdPlace: false },
  ];

  it("at 2, 3, 8, 9 and 16 entrants: the final is 0:1, the semi-finals feeding its home and away seats 1:1 and 1:2, the third place 3p, every line's depth its distance from the final, and no two lines share a key", () => {
    let brackets = 0;
    let lines = 0;
    let semis = 0;
    let thirds = 0;
    for (const { n, thirdPlace } of CASES) {
      const rows = engineBracketRows(n, thirdPlace);
      const finalRound = finalRoundOf(rows);
      const final = rows.find((r) => r.isFinal)!;
      expect(finalRound, `n=${n}: the final's round is the one counted back from`).toBe(final.round_no);
      const keys = new Set<string>();
      for (const r of rows) {
        const key = bracketRoleKey(r, finalRound);
        keys.add(key);
        lines++;
        if (r.thirdPlace) {
          expect(key, `n=${n}: the third place`).toBe(":3p");
          thirds++;
          continue;
        }
        expect(key.split(":")[1], `n=${n} ${r.ext_key}: depth = the engine's distance to the final`).toBe(String(r.path.length));
      }
      expect(bracketRoleKey(final, finalRound), `n=${n}: the final`).toBe(":0:1");
      if (n > 2) {
        expect(bracketRoleKey(rows.find((r) => r.path === "H")!, finalRound), `n=${n}: home semi`).toBe(":1:1");
        expect(bracketRoleKey(rows.find((r) => r.path === "A")!, finalRound), `n=${n}: away semi`).toBe(":1:2");
        semis += 2;
      }
      expect(rows.filter((r) => r.thirdPlace).length, `n=${n}: a third place exactly when asked for`).toBe(thirdPlace ? 1 : 0);
      expect(keys.size, `n=${n}: every line has its own role`).toBe(rows.length);
      brackets++;
    }
    // 1 + 3 + 8 + 16 + 16 + 7 lines (with 3p at 8, 9, 16).
    expect([brackets, lines, semis, thirds], "anti-vacuity: brackets, lines, semi-finals, third places checked").toEqual([6, 51, 10, 3]);
  });

  it("the roles survive a size change: by role the final of 8 is the final of 9 and of 16, where by round it is a semi-final", () => {
    const roleOfPath = (n: number) => {
      const rows = engineBracketRows(n, true);
      const fr = finalRoundOf(rows);
      return new Map(rows.filter((r) => r.path.length <= 1 || r.thirdPlace).map((r) => [r.path, { key: bracketRoleKey(r, fr), round: r.round_no }]));
    };
    const [eight, nine, sixteen] = [roleOfPath(8), roleOfPath(9), roleOfPath(16)];
    // The defect K3 names: the final's round_no moves with the size (8 → round 3; 9 and 16 → round 4).
    expect([eight.get("")!.round, nine.get("")!.round, sixteen.get("")!.round], "premise").toEqual([3, 4, 4]);
    let checked = 0;
    for (const path of ["", "H", "A", "3p"]) {
      expect(nine.get(path)!.key, `9: ${path || "final"}`).toBe(eight.get(path)!.key);
      expect(sixteen.get(path)!.key, `16: ${path || "final"}`).toBe(eight.get(path)!.key);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a pool's bracket keys carry the pool, so two pools' finals never meet", () => {
    const key = (pool: string) => {
      const rows = engineBracketRows(4, false, pool);
      return bracketRoleKey(rows.find((r) => r.isFinal)!, finalRoundOf(rows));
    };
    expect([key("pool-a"), key("pool-b")]).toEqual(["pool-a:0:1", "pool-b:0:1"]);
  });
});

// W6 app PR A Task 8 (carried 2): a double elimination's role is its LANE, how many rounds before THAT lane's own final it sits, and its
// game number (RB6-P1, P2); the grand final and the reset are fixed. Rows are the app's own stored numbering (`generate` through
// `bracketToGen`); the expected role is a TEST-LOCAL function of the stored `ext_key` alone (`wb-r{r}-i{i}`, `lb-r{r}-i{i}`), never of
// `round_no`, `seq_in_round` or the key function under test. single-sport: none - a bracket's shape reads no sport field.
const deRows = (n: number, bracketReset = false, pool: string | null = null): BracketRoleRow[] =>
  generate("double_elim", { bracketReset }, Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, seed: i + 1 })) as never, new Map()).map((g) => ({
    pool_id: pool,
    round_no: g.roundNo,
    seq_in_round: g.seqInRound,
    ext_key: g.extKey,
  }));

const roleOf = (rows: readonly BracketRoleRow[], extKey: string) => {
  const finals = doubleElimLaneFinals(rows);
  return doubleElimRoleKey(rows.find((r) => r.ext_key === extKey)!, finals);
};

describe("W6 double elimination role keys (Rebuild carries by lane role)", () => {
  it("X-RB-2 W6 the empty case first: no rows have no lane finals, and a line outside the four names is refused by name", () => {
    expect(doubleElimLaneFinals([])).toEqual({ WB: null, LB: null });
    for (const bad of ["3p", "se-r0-i0", "wb-x", "", null]) {
      expect(() => doubleElimLane(bad), `ext_key ${String(bad)}`).toThrow(UnknownDoubleElimLineError);
    }
    expect([doubleElimLane("wb-r0-i0"), doubleElimLane("lb-r1-i0"), doubleElimLane("gf"), doubleElimLane("gf-reset")]).toEqual(["WB", "LB", "GF", "RESET"]);
  });

  it("X-RB-2 W6 the winners' final of a field of 4 and of 8 is the same role, and so is the losers' final", () => {
    const [four, eight] = [deRows(4), deRows(8)];
    // premise: the lanes' own finals are in different rounds at the two sizes, so a key by round_no would differ.
    expect(four.find((r) => r.ext_key === "wb-r1-i0")!.round_no, "premise: WB final round at 4").not.toBe(eight.find((r) => r.ext_key === "wb-r2-i0")!.round_no);
    expect(roleOf(four, "wb-r1-i0")).toBe(":WB:0:1");
    expect(roleOf(eight, "wb-r2-i0")).toBe(":WB:0:1");
    expect(roleOf(four, "lb-r1-i0")).toBe(":LB:0:1");
    expect(roleOf(eight, "lb-r3-i0")).toBe(":LB:0:1");
  });

  it("X-RB-2 W6 the grand final and the reset are fixed roles that differ", () => {
    const rows = deRows(8, true);
    expect(rows.some((r) => r.ext_key === "gf-reset"), "premise: the reset is generated").toBe(true);
    expect([roleOf(rows, "gf"), roleOf(rows, "gf-reset")]).toEqual([":gf", ":gf-reset"]);
    expect(roleOf(deRows(5, true), "gf"), "at another size the grand final is the same role").toBe(":gf");
  });

  it("X-RB-2 W6 a winners' line and a losers' line at the same distance from their own finals and the same game differ, and the pool is in the key", () => {
    const wb = { pool_id: null, round_no: 4, seq_in_round: 1, ext_key: "wb-r3-i0" };
    const lb = { pool_id: null, round_no: 4, seq_in_round: 1, ext_key: "lb-r3-i0" };
    const finals = { WB: 5, LB: 5 };
    expect(doubleElimRoleKey(wb, finals)).not.toBe(doubleElimRoleKey(lb, finals));
    expect(doubleElimRoleKey({ ...wb, pool_id: "p1" }, finals)).toBe("p1:WB:1:1");
  });

  it("X-RB-2 W6 every size from 2 to 16 gives every line its own role, and each role is the one RB6-P2 names", () => {
    for (const reset of [false, true]) {
      let sizes = 0;
      let lines = 0;
      for (let n = 2; n <= 16; n++) {
        const rows = deRows(n, reset);
        const want = expectedDeRoles(rows);
        const finals = doubleElimLaneFinals(rows);
        const keys = new Set(rows.map((r) => doubleElimRoleKey(r, finals)));
        expect(keys.size, `n=${n} reset=${reset}: one role per line`).toBe(rows.length);
        for (const r of rows) {
          expect(doubleElimRoleKey(r, finals), `n=${n} ${r.ext_key}`).toBe(want.get(r.ext_key!));
          lines++;
        }
        sizes++;
      }
      expect([sizes, lines > 0], `reset=${reset}: sizes checked`).toEqual([15, true]);
    }
  });

  it("X-RB-2 W6 a key asked for a lane that has no final, and a foreign line read for the finals, are refused by name", () => {
    const wb = { pool_id: null, round_no: 1, seq_in_round: 1, ext_key: "wb-r0-i0" };
    // Finals read off other rows (stale): the row's own lane has none. Never a guessed number.
    expect(() => doubleElimRoleKey(wb, { WB: null, LB: 3 })).toThrow(UnknownDoubleElimLineError);
    expect(doubleElimRoleKey(wb, { WB: 1, LB: null }), "positive pair: the same row with its lane's final is keyed").toBe(":WB:0:1");
    // A line that is not a double elimination's, among real ones, refuses the whole read.
    const foreign = { pool_id: null, round_no: 2, seq_in_round: 1, ext_key: "se-3p" };
    expect(() => doubleElimLaneFinals([wb, foreign])).toThrow(UnknownDoubleElimLineError);
    expect(() => doubleElimLaneFinals([foreign])).toThrow(UnknownDoubleElimLineError);
    expect(doubleElimLaneFinals([wb]), "positive pair: the real line alone reads").toEqual({ WB: 1, LB: null });
  });

  it("X-RB-2 W6 n=3: the losers' bracket is two lines, the final is lb-r1-i0, and the two roles differ", () => {
    const rows = deRows(3);
    expect(rows.filter((r) => r.ext_key!.startsWith("lb-")).map((r) => r.ext_key).sort(), "premise: the smallest frame").toEqual(["lb-r0-i0", "lb-r1-i0"]);
    const finals = doubleElimLaneFinals(rows);
    expect(finals.LB, "the LB final round is lb-r1-i0's").toBe(rows.find((r) => r.ext_key === "lb-r1-i0")!.round_no);
    expect([roleOf(rows, "lb-r1-i0"), roleOf(rows, "lb-r0-i0")]).toEqual([":LB:0:1", ":LB:1:1"]);
  });
});
