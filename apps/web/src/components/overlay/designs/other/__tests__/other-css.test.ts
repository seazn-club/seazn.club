// Per-sport overlay group 3 H6/H7 - the "other" design's stylesheet and size tokens: its 30 px floor (one named exception), the sheet following `box-scale.ts` and
// `geometry.ts`, the digits' room, the cells' width, the name column, the header strip's width in every locale, and reduced motion. Every declaration is READ from
// `other.css`; every figure it must agree with is the owner's ruling (30, 3, 2, 38), the token files or the FACE (`_font-measure.ts`), never the sheet being checked.
// Counts are reported, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { declaredValue } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { barlowBold, barlowExtraBold } from "../../clock-goal/__tests__/_font-measure";
import { FIT_FLOOR } from "../../cricket/fit";
import { DIGIT_GAP_MIN, DIGIT_PAD_X } from "../../shared/digit-fit";
import { GAP_SKEW_MAX, faceOfWeight, inkGaps, lineHeightPx } from "../../shared/__tests__/_digit-ink";
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../../shared/compact";
import { TEXT_FLOOR_PX, exceptionOf, floorViolation } from "../../../__tests__/_text-floor";
import { BOX_DIV_H, BOX_HEAD_H, BOX_ROW_H, BOX_RULE_H, BOX_TEXT_PX, CHIP_H, GAME_W, HEAD_MAX, HEAD_TRACKING_PX, KIT_COL, LIVE_W, LOCKUP_H, MARK_W, NAME_MAX, TOSS_COIN_PX, TOSS_TITLE_PX, TOSS_TITLE_TRACKING_PX } from "../box-scale";
import { BOX_H, BREAK_CARD_BOTTOM, BREAK_CARD_BOX, EDGE_INSET, ITEM_GAP, LOCKUP_BOX, MATCH_TAG_BOX, SAFE_AREA, SAFE_W, SLAB_GAP, SLAB_H, SLAB_SLOT, SPONSOR_SLOTS, STACK_H, STACK_TOP, TITLE_BANNER_BOX, TITLE_BANNER_H, TOSS_BOX, TOSS_H, TOSS_TEXT_W } from "../geometry";
import { OTHER_CSS_TEXT, OTHER_RULES, pxOf, tokenPx, valueOf } from "./_other-css";
import { AWAY, HOME, LOCALES, msgOf, setFrame } from "./_other-frames";
import { TIEBREAK_RUNGS, boardgame } from "@seazn/engine/sports/boardgame";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import { newLedger } from "@/server/overlay/__tests__/_ledgers";
import { chessHeadOf } from "../chess/header";

const CANVAS_H = 1080;

