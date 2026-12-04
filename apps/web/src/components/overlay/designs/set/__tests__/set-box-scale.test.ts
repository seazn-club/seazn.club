// The set design's SIZE TOKENS guard (owner ruling 2026-12-04: the compact scorebug, demo variant C "no header strip" - every text exactly 30 px, a full name up
// to 12 characters, two thin rows). `box-scale.ts` and `shared/compact.ts` hold the tokens; `set.css` carries the numbers the browser draws. This test reads the sheet
// and holds EVERY declaration that follows a token to it, so a retune or a stray edit names the declaration that no longer follows - and it holds what must stay put:
// the 30 px on every text, the digits' room (4 px of ink above and below, worked from the face's own metrics) and the cells' width (the digits' tabular advance and a
// pad each side).
//
// Expected values come from the owner's ruling (30), the token files and the FACE (`_font-measure.ts`: `OS/2`, `hhea`, `GSUB` tnum), never from the sheet being checked.
// Every figure reports how many it checked, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { DIGIT_GAP_MIN, DIGIT_PAD_X } from "../../shared/digit-fit";
import { GAP_SKEW_MAX, faceOfWeight, inkGaps, lineHeightPx } from "../../shared/__tests__/_digit-ink";
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../../shared/compact";
import { BAR_COL, BOX_DIV_H, BOX_ROW_H, BOX_RULE_H, DIGIT_PX, HEAD_MAX, LOCKUP_H, NAME_MAX, NAME_PX, PTS_W, SET_W, SV_SVG, SV_W, WON_W } from "../box-scale";
import { BOX_H, SLAB_H, STACK_H, TOSS_H } from "../set-design";
import { pxOf, tokenPx, valueOf } from "./_set-css";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9) and the owner's ruling 2026-12-04: every scorebug text exactly this

/** `a b c d` / `a b` shorthand in px -> its numbers (a missing or non-px part is a named premise, never a silent 0). */
function pxList(selector: string, prop: string): number[] {
  const v = valueOf(selector, prop);
  if (v === undefined) throw new Error(`premise: ${selector} { ${prop} } is declared in set.css`);
  return v.split(/\s+/).map((part) => {
    const m = /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(part);
    if (m === null) throw new Error(`premise: ${selector} { ${prop} } is px (got ${v})`);
    return Number(m[1]);
  });
}

