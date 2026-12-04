// The compact scorebug's shared tokens: every number is the owner's ruling (2026-12-04: every scorebug text exactly 30 px) or the face's own, never a
// number typed beside the code under test. The row is checked against the font FILE by working out where the ink sits in it, in both weights, with
// the names' capitals too.
import { describe, expect, it } from "vitest";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { DIGIT_GAP_MIN } from "../digit-fit";
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../compact";
import { faceOfWeight, inkGaps } from "./_digit-ink";

describe("the compact scorebug's tokens", () => {
  it("every text is the owner's 30 px, and the row is the smallest that keeps 4 px of ink above and below it in every weight and for the capitals", () => {
    expect(TEXT_PX, "the owner's ruling: all scorebug text exactly 30 px").toBe(30);
    const lineHeight = (cell: number): number => cell - 0.1 * TEXT_PX;
    const roomIn = (cell: number): number => {
      const digits = (["700", "800"] as const).map((w) => {
        const g = inkGaps(faceOfWeight(w), TEXT_PX, lineHeight(cell), cell);
        return Math.min(g.above, g.below);
      });
      // A name's capitals: 700 over the baseline, nothing under it (`capHeight`), set in the same trimmed line.
      const ascent = Math.round(barlowBold.ascent(TEXT_PX));
      const descent = Math.round(barlowBold.descent(TEXT_PX));
      const baseline = (lineHeight(cell) - (ascent + descent)) / 2 + ascent;
      const caps = Math.min(Math.floor(baseline + 1e-9) - barlowBold.capHeight(TEXT_PX), cell - Math.ceil(baseline - 1e-9));
      return Math.min(...digits, caps);
    };
    expect(roomIn(ROW_PX), `a ${ROW_PX} px row`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
    let smaller = 0;
    for (let cell = Math.ceil((TEXT_PX * 700) / 1000); cell < ROW_PX; cell++) {
      expect(roomIn(cell), `a ${cell} px row is too small`).toBeLessThan(DIGIT_GAP_MIN - 1e-6);
      smaller++;
    }
    expect(smaller, "anti-vacuity: smaller rows were tried").toBeGreaterThan(5);
    expect(ROW_PX, "the demo's row, re-derived from the face").toBe(31);
  });

  it("the rule, the divider and the strip are the demo's, and a strip holds its 30 px line with 4 px each side", () => {
    expect(RULE_PX).toBe(3);
    expect(DIVIDER_PX).toBe(2);
    expect(STRIP_PX).toBe(TEXT_PX + 8);
    expect(STRIP_PX).toBe(38);
  });
});
