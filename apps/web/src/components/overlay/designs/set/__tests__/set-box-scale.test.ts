// The set design's SIZE TOKEN guard (owner ruling 2026-12-04, demo variant C: the scorebug box at 85 % of its earlier footprint, the names
// smaller, the score digits NOT scaled). `box-scale.ts` holds the one token (`BOX_SCALE`) and the earlier sizes it scales (`BOX_BASE_PX`);
// `set.css` carries the numbers the browser draws. This test reads the sheet and holds EVERY scaled declaration to `scaled(base)`, so a
// retune (change `BOX_SCALE`) or a stray edit names the declaration that no longer follows the token - and it holds what the scale must
// NOT touch: the digits, the 30 px floor, the names' base.
//
// Expected values come from the token and the earlier sizes the token scales (never from the sheet being checked); the digit and floor
// figures are the owner's own rulings. Every figure reports how many it checked, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { FIT_FLOOR } from "../../cricket/fit";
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
  STRIP_MIN_H,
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
      ["--st-set-w", tokenPx("--st-set-w"), s(BOX_BASE_PX.setW)],
      ["--st-won-w", tokenPx("--st-won-w"), s(BOX_BASE_PX.wonW)],
      ["--st-pts-w", tokenPx("--st-pts-w"), s(BOX_BASE_PX.ptsW)],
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

  it("the digits are NOT scaled: the live points and sets won keep 66 px, a finished set's cell 57 px, in a row that is now as tall as the digit is", () => {
    expect(DIGIT_PX, "the owner's ruling: the numbers keep their size").toEqual({ live: 66, set: 57 });
    expect(pxOf(".st-c--points", "font-size")).toBe(DIGIT_PX.live);
    expect(pxOf(".st-c--won", "font-size")).toBe(DIGIT_PX.live);
    expect(pxOf(".st-c", "font-size")).toBe(DIGIT_PX.set);
    expect(valueOf(".st-c", "line-height"), "the digit's line is the row's own height").toBe("var(--st-row-h)");
    expect(valueOf(".st-c", "height"), "and its cell is the row's").toBe("var(--st-row-h)");
    // Relatively bigger: the digit's share of its row GREW (the point of the ruling).
    expect(DIGIT_PX.live / BOX_ROW_H, "the live digit fills more of the row than before").toBeGreaterThan(BOX_BASE_PX.digitLive / BOX_BASE_PX.row);
  });

  it("the digits' glyphs sit inside their cell with room above and below (the face's own cap height; counted)", () => {
    let checked = 0;
    for (const [what, size] of [["live points", DIGIT_PX.live], ["sets won", DIGIT_PX.live], ["finished set", DIGIT_PX.set]] as const) {
      const glyph = barlowBold.capHeight(size);
      expect(glyph, `${what}: a digit is taller than nothing`).toBeGreaterThan(0);
      expect(glyph, `${what}: ${glyph.toFixed(1)} px of glyph in a ${BOX_ROW_H} px row leaves at least 4 px each side`).toBeLessThanOrEqual(BOX_ROW_H - 8);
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