describe("the sheet follows the size tokens", () => {
  it("premise: the tokens are the owner's: 30 px text, the smallest row that holds it (31), a 3 px rule, a 2 px divider, a 38 strip", () => {
    expect(TEXT_PX, "the owner's one size").toBe(TEXT_FLOOR_PX);
    expect(NAME_PX).toBe(TEXT_PX);
    expect(DIGIT_PX).toBe(TEXT_PX);
    expect(BOX_ROW_H).toBe(ROW_PX);
    expect(BOX_ROW_H, "the demo's row, re-derived from the face by `minCellPx`").toBe(31);
    expect(BOX_RULE_H).toBe(RULE_PX);
    expect(BOX_RULE_H).toBe(3);
    expect(BOX_DIV_H).toBe(DIVIDER_PX);
    expect(BOX_DIV_H).toBe(2);
    expect(LOCKUP_H, "the strip holds a 30 px line with 4 px above and below").toBe(STRIP_PX);
    expect(STRIP_PX).toBe(TEXT_FLOOR_PX + 2 * 4);
    expect(BOX_H, "the box: rule + two rows + the divider").toBe(3 + 2 * 31 + 2);
  });

  it("every declaration that follows a token is the token (counted)", () => {
    const rows: [what: string, actual: number, expected: number][] = [
      ["--st-sv-w", tokenPx("--st-sv-w"), SV_W],
      ["--st-bar-col", tokenPx("--st-bar-col"), BAR_COL],
      ["--st-name-max", tokenPx("--st-name-max"), NAME_MAX],
      // The three digit cells are as wide as their digits need (the digits test below holds that they fit).
      ["--st-set-w", tokenPx("--st-set-w"), SET_W],
      ["--st-won-w", tokenPx("--st-won-w"), WON_W],
      ["--st-pts-w", tokenPx("--st-pts-w"), PTS_W],
      ["--st-head-max", tokenPx("--st-head-max"), HEAD_MAX],
      ["--st-row-h", tokenPx("--st-row-h"), BOX_ROW_H],
      ["--st-div-h", tokenPx("--st-div-h"), BOX_DIV_H],
      [".st-box border-top", Number(/^(\d+(?:\.\d+)?)px solid /.exec(valueOf(".st-box", "border-top") ?? "")?.[1]), BOX_RULE_H],
      [".st-sv svg width", pxOf(".st-sv svg", "width"), SV_SVG],
      [".st-sv svg height", pxOf(".st-sv svg", "height"), SV_SVG],
      [".st-bar width", pxOf(".st-bar", "width"), BAR_COL],
      [".st-nm font-size", pxOf(".st-nm", "font-size"), NAME_PX],
      [".st-nm padding-left", pxList(".st-nm", "padding")[3]!, 3],
      [".st-nm padding-right", pxList(".st-nm", "padding")[1]!, 12],
      [".st-nm letter-spacing", pxOf(".st-nm", "letter-spacing"), 1],
      [".st-c font-size", pxOf(".st-c", "font-size"), DIGIT_PX],
      [".st-head font-size", pxOf(".st-head", "font-size"), TEXT_PX],
      [".st-tab font-size", pxOf(".st-tab", "font-size"), TEXT_PX],
      [".st-lockup-slot height", pxOf(".st-lockup-slot", "height"), LOCKUP_H],
      [".ovl-lockup height", pxOf(".st-lockup-slot .ovl-lockup", "height"), LOCKUP_H],
      // The mono and the logo are the lockup's height less 3 px above and below.
      [".ovl-lockup-mono width", pxOf(".st-lockup-slot .ovl-lockup-mono", "width"), LOCKUP_H - 6],
      [".ovl-lockup-mono height", pxOf(".st-lockup-slot .ovl-lockup-mono", "height"), LOCKUP_H - 6],
      [".ovl-lockup-mono line-height", pxOf(".st-lockup-slot .ovl-lockup-mono", "line-height"), LOCKUP_H - 6],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length, "anti-vacuity: the table ran").toBeGreaterThan(20);
    // The divider is the away row's top border, drawn from the same token the rows' height adds (not a number of its own).
    expect(valueOf(".st-row--away", "border-top"), "the divider reads --st-div-h").toMatch(/^var\(--st-div-h\) solid #/);
    expect(valueOf(".st-row--away", "height"), "the away row is a row plus the divider").toBe("calc(var(--st-row-h) + var(--st-div-h))");
    expect(valueOf(".st-grid", "grid-template-rows"), "the grid's second track holds the away row").toBe("var(--st-row-h) calc(var(--st-row-h) + var(--st-div-h))");
  });

  it("the stack's stored anchors are the tokens' heights: the bottom corner, the slab and toss slots (counted)", () => {
    const stack = BOX_RULE_H + 2 * BOX_ROW_H + BOX_DIV_H + LOCKUP_H;
    expect(STACK_H).toBe(stack);
    expect(stack, "the box and its lockup").toBe(105);
    const gapBelow = 6; // SLAB_GAP: a slab and the toss card rise six off the stack's free edge
    const rows: [string, number, number][] = [
      [".st--bottom .st-stack top", pxOf(".st--bottom .st-stack", "top"), 1080 - 36 - stack],
      [".st--top .st-moment-slot top", pxOf(".st--top .st-moment-slot", "top"), 36 + stack + gapBelow],
      [".st--bottom .st-moment-slot top", pxOf(".st--bottom .st-moment-slot", "top"), 1080 - 36 - stack - gapBelow - SLAB_H],
      [".st--top .st-toss top", pxOf(".st--top .st-toss", "top"), 36 + stack + gapBelow],
      [".st--bottom .st-toss top", pxOf(".st--bottom .st-toss", "top"), 1080 - 36 - stack - gapBelow - TOSS_H],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length).toBe(5);
  });

  it("EVERY text the box draws is exactly 30 px - the names, the digits in every cell, the sets won, the orange cell, the tab (no Fit, no exemption; counted)", () => {
    let checked = 0;
    for (const selector of [".st-nm", ".st-c", ".st-head", ".st-tab"]) {
      expect(pxOf(selector, "font-size"), `${selector}: the owner's 30`).toBe(TEXT_FLOOR_PX);
      checked++;
    }
    // The cell modifiers inherit the base cell's size unless one declares its own: none may.
    for (const selector of [".st-c--won", ".st-c--live", ".st-c--points", ".st-c--w", ".st-c--d", ".st-c--open", ".st-head--tall", ".st-head--second", ".st-tab-w"]) {
      expect(valueOf(selector, "font-size"), `${selector}: inherits the 30, declares none of its own`).toBeUndefined();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(13);
    expect(valueOf(".st-nm", "text-overflow"), "a name is never cut with an ellipsis").not.toBe("ellipsis");
    expect(valueOf(".st-nm", "font-size")).not.toMatch(/--cx-fit/);
  });

  it("every text's ink has at least 4 px above and below it in its cell, and sits in the middle (the face's metrics, the sheet's own line-height; counted)", () => {
    let checked = 0;
    const vars = { "--st-row-h": BOX_ROW_H };
    // Each text cell: the sheet's own selector, the weight it is set in (a modifier without one inherits the base cell's), the height of the cell the line stands in.
    for (const [what, selector, base, cell] of [
      ["name", ".st-nm", ".st-nm", BOX_ROW_H],
      ["sets won", ".st-c--won", ".st-c", BOX_ROW_H],
      ["finished set", ".st-c", ".st-c", BOX_ROW_H],
      ["tennis games", ".st-c--live", ".st-c", BOX_ROW_H],
      ["live points", ".st-c--points", ".st-c", BOX_ROW_H],
      ["unit / timer", ".st-head", ".st-head", BOX_ROW_H],
      ["tie-break word", ".st-tab-w", ".st-tab", BOX_ROW_H],
    ] as const) {
      const weight = valueOf(selector, "font-weight") ?? valueOf(base, "font-weight");
      const lh = lineHeightPx(valueOf(selector, "line-height") ?? valueOf(base, "line-height"), TEXT_FLOOR_PX, vars);
      const g = inkGaps(faceOfWeight(weight), TEXT_FLOOR_PX, lh, cell);
      expect(g.above, `${what}: room above the ink`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(g.below, `${what}: room below the ink (the baseline's side, where an untrimmed line runs out first)`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(Math.abs(g.above - g.below), `${what}: centred in the row (within the baseline snap)`).toBeLessThanOrEqual(GAP_SKEW_MAX);
      checked++;
    }
    expect(checked).toBe(7);
    // The single-line orange cell stands over BOTH rows: its line is trimmed the same way in the taller cell.
    const tall = 2 * BOX_ROW_H + BOX_DIV_H;
    const g = inkGaps(faceOfWeight(valueOf(".st-head", "font-weight")), TEXT_FLOOR_PX, tokenPx("--st-row-h") * 2 + BOX_DIV_H - 0.1 * TEXT_FLOOR_PX, tall);
    expect(Math.min(g.above, g.below), "the tall cell's line").toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
    expect(valueOf(".st-head--tall", "line-height"), "the tall cell trims its own line").toBe("calc(var(--st-row-h) * 2 + var(--st-div-h) - 0.1em)");
  });

  it("every digit cell is as wide as its digits (the tabular advance the page sets them at) and a pad each side: 2 finished figures, 2 sets won, 3 live points (counted)", () => {
    let checked = 0;
    for (const [what, selector, digits, width] of [
      ["finished set", ".st-c", 2, tokenPx("--st-set-w")],
      ["sets won", ".st-c--won", 2, tokenPx("--st-won-w")],
      ["live points", ".st-c--points", 3, tokenPx("--st-pts-w")],
    ] as const) {
      const weight = valueOf(selector, "font-weight") ?? valueOf(".st-c", "font-weight");
      const ink = digits * faceOfWeight(weight).tabularDigitWidth(DIGIT_PX);
      expect(ink + 2 * DIGIT_PAD_X, `${what}: ${digits} digits (weight ${weight}) at ${DIGIT_PX} px = ${ink.toFixed(1)} px in a ${width} px cell`).toBeLessThanOrEqual(width + 1e-6);
      // Not wider than it must be: a cell that grew past its digits' need is a stray edit.
      expect(width, `${what}: no wider than its digits need`).toBeLessThanOrEqual(Math.ceil(ink) + 2 * DIGIT_PAD_X);
      checked++;
    }
    expect(checked).toBe(3);
    expect(valueOf(".st-c--points", "font-weight"), "the live points are the 800 the cell is sized from").toBe("800");
  });

  it("the name column holds the 12 widest capitals of the face with the name's padding: the owner's longest whole name never clips (counted)", () => {
    const caps = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝŒŠŽÐÞ/.-'"];
    const width = (c: string): number => barlowBold.width(c, NAME_PX, pxOf(".st-nm", "letter-spacing"));
    const widest = caps.reduce((best, c) => (width(c) > width(best) ? c : best), "A");
    const [, right, , left] = pxList(".st-nm", "padding");
    const need = 12 * width(widest) + left! + right!;
    expect(need, `12 x ${widest} (${(12 * width(widest)).toFixed(0)} px) and the padding fit ${NAME_MAX}`).toBeLessThanOrEqual(NAME_MAX);
    expect(NAME_MAX - need, "...and the cap is not a lot looser than that").toBeLessThan(40);
    expect(caps.length, "anti-vacuity: the charset ran").toBeGreaterThan(60);
    expect(barlowBold.missing(widest), "the face has the glyph").toEqual([]);
  });
});
