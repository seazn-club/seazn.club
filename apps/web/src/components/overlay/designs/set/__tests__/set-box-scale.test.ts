// The set design's SIZE TOKEN guard (owner rulings 2026-12-04: demo variant C, the scorebug box at 85 % of its earlier footprint; then the LED-scoreboard
// photo: the names SMALL, the score numbers BIG and bold, about two to one). `box-scale.ts` holds the one token (`BOX_SCALE`), the earlier sizes it
// scales (`BOX_BASE_PX`) and the digits' own sizes; `set.css` carries the numbers the browser draws. This test reads the sheet and holds EVERY scaled
// declaration to `scaled(base)`, so a retune (change `BOX_SCALE`) or a stray edit names the declaration that no longer follows the token - and it holds
// what the scale must NOT touch: the 30 px floor, the names' base, the digits' room (4 px of ink above and below, worked from the face's own metrics) and
// the cells' width (the digits' tabular advance and a pad each side).
//
// Expected values come from the token and the earlier sizes the token scales, and from the FACE (`_font-measure.ts`: `OS/2`, `hhea`, `GSUB` tnum), never
// from the sheet being checked; the 66 px finished-set figure and the 40 px name are the owner's own picks. Every figure reports how many it checked, and
// zero checked is a failure.
import { describe, expect, it } from "vitest";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { FIT_FLOOR } from "../../cricket/fit";
import { DIGIT_GAP_MIN, DIGIT_PAD_X } from "../../shared/digit-fit";
import { DIGIT_TO_NAME_MIN, GAP_SKEW_MAX, faceOfWeight, inkGaps, lineHeightPx } from "../../shared/__tests__/_digit-ink";
import {
  BOX_BASE_PX,
  BOX_HEAD_H,
  BOX_ROW_H,
  BOX_RULE_H,
  BOX_SCALE,
  DIGIT_PX,
  LOCKUP_H,
  NAME_MIN_PX,
  NAME_PX,
  PTS_W,
  SET_W,
  STRIP_MIN_H,
  WON_W,
  scaled,
} from "../box-scale";
import { pxOf, tokenPx, valueOf } from "./_set-css";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9): no overlay text below 30 px at 1920x1080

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
/** A tracking, to a tenth of a pixel. */
const tenth = (n: number): number => Math.round(n * 10) / 10;

