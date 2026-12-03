// Groups 1-2 G5a - the set design's stylesheet: its 30 px floor with NO exemptions, reduced motion, tokens over stray colours, its
// geometry against the design's own boxes, and the FIT rows - every text the box, the slabs and the toss card receive, measured with
// the real font (`assets/fonts`, Barlow Condensed Bold) in every locale's own words, so a word that cannot fit is named here and not on
// a TV. Every declaration is READ from the sheet; every box it must agree with is the design's own export. Counts are reported, and
// zero checked is a failure.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { declaredValue } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { BOX_NAME_MAX_CHARS } from "@/lib/public-site";
import { moduleOf } from "@/server/overlay/__tests__/_ledgers";
import { designSheetPaths } from "../../__tests__/_design-sheets";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { CLOCK_GOAL_CSS_PATH } from "../../clock-goal/__tests__/_clock-goal-css";
import {
  BOX_HEAD_H,
  BOX_ROW_H,
  BOX_RULE_H,
  EDGE_INSET,
  LOCKUP_H,
  SAFE_W,
  SET_CORNER,
  SLAB_H,
  STACK_H,
  TOSS_H,
  lockupBoxOf,
  safeAreaOf,
  slabSlotOf,
  tossBoxOf,
} from "../set-design";
import { MATCH_SCORE_LIST_MAX } from "../moments";
import { SET_CSS_PATH, SET_CSS_TEXT, SET_RULES, pxOf, tokenPx, valueOf } from "./_set-css";
import { msgOf } from "./_set-frames";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9): no overlay text below 30 px at 1920x1080 (overlay-gallery.spec.ts)
const LOCALES = ["en", "es", "fr", "nl"] as const;
const px = (selector: string, prop: string): number => pxOf(selector, prop);
const spacingOf = (selector: string): number => {
  const v = valueOf(selector, "letter-spacing");
  return v === undefined ? 0 : Number(/^(-?\d+(?:\.\d+)?)px$/.exec(v)?.[1] ?? Number.NaN);
};
/** The advance width of `text` as `selector` sets it: its font size, letter-spacing, upper-cased where the sheet says so. */
function widthIn(selector: string, text: string): number {
  const shown = valueOf(selector, "text-transform") === "uppercase" ? text.toUpperCase() : text;
  expect(barlowBold.missing(shown), `${selector}: the face has every glyph of ${JSON.stringify(shown)}`).toEqual([]);
  return barlowBold.width(shown, px(selector, "font-size"), spacingOf(selector));
}