describe("the sheet follows the size tokens", () => {
  it("premise: the tokens are the owner's: 30 px text, the smallest row that holds it (31), a 3 px rule, a 2 px divider, a 38 strip, option B's 2 px tracking", () => {
    expect(BOX_TEXT_PX, "the owner's one size").toBe(30);
    expect(TEXT_PX).toBe(30);
    expect(BOX_ROW_H).toBe(ROW_PX);
    expect(BOX_ROW_H, "the demo's row, re-derived from the face by `minCellPx`").toBe(31);
    expect(BOX_RULE_H).toBe(RULE_PX);
    expect(BOX_RULE_H).toBe(3);
    expect(BOX_DIV_H).toBe(DIVIDER_PX);
    expect(BOX_DIV_H).toBe(2);
    expect(BOX_HEAD_H, "the header strip holds a 30 px line with 4 px above and below").toBe(STRIP_PX);
    expect(BOX_HEAD_H).toBe(30 + 2 * 4);
    expect(LOCKUP_H).toBe(STRIP_PX);
    expect(BOX_H, "the box: the rule + the strip + two rows + the divider").toBe(3 + 38 + 2 * 31 + 2);
    expect(HEAD_TRACKING_PX, "option B of the mocks' HS1-HS8 (A is 3.95)").toBe(2);
  });

  it("every declaration that follows a token is the token (counted)", () => {
    const rows: [what: string, actual: number, expected: number][] = [
      ["--ot-mark-w", tokenPx("--ot-mark-w"), MARK_W],
      ["--ot-kit-col", tokenPx("--ot-kit-col"), KIT_COL],
      ["--ot-name-max", tokenPx("--ot-name-max"), NAME_MAX],
      ["--ot-game-w", tokenPx("--ot-game-w"), GAME_W],
      ["--ot-live-w", tokenPx("--ot-live-w"), LIVE_W],
      ["--ot-head-max", tokenPx("--ot-head-max"), HEAD_MAX],
      ["--ot-head-h", tokenPx("--ot-head-h"), BOX_HEAD_H],
      ["--ot-chip-h", tokenPx("--ot-chip-h"), CHIP_H],
      ["--ot-row-h", tokenPx("--ot-row-h"), BOX_ROW_H],
      ["--ot-div-h", tokenPx("--ot-div-h"), BOX_DIV_H],
      ["--ot-head-tracking", tokenPx("--ot-head-tracking"), HEAD_TRACKING_PX],
      [".ot-box border-top", Number(/^(\d+(?:\.\d+)?)px solid /.exec(valueOf(".ot-box", "border-top") ?? "")?.[1]), BOX_RULE_H],
      [".ot-bar width", pxOf(".ot-bar", "width"), KIT_COL],
      [".ot-nm font-size", pxOf(".ot-nm", "font-size"), BOX_TEXT_PX],
      [".ot-c font-size", pxOf(".ot-c", "font-size"), BOX_TEXT_PX],
      [".ot-head font-size", pxOf(".ot-head", "font-size"), BOX_TEXT_PX],
      [".ot-head height", pxOf(".ot-head", "height"), BOX_HEAD_H],
      [".ot-head max-width", pxOf(".ot-head", "max-width"), HEAD_MAX],
      [".ot-row height", pxOf(".ot-row", "height"), BOX_ROW_H],
      [".ot-lockup-slot height", pxOf(".ot-lockup-slot", "height"), LOCKUP_H],
      [".ovl-lockup height", pxOf(".ot-lockup-slot .ovl-lockup", "height"), LOCKUP_H],
      // The mono and the logo are the lockup's height less 3 px above and below.
      [".ovl-lockup-mono width", pxOf(".ot-lockup-slot .ovl-lockup-mono", "width"), LOCKUP_H - 6],
      [".ovl-lockup-mono height", pxOf(".ot-lockup-slot .ovl-lockup-mono", "height"), LOCKUP_H - 6],
      [".ovl-lockup-mono line-height", pxOf(".ot-lockup-slot .ovl-lockup-mono", "line-height"), LOCKUP_H - 6],
      [".ovl-lockup-name font-size", pxOf(".ot-lockup-slot .ovl-lockup-name", "font-size"), BOX_TEXT_PX],
      // The toss card's title is drawn at its TRUE size, the signed mock's own 62 px (the mock's note 6: it was once drawn at 18), not the compact scorebug's 30: the card is
      // not the box. The unshrunk size is the token; `Fit` shrinks it by at most the floor's 75 % (the floor test below holds the SHRUNK size).
      [".ot-toss-text font-size (unshrunk)", pxOf(".ot-toss-text", "font-size"), TOSS_TITLE_PX],
      [".ot-toss-text letter-spacing", pxOf(".ot-toss-text", "letter-spacing"), TOSS_TITLE_TRACKING_PX],
      [".ot-toss-text max-width", pxOf(".ot-toss-text", "max-width"), TOSS_TEXT_W],
      [".ot-toss-coin width", pxOf(".ot-toss-coin", "width"), TOSS_COIN_PX],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length, "anti-vacuity: every token row was read").toBe(29);
    // The header strip's tracking is ONE token: the strip reads it, no number is typed beside it (the A/B swap is a one-number change).
    expect(valueOf(".ot-head", "letter-spacing"), "the strip's tracking is the token").toBe("var(--ot-head-tracking)");
    expect(valueOf(".ot-row--away", "border-top"), "the divider is the token").toBe("var(--ot-div-h) solid #3a2a6e");
  });
});

