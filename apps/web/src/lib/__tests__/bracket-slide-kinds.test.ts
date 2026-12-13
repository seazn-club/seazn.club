// Which stages earn a bracket slide, and whether their stored shape lays out (G-audit). Ported from the old board's rotation suite
// (hall TV slideshow, Task 8): the rule is the slide builder's, so it keeps its own test where the rule now lives.
import { describe, expect, it } from "vitest";
import { BRACKET_SLIDE_KINDS, bracketSlideLaysOut } from "../bracket-slide-kinds";

const ref = (id: string, round_no: number, seq_in_round: number) => ({ id, round_no, seq_in_round });

describe("bracketSlideLaysOut (G-audit)", () => {
  const se = [ref("a", 1, 1), ref("b", 1, 2), ref("c", 2, 1)];
  // 4-team DE persisted numbering: WB 1-2, LB 5-6, GF 9.
  const de = [ref("w1", 1, 1), ref("w2", 1, 2), ref("wf", 2, 1), ref("l1", 5, 1), ref("lf", 6, 1), ref("gf", 9, 1)];

  it("knockout needs the two-sided layout; DE needs the two-lane layout, and each refuses the other's rows", () => {
    expect(bracketSlideLaysOut("knockout", se)).toBe(true);
    expect(bracketSlideLaysOut("knockout", de)).toBe(false);
    expect(bracketSlideLaysOut("double_elim", de)).toBe(true);
    expect(bracketSlideLaysOut("double_elim", se)).toBe(false);
  });

  it("a stepladder always lays out, and the kind set is exactly the four shapes", () => {
    expect(bracketSlideLaysOut("stepladder", [ref("r", 1, 1)])).toBe(true);
    expect(bracketSlideLaysOut("stepladder", [])).toBe(true);
    expect([...BRACKET_SLIDE_KINDS].sort()).toEqual(["double_elim", "knockout", "page_playoff", "stepladder"]);
  });

  it("page_playoff needs the four-slot shape", () => {
    const pp = [ref("a", 1, 1), ref("b", 1, 2), ref("c", 2, 1), ref("d", 3, 1)];
    expect(bracketSlideLaysOut("page_playoff", pp)).toBe(true);
    expect(bracketSlideLaysOut("page_playoff", pp.slice(1))).toBe(false);
  });

  it("no stored rows lay out for the shapes that need rows (the empty case answers no, never a default yes)", () => {
    for (const kind of ["knockout", "double_elim", "page_playoff"]) expect(bracketSlideLaysOut(kind, []), kind).toBe(false);
  });
});
