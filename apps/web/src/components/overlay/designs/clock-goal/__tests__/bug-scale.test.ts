// The clock-and-goal design's SIZE TOKEN guard (owner ruling 2026-12-04: the compact scorebug, demo "one bar" - a single thin row, every text exactly 30 px, a full
// name up to 12 characters). `bug-scale.ts` and `shared/compact.ts` hold the tokens; `clock-goal.css` carries the numbers the browser draws. This test reads the
// sheet and holds EVERY declaration that follows a token to it, so a retune or a stray edit names the declaration that no longer follows - and it holds what must
// stay put: the 30 px on every text, the ink's room (4 px above and below, worked from the face's own metrics) and the width of the cells (the digits' tabular
// advance and a pad each side; the 12 widest capitals of the face in a name cell).
//
// Expected values come from the owner's ruling (30), the token files and the FACE (`_font-measure.ts`: `OS/2`, `hhea`, `GSUB` tnum), never from the sheet being
// checked. Every figure reports how many it checked, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { BAND_BOTTOM, BUG_BODY_H, BUG_DIV_W, BUG_RULE_H, BUG_TOP, CLOCK_PAD_X, CLOCK_PX, DIGIT_PX, KIT_BAR_W, LOCKUP_H, NAME_MAX, NAME_PX, SCORE_W, SIDE_H } from "../bug-scale";
import { DIGIT_GAP_MIN, DIGIT_PAD_X } from "../../shared/digit-fit";
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../../shared/compact";
import { GAP_SKEW_MAX, faceOfWeight, inkGaps, lineHeightPx } from "../../shared/__tests__/_digit-ink";
import { barlowBold } from "./_font-measure";
import { pxOf, valueOf } from "./_clock-goal-css";
import { floorViolation } from "../../../__tests__/_text-floor";


const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9) and the owner's ruling 2026-12-04: every scorebug text exactly this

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