describe("the sheet follows the placements", () => {
  it("the stack, the slab slot, the toss card, the break card, the match tag and the lockup sit where `geometry.ts` pins them (counted)", () => {
    const rows: [what: string, actual: number, expected: number][] = [
      [".ot-stack top", pxOf(".ot-stack", "top"), STACK_TOP],
      [".ot-stack left", pxOf(".ot-stack", "left"), 0],
      [".ot-moment-slot top", pxOf(".ot-moment-slot", "top"), SLAB_SLOT.y],
      [".ot-moment-slot left", pxOf(".ot-moment-slot", "left"), SLAB_SLOT.x],
      [".ot-moment-slot width", pxOf(".ot-moment-slot", "width"), SLAB_SLOT.width],
      [".ot-moment-slot height", pxOf(".ot-moment-slot", "height"), SLAB_SLOT.height],
      [".ot-slab height", pxOf(".ot-slab", "height"), SLAB_H],
      [".ot-toss top", pxOf(".ot-toss", "top"), TOSS_BOX.y],
      [".ot-toss left", pxOf(".ot-toss", "left"), TOSS_BOX.x],
      [".ot-toss height", pxOf(".ot-toss", "height"), TOSS_H],
      [".ot-toss max-width", pxOf(".ot-toss", "max-width"), TOSS_BOX.width],
      [".ot-bc left", pxOf(".ot-bc", "left"), BREAK_CARD_BOX.x],
      [".ot-bc bottom", pxOf(".ot-bc", "bottom"), BREAK_CARD_BOTTOM],
      [".ot-bc width", pxOf(".ot-bc", "width"), BREAK_CARD_BOX.width],
      [".ot-tb left", pxOf(".ot-tb", "left"), TITLE_BANNER_BOX.x],
      [".ot-tb bottom", pxOf(".ot-tb", "bottom"), BREAK_CARD_BOTTOM],
      [".ot-tb max-width", pxOf(".ot-tb", "max-width"), TITLE_BANNER_BOX.width],
      [".ot-mt left", pxOf(".ot-mt", "left"), MATCH_TAG_BOX.x],
      [".ot-mt top", pxOf(".ot-mt", "top"), MATCH_TAG_BOX.y],
      [".ot-mt height", pxOf(".ot-mt", "height"), MATCH_TAG_BOX.height],
      [".ot-mt max-width", pxOf(".ot-mt", "max-width"), MATCH_TAG_BOX.width],
      [".ot-box max-width", pxOf(".ot-box", "max-width"), SAFE_W],
    ];
    for (const [what, actual, expected] of rows) expect(actual, what).toBe(expected);
    expect(rows.length, "anti-vacuity").toBe(22);
  });

  it("the boxes agree with each other: the stack ends 36 off the floor, the lockup hangs under the box, a slab and the toss card rise a gap over the stack, a break item a clearance", () => {
    expect(SAFE_AREA.y + SAFE_AREA.height, "the band the design reserves ends at the edge inset").toBe(CANVAS_H - EDGE_INSET);
    expect(SAFE_AREA.height).toBe(STACK_H);
    expect(SAFE_AREA.y).toBe(STACK_TOP);
    expect(LOCKUP_BOX.y, "the lockup starts where the box ends").toBe(STACK_TOP + BOX_H);
    expect(LOCKUP_BOX.y + LOCKUP_BOX.height, "...and ends where the band does").toBe(SAFE_AREA.y + SAFE_AREA.height);
    expect(SLAB_SLOT.y + SLAB_SLOT.height + SLAB_GAP, "a slab's bottom edge is one gap over the stack").toBe(STACK_TOP);
    expect(TOSS_BOX.y + TOSS_BOX.height + SLAB_GAP, "the toss card's too").toBe(STACK_TOP);
    expect(BREAK_CARD_BOX.y + BREAK_CARD_BOX.height + ITEM_GAP, "a break card is a break item: its bottom edge is one clearance over the stack, as a sponsor card's is").toBe(STACK_TOP);
    expect(CANVAS_H - BREAK_CARD_BOTTOM, "the sheet pins the card by its bottom edge: that edge on the canvas").toBe(BREAK_CARD_BOX.y + BREAK_CARD_BOX.height);
    expect(TITLE_BANNER_BOX.y + TITLE_BANNER_BOX.height + ITEM_GAP, "the title banner is a break item too: one clearance over the stack").toBe(STACK_TOP);
    let checked = 0;
    for (const slot of Object.values(SPONSOR_SLOTS)) {
      expect(slot.y + slot.height + ITEM_GAP, "a break item's bottom edge is one clearance over the stack").toBe(STACK_TOP);
      checked++;
    }
    expect(checked, "anti-vacuity: the three looks").toBe(3);
    expect(SAFE_AREA.width, "the band is the box's widest").toBe(SAFE_W);
  });
});

