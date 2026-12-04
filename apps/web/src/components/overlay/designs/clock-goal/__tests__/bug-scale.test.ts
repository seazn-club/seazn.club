// The clock-and-goal design's SIZE TOKEN guard (owner ruling 2026-12-04, demo variant C: the scorebug at 85 % of its earlier footprint, the
// names smaller, the score digit NOT scaled, the clock cell redrawn on one line). `bug-scale.ts` holds the one token (`BUG_SCALE`) and the
// earlier sizes it scales (`BUG_BASE_PX`); `clock-goal.css` carries the numbers the browser draws. This test reads the sheet and holds EVERY
// scaled declaration to `scaled(base)`, so a retune (change `BUG_SCALE`) or a stray edit names the declaration that no longer follows the
// token - and it holds what the scale must NOT touch: the digit, the 30 px floor, the names' base, the clock cell's own text.
//
// Expected values come from the token and the earlier sizes the token scales (never from the sheet being checked); the digit and floor
// figures are the owner's own rulings. Every figure reports how many it checked, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { FIT_FLOOR } from "../../cricket/fit";
import { BUG_BASE_PX, BUG_BODY_H, BUG_RULE_H, BUG_SCALE, BUG_TOP, CLOCK_PAD_X, DIGIT_PX, LOCKUP_H, NAME_MIN_PX, NAME_PX, SIDE_H, STRIP_MIN_H, scaled } from "../bug-scale";
import { barlowBold } from "./_font-measure";
import { pxOf, valueOf } from "./_clock-goal-css";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9): no overlay text below 30 px at 1920x1080

/** `a b c d` / `a b` shorthand in px -> its numbers (a missing or non-px part is a named premise, never a silent 0). */
function pxList(selector: string, prop: string): number[] {
  const v = valueOf(selector, prop);
  if (v === undefined) throw new Error(`premise: ${selector} { ${prop} } is declared in clock-goal.css`);
  return v.split(/\s+/).map((part) => {
    const m = /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(part);
    if (m === null) throw new Error(`premise: ${selector} { ${prop} } is px (got ${v})`);
    return Number(m[1]);
  });
}
/** A tracking, to a tenth of a pixel. */
const tenth = (n: number): number => Math.round(n * 10) / 10;