describe("the 30 px text floor (D9), no exemptions", () => {
  it("every font-size the sheet declares is px >= the floor, in a form the scan can read (count reported)", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    for (const rule of SET_RULES) {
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
      // A FIT size is shrunk to at most 75 % (R23): the SHRUNK size is the one held to the floor.
      const shown = m !== null ? Number(m[1]) : Number(fit![1]) * 0.75;
      if (shown < TEXT_FLOOR_PX) below.push(`${rule.selector} ${size} -> ${shown}`);
    }
    console.log(`set.css font-size declarations checked: ${checked}`);
    expect(checked, "anti-vacuity: the sheet declares its sizes").toBeGreaterThanOrEqual(16);
    expect(unparsed).toEqual([]);
    expect(below, `rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });

  it("every text selector the design draws is named and read: the label, the cells, the header, the tab, the slab, the toss, the lockup", () => {
    const selectors = [
      ".st-head",
      ".st-nm",
      ".st-c",
      ".st-c--won",
      ".st-c--points",
      ".st-tab",
      ".st-slab-word",
      ".st-slab-text",
      ".st-slab-score",
      ".st-toss-coin",
      ".st-toss-kicker",
      ".st-toss-name",
      ".st-toss-line",
      ".st-lockup-slot .ovl-lockup-label",
      ".st-lockup-slot .ovl-lockup-mono",
      ".st-lockup-slot .ovl-lockup-name",
    ];
    for (const s of selectors) expect(px(s, "font-size"), s).toBeGreaterThanOrEqual(selectorShrunkFloor(s));
    expect(selectors.length).toBe(16);
  });
});
/** A FIT selector's shrunk floor: its unshrunk size x 0.75 must stay at the floor; a plain selector's own size must. */
function selectorShrunkFloor(selector: string): number {
  return /var\(--cx-fit/.test(valueOf(selector, "font-size") ?? "") ? TEXT_FLOOR_PX / 0.75 : TEXT_FLOOR_PX;
}

describe("the sheet's discipline: no !important, tokens not stray colours, reduced motion", () => {
  it("declares no !important (the frozen rule outranks by specificity, not by force)", () => {
    expect(SET_CSS_TEXT.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(/!important/);
  });

  it("every colour in the sheet is one the house sheet (clock-goal.css) already writes: no stray hex or rgba (count reported)", () => {
    const strip = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, "");
    const colours = (t: string): Set<string> => new Set((strip(t).match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []).map((c) => c.toLowerCase().replace(/\s+/g, "")));
    const house = colours(readFileSync(CLOCK_GOAL_CSS_PATH, "utf8"));
    const mine = colours(SET_CSS_TEXT);
    const stray = [...mine].filter((c) => !house.has(c));
    console.log(`set.css colours checked: ${mine.size}`);
    expect(mine.size, "anti-vacuity: the sheet writes colours").toBeGreaterThanOrEqual(8);
    expect(stray, "colours the house sheet does not write").toEqual([]);
  });

  it("every animation is on a ONE-class selector and the frozen rule (two classes, the last rule) switches it off", () => {
    const animated = SET_RULES.filter((r) => /^animation:/m.test(r.declarations.replace(/;\s*/g, "\n").trim()) || declaredValue(r, "animation") !== undefined)
      .filter((r) => declaredValue(r, "animation") !== "none");
    const frozen = SET_RULES.filter((r) => /\.st\.st-frozen/.test(r.selector));
    expect(animated.length, "anti-vacuity: animated rules (pop, slab in/out, toss in/out)").toBeGreaterThanOrEqual(5);
    for (const r of animated) {
      if (/\.st-frozen/.test(r.selector)) continue;
      expect((r.selector.match(/\./g) ?? []).length, `${r.selector} is one class, so the frozen rule outranks it`).toBe(1);
    }
    expect(frozen.length, "the frozen rule").toBe(1);
    expect(declaredValue(frozen[0]!, "animation")).toBe("none");
    expect(SET_RULES[SET_RULES.length - 1]!.selector, "last in source order, so it wins any tie").toBe(".st.st-frozen *");
    expect((frozen[0]!.selector.match(/\./g) ?? []).length).toBe(2);
  });

  it("the sheet is wired: core/design-sheets.ts imports it (the page gets it)", () => {
    expect(designSheetPaths().some((p) => p === SET_CSS_PATH)).toBe(true);
  });
});

describe("the sheet agrees with the design's own boxes", () => {
  it("both corners: the stack, the lockup under it, the slab slot, the toss card sit where the design declares them", () => {
    let checked = 0;
    for (const corner of ["top", "bottom"] as const) {
      const stack = px(`.st--${corner} .st-stack`, "top");
      expect(stack, `${corner}: the stack's top`).toBe(safeAreaOf(corner).y);
      expect(lockupBoxOf(corner).y, `${corner}: the lockup hangs directly under the box`).toBe(stack + BOX_RULE_H + BOX_HEAD_H + 2 * BOX_ROW_H);
      expect(px(`.st--${corner} .st-moment-slot`, "top"), `${corner}: slab slot`).toBe(slabSlotOf(corner).y);
      expect(px(`.st--${corner} .st-toss`, "top"), `${corner}: toss card`).toBe(tossBoxOf(corner).y);
      checked += 4;
    }
    expect(px(".st-moment-slot", "height")).toBe(SLAB_H);
    expect(px(".st-moment-slot", "width")).toBe(slabSlotOf("top").width);
    expect(px(".st-toss", "height")).toBe(TOSS_H);
    expect(px(".st-box", "max-width"), "the box never outgrows the band the design reserves").toBe(SAFE_W);
    expect(safeAreaOf("top").height).toBe(STACK_H);
    expect(valueOf(".st-moment-slot", "overflow"), "the slab slides out from under its edge").toBe("hidden");
    expect(checked).toBe(8);
  });

  it("the box's own rule, header, rows and lockup are the exports' sizes", () => {
    expect(/^(\d+)px solid /.exec(valueOf(".st-box", "border-top") ?? "")?.[1]).toBe(String(BOX_RULE_H));
    expect(px(".st-head", "height")).toBe(BOX_HEAD_H);
    expect(tokenPx("--st-row-h")).toBe(BOX_ROW_H);
    expect(px(".st-lockup-slot .ovl-lockup", "height")).toBe(LOCKUP_H);
    expect(EDGE_INSET).toBe(px(".st--top .st-stack", "top"));
    expect(EDGE_INSET + STACK_H + (1080 - EDGE_INSET - STACK_H - EDGE_INSET) + EDGE_INSET, "the bottom corner leaves the same inset").toBe(1080);
    expect(safeAreaOf("bottom").y + safeAreaOf("bottom").height).toBe(1080 - EDGE_INSET);
  });

  it("every sport is placed in a corner the design declares (count reported)", () => {
    expect(Object.keys(SET_CORNER).sort()).toEqual(["badminton", "tabletennis", "tennis", "volleyball"]);
  });
});