describe("the 30 px text floor (D9), one named exception (the lockup's label, 20 px, owner ruling 2026-12-04)", () => {
  it("every font-size the sheet declares is px >= the floor, in a form the scan can read (count reported)", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    let excepted = 0;
    for (const rule of OTHER_RULES) {
      if (declaredValue(rule, "font") !== undefined) unparsed.push(`${rule.selector} { font } - unparsed font-size form`);
      const size = declaredValue(rule, "font-size");
      if (size === undefined) continue;
      checked++;
      const m = /^(\d+(?:\.\d+)?)px$/.exec(size);
      const fit = /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(size);
      if (m === null && fit === null) {
        unparsed.push(`${rule.selector} { font-size: ${size} }`);
        continue;
      }
      // A FIT size is shrunk to at most `FIT_FLOOR` (75 %, R23): the SHRUNK size is the one held to the floor.
      const shown = m !== null ? Number(m[1]) : Number(fit![1]) * FIT_FLOOR;
      const wrong = floorViolation(rule.selector, shown);
      if (wrong !== undefined) below.push(`${wrong} <- ${size}`);
      if (exceptionOf(rule.selector) !== undefined) excepted++;
    }
    console.log(`other.css font-size declarations checked: ${checked}, held to the one exception instead of the floor: ${excepted}`);
    expect(excepted, "anti-vacuity: the sheet declares the exception's rule once, so the exception is exercised").toBe(1);
    expect(checked, "anti-vacuity: the sheet declares its sizes").toBeGreaterThanOrEqual(15);
    expect(unparsed).toEqual([]);
    expect(below, `rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });

  it("a wrapped credited headline is drawn AT the Fit floor and wraps: the rule's --cx-fit is FIT_FLOOR, the title's own size and the line follow it, the 30 px text floor holds (counted)", () => {
    const wrap = ".ot-sc-title--wrap";
    expect(Number(valueOf(wrap, "--cx-fit")), "the rule's scale IS the Fit floor").toBe(FIT_FLOOR);
    expect(valueOf(wrap, "white-space"), "it wraps").toBe("normal");
    expect(valueOf(wrap, "overflow-wrap"), "a word nothing breaks cannot push the line out of its box").toBe("anywhere");
    expect(valueOf(wrap, "font-size"), "the size is the title's own calc(72px * --cx-fit), never restated here").toBeUndefined();
    expect(pxOf(".ot-sc-title", "font-size") * FIT_FLOOR, "the wrapped size is the floor's").toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    const line = /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(valueOf(wrap, "line-height") ?? "");
    expect(line, "the line-height scales with --cx-fit").not.toBeNull();
    expect(Number(line![1]), "from the one-line headline's own line-height").toBe(pxOf(".ot-sc-title", "line-height"));
    expect(OTHER_CSS_TEXT.split(wrap).length - 1, "anti-vacuity: the sheet declares the wrapped rule").toBeGreaterThanOrEqual(1);
  });

  it("EVERY text the box draws is exactly 30 px - the names, the digits, the header strip, the match tag (no Fit, no exemption; counted)", () => {
    let checked = 0;
    for (const selector of [".ot-nm", ".ot-c", ".ot-head", ".ot-mt", ".ot-toss-kicker", ".ot-head-chip"]) {
      expect(pxOf(selector, "font-size"), `${selector}: the owner's 30`).toBe(TEXT_FLOOR_PX);
      checked++;
    }
    // The cell modifiers and the strip's parts inherit the base size: none may declare its own.
    for (const selector of [".ot-c--won", ".ot-c--lost", ".ot-c--level", ".ot-c--live", ".ot-c--result", ".ot-c--line", ".ot-nm--win", ".ot-nm--lose", ".ot-head-label", ".ot-head-timer", ".ot-tile"]) {
      expect(valueOf(selector, "font-size"), `${selector}: inherits the 30, declares none of its own`).toBeUndefined();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(17);
    expect(valueOf(".ot-nm", "text-overflow"), "a name is never cut with an ellipsis").not.toBe("ellipsis");
    expect(valueOf(".ot-nm", "font-size")).not.toMatch(/--cx-fit/);
    expect(selectorsWithExceptions(), "exactly one selector is the exception").toEqual([".ot-lockup-slot .ovl-lockup-label"]);
  });
});
function selectorsWithExceptions(): string[] {
  const seen = new Set<string>();
  for (const rule of OTHER_RULES) if (declaredValue(rule, "font-size") !== undefined && exceptionOf(rule.selector) !== undefined) seen.add(rule.selector);
  return [...seen];
}

