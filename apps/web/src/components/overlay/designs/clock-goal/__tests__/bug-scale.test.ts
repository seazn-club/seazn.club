// The clock-and-goal design's SIZE TOKEN guard (owner rulings 2026-12-04: demo variant C, the scorebug at 85 % of its earlier footprint, the clock cell
// redrawn on one line; then the LED-scoreboard photo: the names SMALL, the score numbers BIG and bold, about two to one). `bug-scale.ts` holds the one
// token (`BUG_SCALE`), the earlier sizes it scales (`BUG_BASE_PX`) and the digit's own size; `clock-goal.css` carries the numbers the browser draws. This
// test reads the sheet and holds EVERY scaled declaration to `scaled(base)`, so a retune (change `BUG_SCALE`) or a stray edit names the declaration that
// no longer follows the token - and it holds what the scale must NOT touch: the 30 px floor, the names' base, the clock cell's own text, the digit's room
// (4 px of ink above and below, worked from the face's own metrics) and the score cell's width (the digits' tabular advance and a pad each side).
//
// Expected values come from the token and the earlier sizes the token scales, and from the FACE (`_font-measure.ts`: `OS/2`, `hhea`, `GSUB` tnum), never
// from the sheet being checked; the 40 px name is the owner's own pick. Every figure reports how many it checked, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { FIT_FLOOR } from "../../cricket/fit";
import { BUG_BASE_PX, BUG_BODY_H, BUG_RULE_H, BUG_SCALE, BUG_TOP, CLOCK_PAD_X, DIGIT_PX, LOCKUP_H, NAME_MIN_PX, NAME_PX, SCORE_W, SIDE_H, STRIP_MIN_H, scaled } from "../bug-scale";
import { DIGIT_GAP_MIN, DIGIT_PAD_X } from "../../shared/digit-fit";
import { DIGIT_TO_NAME_MIN, GAP_SKEW_MAX, faceOfWeight, inkGaps, lineHeightPx } from "../../shared/__tests__/_digit-ink";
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

/** The face the bug's score is drawn in, from the sheet's own `font-weight` (700: the bug has no 800 digit). */
const scoreFace = () => faceOfWeight(valueOf(".cg-score", "font-weight"));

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
      // The score cell is at least the scaled earlier width and as wide as its two digits need (the digit test below holds the second).
      [".cg-score width", pxOf(".cg-score", "width"), SCORE_W],
      [".cg-score height", pxOf(".cg-score", "height"), s(BUG_BASE_PX.scoreH)],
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

  it("the names and the digit keep the owner's ratio: names at the floor-bound 40, the digit the largest the side row's 4 px ink room allows", () => {
    expect(NAME_PX, "the owner's pick (the photo: names about half the numbers' height)").toBe(40);
    expect(pxOf(".cg-code", "font-size")).toBe(NAME_PX);
    // The largest size whose capitals keep 4 px above and below in the score cell, found by scanning the face's own ink - never by the token's formula.
    const cellH = pxOf(".cg-score", "height");
    expect(cellH, "premise: the score cell is a side row tall").toBe(SIDE_H);
    let largest = 0;
    for (let size = 1; size <= 200; size++) {
      const g = inkGaps(scoreFace(), size, lineHeightPx(valueOf(".cg-score", "line-height"), size), cellH);
      if (Math.min(g.above, g.below) >= DIGIT_GAP_MIN - 1e-6) largest = size;
    }
    expect(DIGIT_PX, `the score digit: the largest the ${cellH} px cell holds with ${DIGIT_GAP_MIN} px each side`).toBe(largest);
    expect(DIGIT_PX / NAME_PX, "the digit is about twice the name (the name about half its height)").toBeGreaterThanOrEqual(DIGIT_TO_NAME_MIN);
    expect(DIGIT_PX, "bigger than the earlier 72").toBeGreaterThan(BUG_BASE_PX.digit);
    expect(NAME_PX, "and the names ARE smaller than the earlier ones").toBeLessThan(BUG_BASE_PX.name);
    expect(pxOf(".cg-score", "font-size")).toBe(DIGIT_PX);
  });

  it("the digit's ink has at least 4 px above and below it in the score cell and sits in the middle (the face's metrics, the sheet's own line-height)", () => {
    const cellH = pxOf(".cg-score", "height");
    const g = inkGaps(scoreFace(), DIGIT_PX, lineHeightPx(valueOf(".cg-score", "line-height"), DIGIT_PX), cellH);
    expect(g.above, "room above the ink").toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
    expect(g.below, "room below the ink (the baseline's side, where an untrimmed line runs out first)").toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
    expect(Math.abs(g.above - g.below), "centred in the cell (within the baseline snap)").toBeLessThanOrEqual(GAP_SKEW_MAX);
  });

  it("the score cell is as wide as two digits (the tabular advance the page sets them at) and a pad each side, and no wider than the larger of that and the scaled earlier width", () => {
    const width = pxOf(".cg-score", "width");
    const ink = 2 * scoreFace().tabularDigitWidth(DIGIT_PX);
    expect(ink + 2 * DIGIT_PAD_X, `two digits at ${DIGIT_PX} px = ${ink.toFixed(1)} px in a ${width} px cell`).toBeLessThanOrEqual(width + 1e-6);
    expect(width, "no wider than it must be").toBeLessThanOrEqual(Math.max(scaled(BUG_BASE_PX.scoreW), Math.ceil(ink) + 2 * DIGIT_PAD_X));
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
