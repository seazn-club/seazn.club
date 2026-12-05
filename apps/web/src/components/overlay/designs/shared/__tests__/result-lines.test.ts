// Groups 1-2 G6 (R59 c) — the Result headline's FIT ladder. `resultLines` is pure: the measuring predicate is injected, so a test passes a
// CHARACTER BUDGET (a line fits iff it is no longer than the budget). The budgets and the sentences are this file's inputs; every expected
// line is the ladder's own rule from the ruling (rung 1: the sentence and its method on one line; rung 2: the method on a second line, names
// whole; rung 3: the box labels in the sentence, method still on line 2; a regulation result never takes a second line).
import { describe, expect, it } from "vitest";
import { RESULT_RUNGS, resultLines, type ResultParts } from "../result-lines";

const win = (who: string) => `${who} WIN 2 – 1`;
const parts = (over: Partial<ResultParts> = {}): ResultParts => ({ sentence: win, winner: "HARBOUR HAWKS", winnerShort: "HAR", method: "AFTER EXTRA TIME", ...over });
const budget = (n: number) => (text: string) => text.length <= n;

describe("resultLines — the measured ladder (R59 c)", () => {
  it("rung 1: a short sentence and its method sit on ONE line", () => {
    const named = win("HARBOUR HAWKS");
    const out = resultLines(parts(), budget(200));
    expect(out).toEqual({ rung: 1, lines: [`${named} AFTER EXTRA TIME`] });
  });

  it("rung 2: the one-line form is too long but the sentence fits -> the method drops to a SECOND line, names whole", () => {
    const named = win("HARBOUR HAWKS");
    const oneLine = `${named} AFTER EXTRA TIME`;
    const out = resultLines(parts(), budget(oneLine.length - 1));
    expect(out).toEqual({ rung: 2, lines: [named, "AFTER EXTRA TIME"] });
  });

  it("rung 3: the names do not fit -> the BOX LABELS replace them, the method stays on line 2", () => {
    const out = resultLines(parts({ winner: "ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II", winnerShort: "RWU" }), budget(30));
    expect(out).toEqual({ rung: 3, lines: [win("RWU"), "AFTER EXTRA TIME"] });
  });

  it("a REGULATION result has no method: it is rung 1, or rung 3 (the codes) when the names do not fit - never a second line, never rung 2", () => {
    const fits = resultLines(parts({ method: null }), budget(200));
    expect(fits).toEqual({ rung: 1, lines: [win("HARBOUR HAWKS")] });
    const long = parts({ method: null, winner: "NORTHERN COUNTIES VOLLEYBALL ACADEMY", winnerShort: "NCV" });
    const cut = resultLines(long, budget(20));
    expect(cut).toEqual({ rung: 3, lines: [win("NCV")] });
    expect(cut.lines.length).toBe(1);
  });

  it("the ladder is monotone: as the budget shrinks, the rung never goes DOWN, and the three rungs are all reached (anti-vacuity)", () => {
    const p = parts();
    const seen = new Set<number>();
    let last = 0;
    let checked = 0;
    for (let n = 120; n >= 4; n--) {
      const { rung } = resultLines(p, budget(n));
      expect(rung, `budget ${n}`).toBeGreaterThanOrEqual(last);
      last = rung;
      seen.add(rung);
      checked++;
    }
    expect(checked).toBe(117);
    expect([...seen].sort()).toEqual([...RESULT_RUNGS]);
  });

  it("the sentence is the DICTIONARY's: a verb-first locale's word order passes through untouched", () => {
    const out = resultLines(parts({ sentence: (who) => `GANAN ${who} 2 – 1`, method: null }), budget(200));
    expect(out.lines[0]).toBe("GANAN HARBOUR HAWKS 2 – 1");
  });

  it("the same parts and predicate give the same lines (pure)", () => {
    expect(resultLines(parts(), budget(40))).toEqual(resultLines(parts(), budget(40)));
  });
});