describe("the digits, the names and the strip fit their cells (the face's own metrics)", () => {
  it("every text's ink has at least 4 px above and below it in its cell, and sits in the middle (the sheet's own line-height; counted)", () => {
    let checked = 0;
    const vars = { "--ot-row-h": BOX_ROW_H, "--ot-head-h": BOX_HEAD_H, "--ot-chip-h": CHIP_H };
    for (const [what, selector, base, cell] of [
      ["name", ".ot-nm", ".ot-nm", BOX_ROW_H],
      ["finished game", ".ot-c", ".ot-c", BOX_ROW_H],
      ["live cell", ".ot-c--live", ".ot-c", BOX_ROW_H],
      ["result cell", ".ot-c--result", ".ot-c", BOX_ROW_H],
      ["header strip", ".ot-head", ".ot-head", BOX_HEAD_H],
      ["header chip (chess)", ".ot-head-chip", ".ot-head-chip", CHIP_H],
      ["engine line (chess)", ".ot-c--line", ".ot-c", BOX_ROW_H],
      ["match tag", ".ot-mt", ".ot-mt", BOX_ROW_H],
    ] as const) {
      const weight = valueOf(selector, "font-weight") ?? valueOf(base, "font-weight");
      const lh = lineHeightPx(valueOf(selector, "line-height") ?? valueOf(base, "line-height"), TEXT_FLOOR_PX, vars);
      const g = inkGaps(faceOfWeight(weight), TEXT_FLOOR_PX, lh, cell);
      expect(g.above, `${what}: room above the ink`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(g.below, `${what}: room below the ink (the baseline's side, where an untrimmed line runs out first)`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
      expect(Math.abs(g.above - g.below), `${what}: centred in its cell (within the baseline snap)`).toBeLessThanOrEqual(GAP_SKEW_MAX);
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("every digit cell is as wide as its digits (the tabular advance the page sets them at) and a pad each side: 2 finished figures, 3 live (counted)", () => {
    let checked = 0;
    for (const [what, selector, digits, width] of [
      ["finished game", ".ot-c", 2, tokenPx("--ot-game-w")],
      ["live cell", ".ot-c--live", 3, tokenPx("--ot-live-w")],
    ] as const) {
      const weight = valueOf(selector, "font-weight") ?? valueOf(".ot-c", "font-weight");
      const ink = digits * faceOfWeight(weight).tabularDigitWidth(BOX_TEXT_PX);
      expect(ink + 2 * DIGIT_PAD_X, `${what}: ${digits} digits (weight ${weight}) at ${BOX_TEXT_PX} px = ${ink.toFixed(1)} px in a ${width} px cell`).toBeLessThanOrEqual(width + 1e-6);
      expect(width, `${what}: no wider than its digits need`).toBeLessThanOrEqual(Math.ceil(ink) + 2 * DIGIT_PAD_X);
      // The cell's own padding is the pad each side (a cell with none would lose the room the width was sized for).
      const pad = (valueOf(".ot-c", "padding") ?? "").split(/\s+/).map((p) => Number.parseFloat(p));
      expect([pad[1], pad[3] ?? pad[1]], `${what}: the cell keeps the pad its width was sized for`).toEqual([DIGIT_PAD_X, DIGIT_PAD_X]);
      checked++;
    }
    expect(checked).toBe(2);
    expect(valueOf(".ot-c--live", "font-weight"), "the live cell is the 800 it is sized from").toBe("800");
  });

  it("the name column holds the 12 widest capitals of the face with the name's padding: the owner's longest whole name never clips (counted)", () => {
    const caps = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝŒŠŽÐÞ/.-'"];
    const spacing = pxOf(".ot-nm", "letter-spacing");
    const width = (c: string): number => barlowBold.width(c, BOX_TEXT_PX, spacing);
    const widest = caps.reduce((best, c) => (width(c) > width(best) ? c : best), "A");
    const padding = (valueOf(".ot-nm", "padding") ?? "").split(/\s+/).map((p) => Number.parseFloat(p));
    const [, right, , left] = padding;
    const need = 12 * width(widest) + left! + right!;
    expect(need, `12 x ${widest} (${(12 * width(widest)).toFixed(0)} px) and the padding fit ${NAME_MAX}`).toBeLessThanOrEqual(NAME_MAX);
    expect(NAME_MAX - need, "...and the cap is not a lot looser than that").toBeLessThan(40);
    expect(caps.length, "anti-vacuity: the charset ran").toBeGreaterThan(60);
    expect(barlowBold.missing(widest), "the face has the glyph").toEqual([]);
  });

  it("the header strip's longest line fits the strip in every locale: the board and the timer, the extra board, the final word (counted)", () => {
    const spacing = HEAD_TRACKING_PX;
    const padX = (valueOf(".ot-head", "padding") ?? "").split(/\s+/).map((p) => Number.parseFloat(p));
    const [, right, , left] = padX;
    const gap = pxOf(".ot-head", "gap");
    let checked = 0;
    let widest = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const game = msg("overlay.header.game", { n: 9 });
      const lines = [
        `${game} · ${msg("overlay.header.board", { n: 12, of: 12 })}`,
        `${game} · ${msg("overlay.header.extraBoard")}`,
        msg("overlay.header.final"),
      ];
      for (const line of lines) {
        const shown = line.toUpperCase();
        expect(barlowBold.missing(shown), `${locale}: the face has every glyph of ${JSON.stringify(shown)}`).toEqual([]);
        const timer = barlowBold.width("1:59:59", BOX_TEXT_PX, spacing);
        const total = barlowBold.width(shown, BOX_TEXT_PX, spacing) + gap + timer + left! + right!;
        widest = Math.max(widest, total);
        expect(total, `${locale}: ${shown} + the timer fits the strip's cap`).toBeLessThanOrEqual(HEAD_MAX);
        checked++;
      }
    }
    console.log(`other.css header strip: ${checked} lines checked, the widest ${widest.toFixed(0)} px in ${HEAD_MAX}`);
    expect(checked, "anti-vacuity: locales x lines").toBe(LOCALES.length * 3);
  });

  it("the chess strip's widest line fits the strip in every locale: the board, the family and its control, and the TIE-BREAK chip with each rung - no timer is drawn (counted)", () => {
    // The strings are the ones the design draws (`chessHeadOf`, through real boardgame ledgers); the widths are the FACE's and the strip's cap is the token's.
    const labelSpacing = HEAD_TRACKING_PX;
    const padX = (valueOf(".ot-head", "padding") ?? "").split(/\s+/).map((p) => Number.parseFloat(p));
    const [, right, , left] = padX;
    const gap = pxOf(".ot-head", "gap");
    // The chip's own margin pulls it back toward the label: `calc(Apx - Bpx)` where B is the strip's gap, so the space between label and chip is the sheet's A.
    const margin = /calc\(([\d.]+)px - ([\d.]+)px\)/.exec(valueOf(".ot-head-chip", "margin") ?? "");
    expect(margin, "the chip's left margin is calc(A - gap), as the sheet's comment says").not.toBeNull();
    const toChip = gap + (Number.parseFloat(margin![1]!) - Number.parseFloat(margin![2]!));
    const chipPad = (valueOf(".ot-head-chip", "padding") ?? "").split(/\s+/).map((p) => Number.parseFloat(p));
    const chipSpacing = pxOf(".ot-head-chip", "letter-spacing");
    expect(valueOf(".ot-head-chip", "height"), "the chip's height follows its token").toBe("var(--ot-chip-h)");
    expect(CHIP_H, "the chip leaves 3 px of strip above and below").toBe(BOX_HEAD_H - 2 * 3);
    const variants = Object.keys(boardgame.variants);
    const controls: Record<string, unknown>[] = [
      ...SHIP1_TIME_CONTROLS.map((tc) => ({ clock: { base: tc.limitSeconds, increment: tc.incrementSeconds } })),
      { clock: { base: 5400, delay: 30 } },
      { clock: { base: 10800, increment: 30 } },
      {},
    ];
    let checked = 0;
    let widest = 0;
    let withChip = 0;
    const over: string[] = [];
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      for (const variant of variants) {
        for (const control of controls) {
          for (const rung of [null, "pending", ...TIEBREAK_RUNGS] as const) {
            const rig = newLedger("boardgame", { cfg: { variant, ...control, ...(rung === null ? {} : { tiebreak: true }) } });
            rig.add("core.start", {});
            rig.add("boardgame.pairing", { white: HOME, board: 12 });
            if (rung !== null) rig.add("boardgame.result", { winner: null, method: "agreement" });
            if (rung !== null && rung !== "pending") rig.add("boardgame.tiebreak", rung === "armageddon" ? { rung, black: AWAY, result: "white" } : { rung, winner: HOME });
            const head = chessHeadOf({ ...setFrame(rig, { status: "in_play" }), msg });
            expect(head, `${locale} ${variant} ${JSON.stringify(control)} ${rung}: a head is drawn`).not.toBeNull();
            expect(head!.timer, `${locale}: chess draws no timer on its strip`).toBeNull();
            const shown = head!.label.toUpperCase();
            expect(barlowBold.missing(shown), `${locale}: the face has every glyph of ${JSON.stringify(shown)}`).toEqual([]);
            let total = barlowBold.width(shown, BOX_TEXT_PX, labelSpacing) + left! + right!;
            if (head!.chip !== null && head!.chip !== undefined) {
              const chip = head!.chip.toUpperCase();
              expect(barlowExtraBold.missing(chip), `${locale}: the face has every glyph of ${JSON.stringify(chip)}`).toEqual([]);
              total += toChip + barlowExtraBold.width(chip, BOX_TEXT_PX, chipSpacing) + chipPad[1]! + (chipPad[3] ?? chipPad[1]!);
              withChip++;
            }
            widest = Math.max(widest, total);
            if (total > HEAD_MAX) over.push(`${locale} ${variant} ${JSON.stringify(control)} ${rung}: ${shown}${head!.chip ? ` + ${head!.chip.toUpperCase()}` : ""} = ${total.toFixed(0)}`);
            checked++;
          }
        }
      }
    }
    expect(over.join("\n"), `lines wider than the strip cap ${HEAD_MAX} px (the strip clips what it cannot hold)`).toBe("");
    console.log(`other.css chess strip: ${checked} headers checked (${withChip} with the chip), the widest ${widest.toFixed(0)} px in ${HEAD_MAX}`);
    expect(checked, "anti-vacuity: locales x variants x controls x chip states").toBe(LOCALES.length * variants.length * controls.length * (TIEBREAK_RUNGS.length + 2));
    expect(withChip, "anti-vacuity: the chip was measured").toBeGreaterThan(0);
  });

  it("the slab's word block and figure leave the side's name room to read in every locale (the face, the sheet's sizes; counted)", () => {
    // Reason for the budget: at least ten characters of the side's name stay readable at the fit floor beside the word and the figure.
    const NAME_ROOM = 400;
    const wordSpacing = pxOf(".ot-slab-word", "letter-spacing");
    const wordPad = (valueOf(".ot-slab-word", "padding") ?? "").split(/\s+/).map((p) => Number.parseFloat(p));
    const scoreSpacing = valueOf(".ot-slab-score", "letter-spacing") === undefined ? 0 : pxOf(".ot-slab-score", "letter-spacing");
    const slot = pxOf(".ot-moment-slot", "width");
    const tail = pxOf(".ot-slab", "padding-right") + pxOf(".ot-slab-score", "margin-left");
    let checked = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const words = [
        msg("overlay.moment.board", { n: 16 }),
        msg("overlay.carrom.gameWon", { n: 9 }),
        msg("overlay.moment.gameWon", { n: 9 }),
        msg("overlay.carrom.reason.foul"),
        msg("overlay.carrom.reason.due_coins"),
        msg("overlay.moment.matchWon"),
        msg("overlay.moment.draw"),
      ];
      for (const word of words) {
        const shown = word.toUpperCase();
        expect(barlowExtraBold.missing(shown), `${locale}: ${shown}`).toEqual([]);
        const block = barlowExtraBold.width(shown, pxOf(".ot-slab-word", "font-size"), wordSpacing) + wordPad[1]! + wordPad[3]!;
        const figure = barlowExtraBold.width("-12", pxOf(".ot-slab-score", "font-size"), scoreSpacing);
        expect(slot - block - figure - tail, `${locale}: ${shown} leaves the name room`).toBeGreaterThanOrEqual(NAME_ROOM);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: locales x words").toBe(LOCALES.length * 7);
  });
});

describe("the sheet's discipline: no !important, reduced motion last", () => {
  it("declares no !important (the frozen rule outranks by specificity, not by force)", () => {
    expect(OTHER_CSS_TEXT.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/!important/);
  });

  it("the reduced-motion rule is the LAST rule and stops every animation under the root; every animation the sheet declares is named in a keyframes block (counted)", () => {
    const last = OTHER_RULES.at(-1)!;
    expect(last.selector, "the frozen rule is last").toBe(".ot.ot-frozen *:not(.cx-reel-strip, .cx-count-digits, .cx-shortly)");
    expect(declaredValue(last, "animation")).toBe("none");
    const keyframes = [...OTHER_CSS_TEXT.matchAll(/@keyframes ([\w-]+)/g)].map((m) => m[1]!);
    const used = [...OTHER_CSS_TEXT.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/animation:\s*([\w-]+)\s/g)].map((m) => m[1]!).filter((n) => n !== "none");
    expect(used.length, "anti-vacuity: the sheet animates").toBeGreaterThan(4);
    for (const name of used) expect(keyframes, `animation ${name} has its keyframes`).toContain(name);
  });
});

describe("the carrom break card's band holds the tallest card the sheet can paint (H9)", () => {
  /** The three numbers of a CSS shorthand `a b c` (top, sides, bottom) or `a b` or `a`, as px: the vertical total (top + bottom). */
  const vertical = (selector: string, prop: string): number => {
    const parts = (valueOf(selector, prop) ?? "").trim().split(/\s+/).map((p) => Number(/^(-?\d+(?:\.\d+)?)px$/.exec(p)?.[1]));
    if (parts.length === 0 || parts.some((n) => Number.isNaN(n))) throw new Error(`premise: ${selector} { ${prop} } is px values in other.css`);
    return parts.length === 1 ? 2 * parts[0]! : parts.length === 2 ? 2 * parts[0]! : parts[0]! + parts[2]!;
  };
  const borderTop = (selector: string): number => {
    const m = /^(\d+(?:\.\d+)?)px solid /.exec(valueOf(selector, "border-top") ?? "");
    if (m === null) throw new Error(`premise: ${selector} { border-top } is "<n>px solid ..." in other.css`);
    return Number(m[1]);
  };

  it("the taller shape (a two-line title and two rows of cells), summed from the sheet's own paddings and line heights, is no taller than the band; the band's width is the card's", () => {
    const head = vertical(".ot-bc-head", "padding") + pxOf(".ot-bc-caption", "line-height") + pxOf(".ot-bc-caption", "margin-bottom") + 2 * pxOf(".ot-bc-teams--two", "line-height");
    const row = borderTop(".ot-bc-cells") + vertical(".ot-bc-cell", "padding") + pxOf(".ot-bc-cell-label", "line-height") + pxOf(".ot-bc-cell-value", "line-height");
    const tallest = borderTop(".ot-bc") + head + 2 * row;
    expect(tallest, "the sheet's own figures sum to a card of a believable height").toBeGreaterThan(300);
    expect(BREAK_CARD_BOX.height, "the band the design declares holds it").toBeGreaterThanOrEqual(tallest);
    expect(BREAK_CARD_BOX.height - tallest, "and is not slack by more than a row").toBeLessThan(row);
    expect(BREAK_CARD_BOX.width).toBe(pxOf(".ot-bc", "width"));
  });

  it("the title banner's band is the banner the sheet paints: a rule, the card's padding and the text column (caption, name, link) taller than the plate, summed from the sheet (H9)", () => {
    const column = pxOf(".ot-tb-caption", "line-height") + pxOf(".ot-tb-caption", "margin-bottom") + pxOf(".ot-tb-name", "line-height") + pxOf(".ot-tb-link", "margin-top") + pxOf(".ot-tb-link", "line-height");
    const plate = pxOf(".ot-tb-mono", "height");
    expect(column, "premise: the text column is taller than the plate, so it sets the height").toBeGreaterThan(plate);
    const tallest = borderTop(".ot-tb") + vertical(".ot-tb-card", "padding") + Math.max(column, plate);
    expect(TITLE_BANNER_H, "the band is exactly the banner's height").toBe(tallest);
    expect(TITLE_BANNER_BOX.width, "and its width is the sheet's cap").toBe(pxOf(".ot-tb", "max-width"));
    // Every text at the banner is 30 px or more, the fitted name's shrunk size included (R23: 75 %).
    for (const [sel, size] of [[".ot-tb-caption", pxOf(".ot-tb-caption", "font-size")], [".ot-tb-name", pxOf(".ot-tb-name", "font-size") * 0.75], [".ot-tb-link", pxOf(".ot-tb-link", "font-size")]] as const) {
      expect(size, `${sel}: at least 30 px`).toBeGreaterThanOrEqual(30);
    }
  });
});