describe("the sheet follows the size token", () => {
  it("premise: the token is a real shrink, the heights are the token's, the lockup lands on the floor-bound strip", () => {
    expect(BUG_SCALE).toBeGreaterThan(0);
    expect(BUG_SCALE).toBeLessThan(1);
    expect(BUG_RULE_H).toBe(scaled(BUG_BASE_PX.rule));
    expect(BUG_RULE_H + BUG_BODY_H, "the bug is rule + body, the scaled earlier 96").toBe(scaled(BUG_BASE_PX.rule + BUG_BASE_PX.body));
    expect(SIDE_H).toBe(scaled(BUG_BASE_PX.side));
    expect(SIDE_H, "a side's row sits inside the body").toBeLessThanOrEqual(BUG_BODY_H);
    expect(LOCKUP_H, "the lockup tightens only as far as its 30 px line allows").toBe(Math.max(scaled(BUG_BASE_PX.lockup), STRIP_MIN_H));
    expect(STRIP_MIN_H, "a 30 px line with 4 px above and below").toBe(TEXT_FLOOR_PX + 2 * 4);
    expect(BUG_TOP, "the bug's anchor does not move").toBe(36);
  });

  it("every scaled declaration is scaled(base) (counted)", () => {
    const s = (px: number): number => scaled(px);
    const rows: [what: string, actual: number, expected: number][] = [
      [".cg-top top", pxOf(".cg-top", "top"), BUG_TOP],
      [".cg-bug border-top", Number(/^(\d+(?:\.\d+)?)px solid /.exec(valueOf(".cg-bug", "border-top") ?? "")?.[1]), BUG_RULE_H],
      [".cg-bug height", pxOf(".cg-bug", "height"), BUG_RULE_H + BUG_BODY_H],
      [".cg-bug padding-left", pxOf(".cg-bug", "padding-left"), s(BUG_BASE_PX.padLeft)],
      [".cg-side height", pxOf(".cg-side", "height"), SIDE_H],
      [".cg-bar width", pxOf(".cg-bar", "width"), s(BUG_BASE_PX.barW)],
      [".cg-bar height", pxOf(".cg-bar", "height"), s(BUG_BASE_PX.barH)],
      [".cg-bar margin-right", pxOf(".cg-bar", "margin-right"), s(BUG_BASE_PX.barMargin)],
      [".cg-code min-width", pxOf(".cg-code", "min-width"), s(BUG_BASE_PX.codeMinW)],
      [".cg-code font-size", pxOf(".cg-code", "font-size"), NAME_PX],
      [".cg-code line-height", pxOf(".cg-code", "line-height"), SIDE_H],
      [".cg-code letter-spacing", pxOf(".cg-code", "letter-spacing"), tenth((BUG_BASE_PX.nameSpacing * NAME_PX) / BUG_BASE_PX.name)],
      [".cg-score width", pxOf(".cg-score", "width"), s(BUG_BASE_PX.scoreW)],
      [".cg-score height", pxOf(".cg-score", "height"), s(BUG_BASE_PX.scoreH)],
      [".cg-score line-height", pxOf(".cg-score", "line-height"), s(BUG_BASE_PX.scoreH)],
      [".cg-score margin right", pxList(".cg-score", "margin")[1]!, s(BUG_BASE_PX.scoreMarginR)],
      [".cg-score margin left", pxList(".cg-score", "margin")[3]!, s(BUG_BASE_PX.scoreMarginL)],
      [".cg-clock height", pxOf(".cg-clock", "height"), SIDE_H],
      [".cg-clock margin-left", pxOf(".cg-clock", "margin-left"), s(BUG_BASE_PX.clockMarginL)],
      [".cg-clock padding (sides)", pxList(".cg-clock", "padding")[1]!, CLOCK_PAD_X],
      [".cg-lockup-slot height", pxOf(".cg-lockup-slot", "height"), LOCKUP_H],
      [".ovl-lockup height", pxOf(".cg-lockup-slot .ovl-lockup", "height"), LOCKUP_H],
      [".ovl-lockup gap", pxOf(".cg-lockup-slot .ovl-lockup", "gap"), s(BUG_BASE_PX.lockupGap)],
      [".ovl-lockup padding left", pxList(".cg-lockup-slot .ovl-lockup", "padding")[3]!, s(BUG_BASE_PX.lockupPadL)],
      [".ovl-lockup padding right", pxList(".cg-lockup-slot .ovl-lockup", "padding")[1]!, s(BUG_BASE_PX.lockupPadR)],
      // The mono and the logo are the lockup's height less 3 px above and below (the earlier 36 in 42 was 3 + 36 + 3).
      [".ovl-lockup-mono width", pxOf(".cg-lockup-slot .ovl-lockup-mono", "width"), LOCKUP_H - 6],
      [".ovl-lockup-mono height", pxOf(".cg-lockup-slot .ovl-lockup-mono", "height"), LOCKUP_H - 6],
      [".ovl-lockup-mono line-height", pxOf(".cg-lockup-slot .ovl-lockup-mono", "line-height"), LOCKUP_H - 6],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length, "anti-vacuity: the table ran").toBeGreaterThan(25);
  });

  it("the score digit is NOT scaled: 72 px in a score cell the row now closes round, and its glyph sits inside with room (the face's own cap height)", () => {
    expect(DIGIT_PX, "the owner's ruling: the number keeps its size").toBe(72);
    expect(pxOf(".cg-score", "font-size")).toBe(DIGIT_PX);
    expect(DIGIT_PX / SIDE_H, "the digit fills more of its row than before").toBeGreaterThan(BUG_BASE_PX.digit / BUG_BASE_PX.side);
    const glyph = barlowBold.capHeight(DIGIT_PX);
    expect(glyph).toBeGreaterThan(0);
    expect(glyph, `${glyph.toFixed(1)} px of glyph in a ${SIDE_H} px cell leaves at least 4 px each side`).toBeLessThanOrEqual(SIDE_H - 8);
    // Two digits, the widest a score gets in these sports' own scale of play, fit the cell's width with the same room.
    const widest = Math.max(...["00", "11", "22", "33", "44", "55", "66", "77", "88", "99"].map((d) => barlowBold.width(d, DIGIT_PX, 0)));
    expect(widest, "two digits fit the score cell").toBeLessThanOrEqual(pxOf(".cg-score", "width") - 8);
  });

  it("the 30 px floor holds: the clock cell keeps its text sizes, the lockup its 30 px line, a name's base its fit floor (counted)", () => {
    let checked = 0;
    for (const [selector, size] of [
      [".cg-clock b", 48],
      [".cg-clock small", 30],
      [".cg-clock--word b", 60],
      [".cg-clock--status b", 30],
    ] as const) {
      expect(pxOf(selector, "font-size"), `${selector}: the cell's own text is not scaled`).toBe(size);
      checked++;
    }
    // WHY the cell is one line: the stacked reading and period (48 + 30) are taller than a side row, so a retune that makes the row tall enough
    // again must revisit this, and a cell stacked in a row too short for it is named here.
    const stacked = pxOf(".cg-clock b", "line-height") + pxOf(".cg-clock small", "line-height");
    expect(stacked, "premise: stacked, the reading and the period no longer fit a side row").toBeGreaterThan(SIDE_H);
    expect(valueOf(".cg-clock", "flex-direction"), "so the cell draws them on one line").toBe("row");
    expect(pxOf(".cg-lockup-slot .ovl-lockup-label", "font-size")).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(pxOf(".cg-lockup-slot .ovl-lockup-name", "font-size")).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(LOCKUP_H, "the lockup strip holds its 30 px line with room").toBeGreaterThanOrEqual(TEXT_FLOOR_PX + 8);
    expect(NAME_PX, "a name's base").toBeGreaterThanOrEqual(NAME_MIN_PX);
    expect(NAME_PX * FIT_FLOOR, "its fit floor is still the text floor").toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(NAME_PX, "and the names ARE smaller than before").toBeLessThan(BUG_BASE_PX.name);
    expect(checked).toBe(4);
  });
});