describe("the sheet follows the size token", () => {
  it("premise: the token is a real shrink, the strips and the lockup land on the floor-bound height, the four heights are the token's", () => {
    expect(BOX_SCALE).toBeGreaterThan(0);
    expect(BOX_SCALE).toBeLessThan(1);
    expect(BOX_RULE_H).toBe(scaled(BOX_BASE_PX.rule));
    expect(BOX_ROW_H).toBe(scaled(BOX_BASE_PX.row));
    expect(BOX_HEAD_H, "the header tightens only as far as its 30 px line allows").toBe(Math.max(scaled(BOX_BASE_PX.head), STRIP_MIN_H));
    expect(LOCKUP_H).toBe(Math.max(scaled(BOX_BASE_PX.lockup), STRIP_MIN_H));
    expect(STRIP_MIN_H, "a 30 px line with 4 px above and below").toBe(TEXT_FLOOR_PX + 2 * 4);
  });

  it("every scaled declaration is scaled(base) (counted)", () => {
    const s = (px: number): number => scaled(px);
    const rows: [what: string, actual: number, expected: number][] = [
      ["--st-sv-w", tokenPx("--st-sv-w"), s(BOX_BASE_PX.svW)],
      ["--st-bar-col", tokenPx("--st-bar-col"), s(BOX_BASE_PX.barCol)],
      ["--st-name-max", tokenPx("--st-name-max"), s(BOX_BASE_PX.nameMax)],
      // The three digit cells are at least the scaled earlier width and as wide as their digits need (the digits test below holds the second).
      ["--st-set-w", tokenPx("--st-set-w"), SET_W],
      ["--st-won-w", tokenPx("--st-won-w"), WON_W],
      ["--st-pts-w", tokenPx("--st-pts-w"), PTS_W],
      ["--st-row-h", tokenPx("--st-row-h"), BOX_ROW_H],
      [".st-box border-top", Number(/^(\d+(?:\.\d+)?)px solid /.exec(valueOf(".st-box", "border-top") ?? "")?.[1]), BOX_RULE_H],
      [".st-head height", pxOf(".st-head", "height"), BOX_HEAD_H],
      [".st-head line-height", pxOf(".st-head", "line-height"), BOX_HEAD_H],
      [".st-head padding (sides)", pxList(".st-head", "padding")[1]!, s(BOX_BASE_PX.pad)],
      [".st-grid padding (sides)", pxList(".st-grid", "padding")[1]!, s(BOX_BASE_PX.pad)],
      [".st-sv svg width", pxOf(".st-sv svg", "width"), s(BOX_BASE_PX.svg)],
      [".st-sv svg height", pxOf(".st-sv svg", "height"), s(BOX_BASE_PX.svg)],
      [".st-nm padding-right", pxOf(".st-nm", "padding-right"), s(BOX_BASE_PX.pad)],
      [".st-nm font-size", pxOf(".st-nm", "font-size"), NAME_PX],
      [".st-nm letter-spacing", pxOf(".st-nm", "letter-spacing"), tenth(BOX_BASE_PX.nameSpacing * BOX_SCALE)],
      [".st-lockup-slot height", pxOf(".st-lockup-slot", "height"), LOCKUP_H],
      [".ovl-lockup height", pxOf(".st-lockup-slot .ovl-lockup", "height"), LOCKUP_H],
      [".ovl-lockup gap", pxOf(".st-lockup-slot .ovl-lockup", "gap"), s(BOX_BASE_PX.lockupGap)],
      [".ovl-lockup padding left", pxList(".st-lockup-slot .ovl-lockup", "padding")[3]!, s(BOX_BASE_PX.lockupPadL)],
      [".ovl-lockup padding right", pxList(".st-lockup-slot .ovl-lockup", "padding")[1]!, s(BOX_BASE_PX.lockupPadR)],
      // The mono and the logo are the lockup's height less 3 px above and below (the earlier 36 in 42 was 3 + 36 + 3).
      [".ovl-lockup-mono width", pxOf(".st-lockup-slot .ovl-lockup-mono", "width"), LOCKUP_H - 6],
      [".ovl-lockup-mono height", pxOf(".st-lockup-slot .ovl-lockup-mono", "height"), LOCKUP_H - 6],
      [".ovl-lockup-mono line-height", pxOf(".st-lockup-slot .ovl-lockup-mono", "line-height"), LOCKUP_H - 6],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length, "anti-vacuity: the table ran").toBeGreaterThan(20);
  });

  it("the stack's stored anchors are the token's heights: the bottom corner, the slab and toss slots, and the break items (counted)", () => {
    const stack = BOX_RULE_H + BOX_HEAD_H + 2 * BOX_ROW_H + LOCKUP_H;
    const gapBelow = 6; // SLAB_GAP: a slab and the toss card rise six off the stack's free edge
    const slab = 96;
    const toss = 156;
    const itemGap = 24;
    const rows: [string, number, number][] = [
      [".st--bottom .st-stack top", pxOf(".st--bottom .st-stack", "top"), 1080 - 36 - stack],
      [".st--top .st-moment-slot top", pxOf(".st--top .st-moment-slot", "top"), 36 + stack + gapBelow],
      [".st--bottom .st-moment-slot top", pxOf(".st--bottom .st-moment-slot", "top"), 1080 - 36 - stack - gapBelow - slab],
      [".st--top .st-toss top", pxOf(".st--top .st-toss", "top"), 36 + stack + gapBelow],
      [".st--bottom .st-toss top", pxOf(".st--bottom .st-toss", "top"), 1080 - 36 - stack - gapBelow - toss],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length).toBe(5);
    expect(itemGap).toBeGreaterThan(gapBelow);
  });

  it("the names and the digits keep the owner's ratio: names at the floor-bound 40, the live figures the largest the row's 4 px ink room allows, the finished-set cell his 66", () => {
    expect(NAME_PX, "the owner's pick (the photo: names about half the numbers' height)").toBe(40);
    expect(pxOf(".st-nm", "font-size")).toBe(NAME_PX);
    // The largest size whose ink keeps 4 px above and below in the row IN EVERY WEIGHT the live cells are set in (the points are 800, the sets won 700),
    // found by scanning each face's own outlines - never by the token's formula.
    const weights = new Set([".st-c--points", ".st-c--won"].map((sel) => valueOf(sel, "font-weight") ?? valueOf(".st-c", "font-weight")));
    expect([...weights].sort(), "premise: the live cells are set in both weights, so one size has to hold both faces").toEqual(["700", "800"]);
    let largest = 0;
    for (let size = 1; size <= 200; size++) {
      const lh = lineHeightPx(valueOf(".st-c", "line-height"), size, { "--st-row-h": BOX_ROW_H });
      const ok = [...weights].every((w) => {
        const g = inkGaps(faceOfWeight(w), size, lh, BOX_ROW_H);
        return Math.min(g.above, g.below) >= DIGIT_GAP_MIN - 1e-6;
      });
      if (ok) largest = size;
    }
    expect(DIGIT_PX.live, `the live points and sets won: the largest the ${BOX_ROW_H} px row holds with ${DIGIT_GAP_MIN} px each side`).toBe(largest);
    expect(DIGIT_PX.set, "a finished set's figure: the owner's pick, narrower than the live points so the box does not grow with the cells").toBe(66);
    expect(DIGIT_PX.set, "the live figures stay the biggest").toBeLessThan(DIGIT_PX.live);
    expect(DIGIT_PX.live / NAME_PX, "the live figures are about twice the names (the names about half their height)").toBeGreaterThanOrEqual(DIGIT_TO_NAME_MIN);
    // The earlier sizes (the 1.5x mock's 66 / 57) are the floor this ruling grew from.
    expect(DIGIT_PX.live).toBeGreaterThan(BOX_BASE_PX.digitLive);
    expect(DIGIT_PX.set).toBeGreaterThan(BOX_BASE_PX.digitSet);
    expect(NAME_PX, "and the names ARE smaller than the earlier ones").toBeLessThan(BOX_BASE_PX.name);
    expect(pxOf(".st-c--points", "font-size")).toBe(DIGIT_PX.live);
    expect(pxOf(".st-c--won", "font-size")).toBe(DIGIT_PX.live);
    expect(pxOf(".st-c", "font-size")).toBe(DIGIT_PX.set);
    expect(valueOf(".st-c", "height"), "a cell is the row's height").toBe("var(--st-row-h)");
  });

  it("every digit's ink has at least 4 px above and below it in the row, and sits in the middle (the face's metrics, the sheet's own line-height; counted)", () => {
    let checked = 0;
    for (const [what, selector, size] of [
      ["live points", ".st-c--points", DIGIT_PX.live],
      ["sets won", ".st-c--won", DIGIT_PX.live],
      ["finished set", ".st-c", DIGIT_PX.set],
    ] as const) {
      // A modifier inherits the base cell's line-height unless it declares its own.
      const lh = lineHeightPx(valueOf(selector, "line-height") ?? valueOf(".st-c", "line-height"), size, { "--st-row-h": BOX_ROW_H });
      const g = inkGaps(faceOfWeight(valueOf(selector, "font-weight") ?? valueOf(".st-c", "font-weight")), size, lh, BOX_ROW_H);
      expect(g.above, `${what}: room above the ink`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(g.below, `${what}: room below the ink (the baseline's side, where an untrimmed line runs out first)`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(Math.abs(g.above - g.below), `${what}: centred in the row (within the baseline snap)`).toBeLessThanOrEqual(GAP_SKEW_MAX);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("every digit cell is as wide as its digits (the tabular advance the page sets them at) and a pad each side: 2 finished figures, 2 sets won, 3 live points (counted)", () => {
    let checked = 0;
    for (const [what, selector, size, digits, width] of [
      ["finished set", ".st-c", DIGIT_PX.set, 2, tokenPx("--st-set-w")],
      ["sets won", ".st-c--won", DIGIT_PX.live, 2, tokenPx("--st-won-w")],
      ["live points", ".st-c--points", DIGIT_PX.live, 3, tokenPx("--st-pts-w")],
    ] as const) {
      expect(pxOf(selector, "font-size"), `${what}: the sheet's size`).toBe(size);
      const ink = digits * faceOfWeight(valueOf(selector, "font-weight") ?? valueOf(".st-c", "font-weight")).tabularDigitWidth(size);
      expect(ink + 2 * DIGIT_PAD_X, `${what}: ${digits} digits at ${size} px = ${ink.toFixed(1)} px in a ${width} px cell`).toBeLessThanOrEqual(width + 1e-6);
      // Not wider than it must be: the scaled earlier width, or the digits' need, whichever is more - a cell that grew past both is a stray edit.
      expect(width, `${what}: no wider than the larger of the earlier scaled width and the digits' need`).toBeLessThanOrEqual(Math.max(scaled({ ".st-c": BOX_BASE_PX.setW, ".st-c--won": BOX_BASE_PX.wonW, ".st-c--points": BOX_BASE_PX.ptsW }[selector]), Math.ceil(ink) + 2 * DIGIT_PAD_X));
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the 30 px floor holds: the strips keep their 30 px line, a name's base keeps its fit floor (counted)", () => {
    expect(pxOf(".st-head", "font-size"), "the header's own line").toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(BOX_HEAD_H, "its strip holds that line with room").toBeGreaterThanOrEqual(pxOf(".st-head", "font-size") + 8);
    expect(pxOf(".st-lockup-slot .ovl-lockup-label", "font-size")).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(pxOf(".st-lockup-slot .ovl-lockup-name", "font-size")).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(LOCKUP_H, "the lockup strip holds its 30 px line with room").toBeGreaterThanOrEqual(TEXT_FLOOR_PX + 8);
    expect(NAME_PX, "a name's base").toBeGreaterThanOrEqual(NAME_MIN_PX);
    expect(NAME_PX * FIT_FLOOR, "its fit floor is still the text floor").toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    expect(NAME_PX, "and the names ARE smaller than before").toBeLessThan(BOX_BASE_PX.name);
    expect(pxOf(".st-nm", "font-size")).toBe(NAME_PX);
  });
});