/** The widest 8-code-point label the box can receive: the widest glyph of the charset x 8 (a loose upper bound: advances only). */
const LABEL_CHARS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝŒŠŽÐÞ/.-' "].filter((c) => c !== " ");

describe("FIT rows, measured with the real font (zero rows is a failure)", () => {
  let rows = 0;
  it("the name column holds the widest 8-code-point label (BOX_NAME_MAX_CHARS) in the sheet's own box", () => {
    expect(BOX_NAME_MAX_CHARS, "premise: the model's cap").toBe(8);
    const widest = LABEL_CHARS.reduce((best, c) => (widthIn(".st-nm", c) > widthIn(".st-nm", best) ? c : best), "A");
    const worst = widthIn(".st-nm", widest.repeat(BOX_NAME_MAX_CHARS));
    const room = tokenPx("--st-name-max") - px(".st-nm", "padding-right");
    console.log(`name column: widest glyph ${widest}, 8 of them ${worst.toFixed(0)}px in ${room}px`);
    expect(worst, `8 x ${widest} fits the name column`).toBeLessThanOrEqual(room);
    rows++;
  });

  it("every figure fits its column: two or three digits, and the advantage word in every locale", () => {
    const digit = [..."0123456789"].reduce((best, c) => (barlowBold.width(c, 57, 0) > barlowBold.width(best, 57, 0) ? c : best), "0");
    // A finished game's figure is two digits at most (badminton caps at 30, a table-tennis or volleyball game is a deuce away from 99); the
    // live points get three.
    expect(barlowBold.width(digit.repeat(2), px(".st-c", "font-size"), 0), "a two-digit finished figure").toBeLessThanOrEqual(tokenPx("--st-set-w"));
    expect(barlowBold.width(digit.repeat(3), px(".st-c--points", "font-size"), 0), "a three-digit live figure").toBeLessThanOrEqual(tokenPx("--st-pts-w"));
    expect(barlowBold.width(digit.repeat(2), px(".st-c--won", "font-size"), 0), "sets won").toBeLessThanOrEqual(tokenPx("--st-won-w"));
    for (const locale of LOCALES) {
      const word = msgOf(locale)("matchCentre.level.advantage").toUpperCase();
      expect(barlowBold.width(word, px(".st-c--points", "font-size"), 0), `${locale}: ${word}`).toBeLessThanOrEqual(tokenPx("--st-pts-w"));
      rows++;
    }
    rows++;
  });

  it("the widest box a sport can draw fits the band the design reserves, every locale's tab included", () => {
    const tabs = LOCALES.map((l) => Math.max(...msgOf(l)("overlay.box.tiebreak").split(" ").map((w) => widthIn(".st-tab", w))) + 2 * 18);
    const tab = Math.max(...tabs);
    const pad = 2 * 24;
    const name = tokenPx("--st-name-max");
    const bestOfs = (sport: string): number[] => {
      const m = moduleOf(sport);
      return [{}, ...Object.values((m.variants ?? {}) as Record<string, unknown>)].map((raw) => (m.configSchema.parse(raw) as { bestOf: number }).bestOf);
    };
    const widest = (sport: string): number => {
      const sets = Math.max(...bestOfs(sport));
      // tennis: (bestOf - 1) finished + the games cell + the points + the tab; table tennis / badminton: (bestOf - 1) finished + points;
      // volleyball: the kit bar + the sets-won cell + the points.
      if (sport === "tennis") return pad + tokenPx("--st-sv-w") + name + sets * tokenPx("--st-set-w") + tab + tokenPx("--st-pts-w");
      if (sport === "volleyball") return pad + tokenPx("--st-sv-w") + tokenPx("--st-bar-col") + name + tokenPx("--st-won-w") + tokenPx("--st-pts-w");
      return pad + tokenPx("--st-sv-w") + name + (sets - 1) * tokenPx("--st-set-w") + tokenPx("--st-pts-w");
    };
    for (const sport of ["tennis", "badminton", "tabletennis", "volleyball"]) {
      const w = widest(sport);
      console.log(`${sport}: widest box ${w}px of ${SAFE_W}px (best of ${Math.max(...bestOfs(sport))})`);
      expect(w, `${sport}: the widest box`).toBeLessThanOrEqual(SAFE_W);
      rows++;
    }
  });

  it("the header's longest line (a deciding game, the timer at 99:59:59) fits its cap in every locale", () => {
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      for (const key of ["overlay.header.set", "overlay.header.game"] as const) {
        const line = `${msg(key, { n: 9 })} · 99:59:59`;
        expect(widthIn(".st-head", line) + 2 * 24, `${locale} ${key}`).toBeLessThanOrEqual(px(".st-head", "max-width"));
        rows++;
      }
    }
  });

  it("every slab word, in every locale, leaves its name room inside the slot: alone, with a set's score, with the longest list MATCH WON writes", () => {
    const slot = px(".st-moment-slot", "width");
    const WORDS: { key: string; score: "none" | "set" | "match" }[] = [
      { key: "overlay.moment.ace", score: "none" },
      { key: "overlay.moment.setWon", score: "set" },
      { key: "overlay.moment.gameWon", score: "set" },
      { key: "overlay.moment.matchWon", score: "match" },
    ];
    // `padding: 0 <right> 0 <left>` (the four-value form: top right bottom left).
    const pad = /^0 (\d+)px 0 (\d+)px$/.exec(valueOf(".st-slab-word", "padding") ?? "");
    expect(pad, "premise: the word block's padding is `0 R 0 L`").not.toBeNull();
    const wordPad = Number(pad![1]) + Number(pad![2]);
    // A set's own score is two digits a side at most ("30-28"); MATCH WON lists `MATCH_SCORE_LIST_MAX` sets at most, at the big
    // slab's smaller score size. The room left must hold the widest 8-code-point label at the slab name's SHRUNK floor: a code is never cut.
    const setScore = widthIn(".st-slab-score", "30\u201328");
    const bigScoreSize = px(".st-slab--big .st-slab-score", "font-size");
    const fiveSets = barlowBold.width(Array(MATCH_SCORE_LIST_MAX).fill("11\u20139").join(" "), bigScoreSize, spacingOf(".st-slab-score"));
    const label = widthIn(".st-slab-text", "W".repeat(BOX_NAME_MAX_CHARS)) * 0.75;
    let widest = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      for (const { key, score } of WORDS) {
        const w = widthIn(".st-slab-word", msg(key, { n: 5 })) + wordPad;
        widest = Math.max(widest, w);
        const scoreW = score === "none" ? 0 : px(".st-slab-score", "margin-left") + (score === "set" ? setScore : fiveSets);
        const room = slot - w - px(".st-slab-text", "padding-left") - scoreW - px(".st-slab", "padding-right");
        expect(room, `${locale} ${key} (${score}): room for the side`).toBeGreaterThanOrEqual(label);
        rows++;
      }
      // The point-state words draw alone: the word block must fit the slot by itself.
      for (const key of ["overlay.moment.breakPoint", "overlay.moment.setPoint", "overlay.moment.gamePoint", "overlay.moment.matchPoint"]) {
        expect(widthIn(".st-slab-word", msg(key)) + wordPad, `${locale} ${key}: alone`).toBeLessThanOrEqual(slot);
        rows++;
      }
    }
    console.log(`slab: widest word block ${widest.toFixed(0)}px, longest MATCH WON list ${fiveSets.toFixed(0)}px of ${slot}px`);
  });

  it("the toss card holds its kicker, its line and a name in every locale", () => {
    const body = px(".st-toss", "max-width") - px(".st-toss-coin", "width") - 30 - (21 + 48) - 6;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      expect(widthIn(".st-toss-kicker", msg("overlay.toss.kicker")), `${locale} kicker`).toBeLessThanOrEqual(body);
      expect(widthIn(".st-toss-line", msg("overlay.toss.servesFirstLine")), `${locale} line`).toBeLessThanOrEqual(body);
      rows += 2;
    }
    expect(px(".st-toss-name", "max-width"), "the name box fits the body").toBeLessThanOrEqual(body);
    expect(px(".st-toss-coin", "width") + 2 * 21, "the coin sits inside the card's height").toBeLessThanOrEqual(TOSS_H);
  });

  it("anti-vacuity: the fit rows ran", () => {
    console.log(`fit rows measured: ${rows}`);
    expect(rows).toBeGreaterThan(50);
  });
});

void dirname;
void fileURLToPath;
void join;