describe("the sheet follows the size tokens", () => {
  it("premise: the tokens are the owner's: 30 px text, the smallest row that holds it (31), a 3 px rule, a 2 px divider, a 38 strip", () => {
    expect(TEXT_PX, "the owner's one size").toBe(TEXT_FLOOR_PX);
    expect([NAME_PX, DIGIT_PX, CLOCK_PX]).toEqual([TEXT_PX, TEXT_PX, TEXT_PX]);
    expect(SIDE_H).toBe(ROW_PX);
    expect(BUG_BODY_H).toBe(ROW_PX);
    expect(ROW_PX, "the demo's row, re-derived from the face by `minCellPx`").toBe(31);
    expect(BUG_RULE_H).toBe(RULE_PX);
    expect(BUG_DIV_W).toBe(DIVIDER_PX);
    expect(LOCKUP_H).toBe(STRIP_PX);
    expect(STRIP_PX, "a 30 px line with 4 px above and below").toBe(TEXT_FLOOR_PX + 2 * 4);
    expect(BUG_TOP, "the bug's anchor does not move").toBe(36);
    expect(BAND_BOTTOM, "the bug and its lockup: 36 + 3 + 31 + 38").toBe(108);
  });

  it("every declaration that follows a token is the token (counted)", () => {
    const rows: [what: string, actual: number, expected: number][] = [
      [".cg-top top", pxOf(".cg-top", "top"), BUG_TOP],
      [".cg-bug border-top", Number(/^(\d+(?:\.\d+)?)px solid /.exec(valueOf(".cg-bug", "border-top") ?? "")?.[1]), BUG_RULE_H],
      [".cg-bug height", pxOf(".cg-bug", "height"), BUG_RULE_H + BUG_BODY_H],
      [".cg-side height", pxOf(".cg-side", "height"), SIDE_H],
      [".cg-side + .cg-side border-left", Number(/^(\d+(?:\.\d+)?)px solid /.exec(valueOf(".cg-side + .cg-side", "border-left") ?? "")?.[1]), BUG_DIV_W],
      [".cg-bar width", pxOf(".cg-bar", "width"), KIT_BAR_W],
      [".cg-bar height", pxOf(".cg-bar", "height"), SIDE_H],
      [".cg-code max-width", pxOf(".cg-code", "max-width"), NAME_MAX],
      [".cg-code height", pxOf(".cg-code", "height"), SIDE_H],
      [".cg-code font-size", pxOf(".cg-code", "font-size"), NAME_PX],
      [".cg-code letter-spacing", pxOf(".cg-code", "letter-spacing"), 1],
      [".cg-code padding left", pxList(".cg-code", "padding")[3]!, 9],
      [".cg-code padding right", pxList(".cg-code", "padding")[1]!, 12],
      [".cg-score width", pxOf(".cg-score", "width"), SCORE_W],
      [".cg-score height", pxOf(".cg-score", "height"), SIDE_H],
      [".cg-score font-size", pxOf(".cg-score", "font-size"), DIGIT_PX],
      [".cg-clock height", pxOf(".cg-clock", "height"), SIDE_H],
      [".cg-clock padding (sides)", pxList(".cg-clock", "padding")[1]!, CLOCK_PAD_X],
      [".cg-clock gap", pxOf(".cg-clock", "gap"), 12],
      [".cg-lockup-slot height", pxOf(".cg-lockup-slot", "height"), LOCKUP_H],
      [".ovl-lockup height", pxOf(".cg-lockup-slot .ovl-lockup", "height"), LOCKUP_H],
      // The mono and the logo are the lockup's height less 3 px above and below (the earlier 36 in 42 was 3 + 36 + 3).
      [".ovl-lockup-mono width", pxOf(".cg-lockup-slot .ovl-lockup-mono", "width"), LOCKUP_H - 6],
      [".ovl-lockup-mono height", pxOf(".cg-lockup-slot .ovl-lockup-mono", "height"), LOCKUP_H - 6],
      [".ovl-lockup-mono line-height", pxOf(".cg-lockup-slot .ovl-lockup-mono", "line-height"), LOCKUP_H - 6],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length, "anti-vacuity: the table ran").toBeGreaterThan(20);
    // The bug's cells butt: nothing pads the bug's left or the clock cell's left (a stray margin would put a gap in the bar).
    expect(valueOf(".cg-bug", "padding-left"), ".cg-bug padding-left").toBe("0");
    expect(valueOf(".cg-clock", "margin-left"), ".cg-clock margin-left").toBe("0");
  });

  it("EVERY text the bug draws is exactly 30 px - the names, the scores, the reading, the period, every word the cell can show, the lockup's sponsor name (no Fit; counted) - and the lockup's PRESENTED BY label is the one named exception, exactly 20", () => {
    let checked = 0;
    for (const selector of [".cg-code", ".cg-score", ".cg-clock b", ".cg-clock small", ".cg-clock--word b", ".cg-clock--status b", ".cg-lockup-slot .ovl-lockup-name"]) {
      expect(pxOf(selector, "font-size"), `${selector}: the owner's 30`).toBe(TEXT_FLOOR_PX);
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(7);
    expect(floorViolation(".cg-lockup-slot .ovl-lockup-label", pxOf(".cg-lockup-slot .ovl-lockup-label", "font-size")), "the label: the owner's 20 (2026-12-04), exactly").toBeUndefined();
    for (const selector of [".cg-code", ".cg-score", ".cg-clock b", ".cg-clock small"]) expect(valueOf(selector, "font-size"), `${selector}: no Fit variable, a plain px`).not.toMatch(/--cx-fit/);
    expect(valueOf(".cg-code", "text-overflow"), "a name is never cut with an ellipsis").not.toBe("ellipsis");
  });

  it("every text's ink has at least 4 px above and below it in its cell, and sits in the middle (the face's metrics, the sheet's own line-height; counted)", () => {
    let checked = 0;
    for (const [what, selector] of [
      ["name", ".cg-code"],
      ["score", ".cg-score"],
      ["clock reading", ".cg-clock b"],
      ["clock period", ".cg-clock small"],
      ["interval / shoot-out word", ".cg-clock--word b"],
      ["status word", ".cg-clock--status b"],
    ] as const) {
      const size = pxOf(selector, "font-size");
      const lh = lineHeightPx(valueOf(selector, "line-height"), size);
      const raw = inkGaps(faceOfWeight(valueOf(selector, "font-weight") ?? valueOf(".cg-clock b", "font-weight")), size, lh, SIDE_H);
      // WHERE the line box starts: the name and the score are blocks at the top of their cell; the clock cell's texts are flex items, placed by `align-items`. A line
      // trimmed to `row - 0.1em` is centred in the row only when it starts at the row's top: centred in the row it would sit (row - line) / 2 low (a browser showed it:
      // 6 px above, 3 below). So the placement is read off the sheet, never assumed.
      const inClock = selector.startsWith(".cg-clock");
      const align = inClock ? valueOf(".cg-clock", "align-items") : "flex-start";
      const shift = align === "flex-start" ? 0 : align === "center" ? (SIDE_H - lh) / 2 : Number.NaN;
      expect(Number.isNaN(shift), `${what}: the placement (align-items: ${String(align)}) is one the guard reads`).toBe(false);
      const g = { above: raw.above + shift, below: raw.below - shift };
      expect(g.above, `${what}: room above the ink`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(g.below, `${what}: room below the ink (the baseline's side, where an untrimmed line runs out first)`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(Math.abs(g.above - g.below), `${what}: centred in the row (within the baseline snap)`).toBeLessThanOrEqual(GAP_SKEW_MAX);
      checked++;
    }
    expect(checked).toBe(6);
  });

  it("the score cell is as wide as two digits (the tabular advance the page sets them at) and a pad each side, and no wider", () => {
    const face = faceOfWeight(valueOf(".cg-score", "font-weight"));
    const width = pxOf(".cg-score", "width");
    const ink = 2 * face.tabularDigitWidth(DIGIT_PX);
    expect(ink + 2 * DIGIT_PAD_X, `two digits at ${DIGIT_PX} px = ${ink.toFixed(1)} px in a ${width} px cell`).toBeLessThanOrEqual(width + 1e-6);
    expect(width, "no wider than it must be").toBeLessThanOrEqual(Math.ceil(ink) + 2 * DIGIT_PAD_X);
  });

  it("the name cell holds the 12 widest capitals of the face with its padding: the owner's longest whole name never clips (counted)", () => {
    const caps = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝŒŠŽÐÞ/.-'"];
    const spacing = pxOf(".cg-code", "letter-spacing");
    const width = (c: string): number => barlowBold.width(c, NAME_PX, spacing);
    const widest = caps.reduce((best, c) => (width(c) > width(best) ? c : best), "A");
    const [, right, , left] = pxList(".cg-code", "padding");
    const need = 12 * width(widest) + left! + right!;
    expect(need, `12 x ${widest} (${(12 * width(widest)).toFixed(0)} px) and the padding fit ${NAME_MAX}`).toBeLessThanOrEqual(NAME_MAX);
    expect(NAME_MAX - need, "...and the cap is not a lot looser than that").toBeLessThan(40);
    expect(caps.length, "anti-vacuity: the charset ran").toBeGreaterThan(60);
    expect(barlowBold.missing(widest), "the face has the glyph").toEqual([]);
  });

  it("the clock cell is one row of text: the reading and the period side by side (stacked, they would not fit a row)", () => {
    expect(valueOf(".cg-clock", "flex-direction"), "a row").toBe("row");
    expect(2 * TEXT_FLOOR_PX, "premise: two 30 px lines are taller than the row, so the cell cannot stack them").toBeGreaterThan(SIDE_H);
    expect(valueOf(".cg-clock", "white-space"), "never wraps").toBe("nowrap");
  });
});
