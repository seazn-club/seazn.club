// Groups 1-2 G5a - the set design's stylesheet: its 30 px floor with NO exemptions, reduced motion, tokens over stray colours, its
// geometry against the design's own boxes, and the FIT rows - every text the box, the slabs and the toss card receive, measured with
// the real font (`assets/fonts`, Barlow Condensed Bold) in every locale's own words, so a word that cannot fit is named here and not on
// a TV. Every declaration is READ from the sheet; every box it must agree with is the design's own export. Counts are reported, and
// zero checked is a failure.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AWARD_REASONS } from "@seazn/engine/core";
import { declaredValue } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { BOX_NAME_MAX_CHARS } from "@/lib/public-site";
import { overlayStartLabel } from "@/lib/overlay-model";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { moduleOf } from "@/server/overlay/__tests__/_ledgers";
import { designSheetPaths } from "../../__tests__/_design-sheets";
import { barlowBold, barlowExtraBold } from "../../clock-goal/__tests__/_font-measure";
import { faceOfWeight } from "../../shared/__tests__/_digit-ink";
import { CLOCK_GOAL_CSS_PATH } from "../../clock-goal/__tests__/_clock-goal-css";
import {
  BOX_DIV_H,
  BOX_H,
  BOX_ROW_H,
  BOX_RULE_H,
  EDGE_INSET,
  LOCKUP_H,
  LOCKUP_W,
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
import { GALLERY_SPONSOR_CARDS, GALLERY_SPONSOR_WITNESS_ID } from "../../../gallery-matrix";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import { FIT_FLOOR } from "../../cricket/fit";
import { HEAD_LINE_MAX_CHARS, evenLines, headLinesOf, headOf } from "../box";
import { HEAD_MAX, NAME_MAX } from "../box-scale";
import { NAME_MAX_CHARS } from "../../shared/names";
import { setDesign } from "../set-design";
import { SET_CSS_PATH, SET_CSS_TEXT, SET_RULES, pxOf, tokenPx, valueOf } from "./_set-css";
import { AWAY, HOME, SET_SPORTS, SIDES, msgOf, point, points, setFrame, startedLedger, uiMsgOf, winMatch, winSet } from "./_set-frames";
import { TEXT_FLOOR_PX, exceptionOf, floorViolation } from "../../../__tests__/_text-floor"; // spec 2026-10-15 4.5 (D9): no overlay text below 30 px at 1920x1080 - bar ONE named exception (owner ruling 2026-12-04: the lockup's PRESENTED BY label, exactly 20)

const LOCALES = ["en", "es", "fr", "nl"] as const;
const px = (selector: string, prop: string): number => pxOf(selector, prop);
const spacingOf = (selector: string): number => {
  const v = valueOf(selector, "letter-spacing");
  return v === undefined ? 0 : Number(/^(-?\d+(?:\.\d+)?)px$/.exec(v)?.[1] ?? Number.NaN);
};
/** The advance width of `text` as `selector` sets it: its font size, letter-spacing, upper-cased where the sheet says so. */
function widthIn(selector: string, text: string): number {
  const shown = valueOf(selector, "text-transform") === "uppercase" ? text.toUpperCase() : text;
  // The face is the weight the sheet sets the text in: the orange cell and the tab are 800 (wider than the 700 the rest are set in).
  const face = valueOf(selector, "font-weight") === "800" ? barlowExtraBold : barlowBold;
  expect(face.missing(shown), `${selector}: the face has every glyph of ${JSON.stringify(shown)}`).toEqual([]);
  return face.width(shown, px(selector, "font-size"), spacingOf(selector));
}

describe("the 30 px text floor (D9), one named exception (the lockup's label, 20 px, owner ruling 2026-12-04)", () => {
  it("every font-size the sheet declares is px >= the floor, in a form the scan can read (count reported)", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    let excepted = 0;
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
      // A FIT size is shrunk to at most `FIT_FLOOR` (75 %, R23): the SHRUNK size is the one held to the floor.
      const shown = m !== null ? Number(m[1]) : Number(fit![1]) * FIT_FLOOR;
      const wrong = floorViolation(rule.selector, shown);
      if (wrong !== undefined) below.push(`${wrong} <- ${size}`);
      if (exceptionOf(rule.selector) !== undefined) excepted++;
    }
    console.log(`set.css font-size declarations checked: ${checked}, held to the one exception instead of the floor: ${excepted}`);
    expect(excepted, "anti-vacuity: the sheet declares the exception's rule once, so the exception is exercised").toBe(1);
    expect(checked, "anti-vacuity: the sheet declares its sizes").toBeGreaterThanOrEqual(15);
    expect(unparsed).toEqual([]);
    expect(below, `rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });

  it("every text selector the design draws is named and read: the label, the cells, the header, the tab, the slab, the toss, the lockup", () => {
    const selectors = [
      ".st-head",
      ".st-nm",
      ".st-c",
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
    for (const s of selectors) {
      if (exceptionOf(s) !== undefined) expect(floorViolation(s, px(s, "font-size")), `${s}: the owner's exception is exactly 20`).toBeUndefined();
      else expect(px(s, "font-size"), s).toBeGreaterThanOrEqual(selectorShrunkFloor(s));
    }
    expect(selectors.length).toBe(14);
    expect(selectors.filter((s) => exceptionOf(s) !== undefined), "exactly one of the named selectors is the exception").toEqual([".st-lockup-slot .ovl-lockup-label"]);
  });
});
/** A FIT selector's shrunk floor: its unshrunk size x FIT_FLOOR must stay at the floor; a plain selector's own size must. */
function selectorShrunkFloor(selector: string): number {
  return /var\(--cx-fit/.test(valueOf(selector, "font-size") ?? "") ? TEXT_FLOOR_PX / FIT_FLOOR : TEXT_FLOOR_PX;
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
    // G6: the countdown on a match screen keeps counting under reduced motion (its digits are a number to read), so the rule spares its three animated
    // classes through `:not(...)` - the same three cricket's own frozen rule spares (`cricket.css` `.cx-frozen .cx-count ...`); the selector outside it is the old one.
    const spared = /:not\(([^)]*)\)/.exec(frozen[0]!.selector);
    expect(spared, "the countdown's classes are spared").not.toBeNull();
    expect(spared![1]!.split(",").map((c) => c.trim()).sort()).toEqual([".cx-count-digits", ".cx-reel-strip", ".cx-shortly"]);
    const bare = frozen[0]!.selector.replace(/:not\([^)]*\)/, "");
    expect(SET_RULES[SET_RULES.length - 1]!.selector, "last in source order, so it wins any tie").toBe(frozen[0]!.selector);
    expect(bare).toBe(".st.st-frozen *");
    expect((bare.match(/\./g) ?? []).length).toBe(2);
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
      expect(lockupBoxOf(corner).y, `${corner}: the lockup hangs directly under the box`).toBe(stack + BOX_RULE_H + 2 * BOX_ROW_H + BOX_DIV_H);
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

  it("the box's own rule, rows, divider, orange cell and lockup are the exports' sizes", () => {
    expect(/^(\d+)px solid /.exec(valueOf(".st-box", "border-top") ?? "")?.[1]).toBe(String(BOX_RULE_H));
    expect(px(".st-head", "height"), "the orange cell's rows are a row high").toBe(BOX_ROW_H);
    expect(tokenPx("--st-row-h")).toBe(BOX_ROW_H);
    expect(tokenPx("--st-div-h")).toBe(BOX_DIV_H);
    expect(px(".st-lockup-slot .ovl-lockup", "height")).toBe(LOCKUP_H);
    expect(EDGE_INSET).toBe(px(".st--top .st-stack", "top"));
    expect(EDGE_INSET + STACK_H + (1080 - EDGE_INSET - STACK_H - EDGE_INSET) + EDGE_INSET, "the bottom corner leaves the same inset").toBe(1080);
    expect(safeAreaOf("bottom").y + safeAreaOf("bottom").height).toBe(1080 - EDGE_INSET);
  });

  it("every sport is placed in a corner the design declares (count reported)", () => {
    expect(Object.keys(SET_CORNER).sort()).toEqual(["badminton", "tabletennis", "tennis", "volleyball"]);
  });
});

describe("the no-subgrid fallback (display: contents) keeps the away row's band", () => {
  /** The class lists of the away row's DIRECT children, from the markup the design draws (a depth scan over its spans). */
  function awayChildren(html: string): string[][] {
    const row = /<div data-testid="ovl-side-away"[^>]*>([\s\S]*?)<\/div>/.exec(html)?.[1];
    if (row === undefined) throw new Error("premise: the away row is drawn");
    const out: string[][] = [];
    let depth = 0;
    for (const m of row.matchAll(/<(\/?)span\b([^>]*)>/g)) {
      if (m[1] === "/") {
        depth--;
        continue;
      }
      if (depth === 0) out.push((/class="([^"]*)"/.exec(m[2]!)?.[1] ?? "").split(/\s+/).filter(Boolean));
      depth++;
    }
    return out;
  }

  it("every cell of the away row that paints no background of its own is painted by the fallback with the row's own band (count reported)", () => {
    const text = SET_CSS_TEXT.replace(/\/\*[\s\S]*?\*\//g, "");
    const block = /@supports not \(grid-template-columns: subgrid\) \{([\s\S]*?)\n\}/.exec(text)?.[1];
    expect(block, "premise: the sheet has the no-subgrid fallback").toBeDefined();
    expect(block, "premise: the fallback flattens the rows").toMatch(/\.st-row\s*\{\s*display:\s*contents;?\s*\}/);
    const band = valueOf(".st-row--away", "background");
    expect(band, "premise: the away row has a band").toMatch(/^rgba\(/);
    // The fallback's own rules: the selectors it paints `band` on.
    const painted = new Set<string>();
    for (const m of block!.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!new RegExp(`background:\\s*${band!.replace(/[()]/g, "\\$&")}`).test(m[2]!)) continue;
      for (const sel of m[1]!.split(",")) painted.add(sel.trim());
    }
    // Every cell the away row can draw, across a frame of each shape: a tennis tie-break (the tab's gap), every sport's plain frame.
    const classLists = new Map<string, string[]>();
    const frames = [
      ...SET_SPORTS.map((sport) => {
        const rig = startedLedger(sport);
        winSet(rig, 0);
        points(rig, "HA");
        return { sport, frame: setFrame(rig) };
      }),
    ];
    const tb = startedLedger("tennis");
    for (let g = 0; g < 6; g++) points(tb, "HHHHAAAA");
    point(tb, 0);
    frames.push({ sport: "tennis", frame: setFrame(tb) });
    const ended = startedLedger("tennis");
    winMatch(ended, 0);
    frames.push({ sport: "tennis", frame: setFrame(ended, { status: "finalized" }) });
    for (const { sport, frame } of frames) {
      for (const list of awayChildren(renderToStaticMarkup(createElement(setDesign(sport).Component, { frame })))) classLists.set(list.join(" "), list);
    }
    expect(classLists.size, "anti-vacuity: the away row's cells were read").toBeGreaterThanOrEqual(7);
    let needing = 0;
    for (const list of classLists.values()) {
      const own = list.some((c) => valueOf(`.${c}`, "background") !== undefined);
      if (own) continue;
      needing++;
      expect(
        list.some((c) => painted.has(`.st-row--away > .${c}`)),
        `${list.join(".")}: no background of its own and the fallback does not paint it (selectors painted: ${[...painted].join(" | ")})`,
      ).toBe(true);
    }
    console.log(`away-row cells: ${classLists.size} shapes, ${needing} need the fallback's band`);
    expect(needing, "anti-vacuity: some cells rely on the row's band").toBeGreaterThanOrEqual(4);
  });
});

/** Every best-of the engine's own module and variants declare for `sport` (the default cfg first). */
const bestOfs = (sport: string): number[] => {
  const m = moduleOf(sport);
  return [{}, ...Object.values((m.variants ?? {}) as Record<string, unknown>)].map((raw) => (m.configSchema.parse(raw) as { bestOf: number }).bestOf);
};

/** The share of the orange cell's cap the longest ended line must leave spare. */
const HEADER_HEADROOM = 0.1;
/** The orange cell's padding, each side (the sheet's). */
const headPad = (): number => Number(/^0 (\d+)px$/.exec(valueOf(".st-head", "padding") ?? "")?.[1]);

/** The widest 12-character name the bug can receive: the widest glyph of the charset x 12 (a loose upper bound: advances only). */
const LABEL_CHARS = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÑÒÓÔÕÖØÙÚÛÜÝŒŠŽÐÞ/.-' "].filter((c) => c !== " ");

describe("FIT rows, measured with the real font (zero rows is a failure)", () => {
  let rows = 0;
  it("the name column holds the widest 12-character name (NAME_MAX_CHARS) in the sheet's own box", () => {
    expect(NAME_MAX_CHARS, "premise: the owner's 12").toBe(12);
    const widest = LABEL_CHARS.reduce((best, c) => (widthIn(".st-nm", c) > widthIn(".st-nm", best) ? c : best), "A");
    const worst = widthIn(".st-nm", widest.repeat(NAME_MAX_CHARS));
    const [, padRight, , padLeft] = (valueOf(".st-nm", "padding") ?? "").split(/\s+/).map((v) => (v === "0" ? 0 : Number(/^(\d+)px$/.exec(v)?.[1])));
    const room = tokenPx("--st-name-max") - padLeft! - padRight!;
    console.log(`name column: widest glyph ${widest}, 12 of them ${worst.toFixed(0)}px in ${room}px`);
    expect(worst, `12 x ${widest} fits the name column`).toBeLessThanOrEqual(room);
    expect(tokenPx("--st-name-max"), "the cap is the token's").toBe(NAME_MAX);
    rows++;
  });

  it("every figure fits its column: two or three digits, and the advantage word in every locale", () => {
    // The figures are set TABULAR (`font-variant-numeric: tabular-nums` on `.st`), every digit the one advance the face's `tnum` gives - wider
    // than the widest proportional digit, which is what this measured before and so under-read a cell by about 3 %.
    // The face is the one the sheet's own `font-weight` draws: the live points are 800 (4 % wider digits than the 700 the other cells are set in).
    const faceAt = (selector: string) => faceOfWeight(valueOf(selector, "font-weight") ?? valueOf(".st-c", "font-weight"));
    // Every cell is the one 30 px (`.st-c`; the modifiers declare no size of their own).
    const digitAt = (selector: string, count: number): number => count * faceAt(selector).tabularDigitWidth(px(".st-c", "font-size"));
    // A finished game's figure is two digits at most (badminton caps at 30, a table-tennis or volleyball game is a deuce away from 99); the
    // live points get three.
    expect(digitAt(".st-c", 2), "a two-digit finished figure").toBeLessThanOrEqual(tokenPx("--st-set-w"));
    expect(digitAt(".st-c--points", 3), "a three-digit live figure").toBeLessThanOrEqual(tokenPx("--st-pts-w"));
    expect(digitAt(".st-c--won", 2), "sets won").toBeLessThanOrEqual(tokenPx("--st-won-w"));
    for (const locale of LOCALES) {
      const word = msgOf(locale)("matchCentre.level.advantage").toUpperCase();
      expect(faceAt(".st-c--points").width(word, px(".st-c", "font-size"), 0), `${locale}: ${word}`).toBeLessThanOrEqual(tokenPx("--st-pts-w"));
      rows++;
    }
    rows++;
  });

  it("the widest box a sport can draw fits the band the design reserves, in play (every locale's tab and its widest live cell) and ended (the orange cell at its cap)", () => {
    const tabs = LOCALES.map((l) => Math.max(...msgOf(l)("overlay.box.tiebreak").split(" ").map((w) => widthIn(".st-tab", w))) + 2 * 12);
    const tab = Math.max(...tabs);
    const name = tokenPx("--st-name-max");
    // In play the orange cell reads a unit and a timer, or the scheduled time and NOT STARTED: the widest of those lines over every locale (the live-lines test below holds
    // each against the cap). An ended match's cell can be as wide as its cap; it has no tab, no live cells.
    const liveLines = LOCALES.flatMap((l) => [msgOf(l)("overlay.header.set", { n: 9 }), msgOf(l)("overlay.header.game", { n: 9 }), "99:59:59", msgOf(l)("overlay.header.notStarted")]);
    const headLive = Math.max(...liveLines.map((line) => widthIn(".st-head", line))) + 2 * headPad();
    const headEnded = tokenPx("--st-head-max");
    const lead = tokenPx("--st-won-w") + tokenPx("--st-sv-w") + name;
    const widest = (sport: string, ended: boolean): number => {
      const sets = Math.max(...bestOfs(sport));
      const head = ended ? headEnded : headLive;
      // tennis, in play: the sets-won cell, (bestOf - 1) finished + the games cell + the tab + the points; ended: bestOf finished, nothing else.
      // table tennis / badminton, in play: (bestOf - 1) finished + the points; ended: bestOf finished. Volleyball: the kit bar and the points (the tally is the left cell).
      if (sport === "tennis") return lead + (ended ? sets * tokenPx("--st-set-w") : sets * tokenPx("--st-set-w") + tab + tokenPx("--st-pts-w")) + head;
      if (sport === "volleyball") return lead + tokenPx("--st-bar-col") + (ended ? 0 : tokenPx("--st-pts-w")) + head;
      return lead + (ended ? sets * tokenPx("--st-set-w") : (sets - 1) * tokenPx("--st-set-w") + tokenPx("--st-pts-w")) + head;
    };
    for (const sport of ["tennis", "badminton", "tabletennis", "volleyball"]) {
      for (const ended of [false, true]) {
        const w = widest(sport, ended);
        console.log(`${sport}${ended ? " ended" : ""}: widest box ${w}px of ${SAFE_W}px (best of ${Math.max(...bestOfs(sport))})`);
        expect(w, `${sport}${ended ? " ended" : " in play"}: the widest box`).toBeLessThanOrEqual(SAFE_W);
        rows++;
      }
    }
  });

  it("the orange cell's live lines (a deciding game, the timer at 99:59:59) and its before-the-start lines (the scheduled time, NOT STARTED) fit its cap in every locale", () => {
    const room = tokenPx("--st-head-max") - 2 * headPad();
    expect(headPad(), "premise: the padding is `0 <x>px`").toBeGreaterThan(0);
    let lines = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      for (const key of ["overlay.header.set", "overlay.header.game"] as const) {
        for (const line of [msg(key, { n: 9 }), "99:59:59"]) {
          expect(widthIn(".st-head", line), `${locale} ${key}: ${line}`).toBeLessThanOrEqual(room);
          lines++;
        }
      }
      // Before the start: the page's own start label (weekday and time, in the reader's language and the venue's zone) over NOT STARTED. Every real label the
      // formatter can make for this locale - each weekday, 24 hourly and half-hourly times, three zones - fits too.
      expect(widthIn(".st-head", msg("overlay.header.notStarted")), `${locale}: NOT STARTED`).toBeLessThanOrEqual(room);
      lines++;
      let labels = 0;
      for (let day = 0; day < 7; day++) {
        for (const minutes of [0, 30, 13 * 60 + 45]) {
          for (const tz of ["UTC", "Pacific/Auckland", "America/Los_Angeles"]) {
            const label = overlayStartLabel(new Date(Date.UTC(2026, 11, 6 + day, 0, minutes)).toISOString(), locale, tz);
            expect(label, `${locale}: a label is made`).not.toBeNull();
            expect(widthIn(".st-head", label!), `${locale} ${tz} day ${day}: ${label}`).toBeLessThanOrEqual(room);
            labels++;
          }
        }
      }
      expect(labels, `${locale}: anti-vacuity: the start labels were measured`).toBe(63);
      lines += labels;
      rows++;
    }
    expect(lines, "anti-vacuity: 4 locales x (4 live + NOT STARTED + 63 labels)").toBe(4 * (4 + 1 + 63));
  });

  it("the orange cell's ENDED lines - every decided / forfeit / walkover / retired / DQ sentence the model words, 8-code-point names, 4 sports x 4 locales, laid over both rows in two halves - fit with real slack", () => {
    // The sentence is the MODEL's (`header.period`, the short form of `result`: `overlayModel` over the page's own templates and forfeit
    // copy), the variants are the engine's and the dictionary's own lists (`AWARD_REASONS`, `decidedOutcomeTemplates`), never typed here.
    // The names in it are the 8-code-point labels (`BOX_NAME_MAX_CHARS`) in the widest glyph the header's face has, so a longer name is
    // the one case it cannot measure. Both sides' names are made of that glyph; the sentence always names HOME.
    const widest = LABEL_CHARS.reduce((best, c) => (widthIn(".st-head", c) > widthIn(".st-head", best) ? c : best), "A");
    const code = widest.repeat(BOX_NAME_MAX_CHARS);
    const sides: typeof SIDES = [
      { id: HOME, name: code, kind: "team", masked: false },
      { id: AWAY, name: widest.repeat(BOX_NAME_MAX_CHARS - 1) + "M", kind: "team", masked: false },
    ];
    const awards = AWARD_REASONS.filter((r) => r !== "bye");
    expect(awards.length, "premise: the engine declares forfeit reasons besides the bye").toBeGreaterThanOrEqual(4);
    // Real slack, not a hair: a tenth of the cap stays spare for the next, longer translation (the worst es line is a "retired from the
    // tournament - win by walkover" sentence, well past the 1000 px the header was first capped at).
    const slack = tokenPx("--st-head-max") * HEADER_HEADROOM;
    let worst = { px: 0, locale: "", sport: "", what: "", text: "" };
    let lines = 0;
    const heads = new Map<string, string[]>();
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const ui = uiMsgOf(locale);
      const methods = Object.keys(decidedOutcomeTemplates(ui).byMethod);
      expect(methods.length, "premise: the dictionary words decided methods").toBeGreaterThan(0);
      const variants: { what: string; outcome: unknown; departed?: "disqualified"; status?: string }[] = [
        { what: "win", outcome: { kind: "win", winner: HOME } },
        ...methods.map((m) => ({ what: `win by ${m}`, outcome: { kind: "win", winner: HOME, method: m } })),
        { what: "tie", outcome: { kind: "tie" } },
        ...awards.map((reason) => ({ what: `award ${reason}`, outcome: { kind: "award", winner: AWAY, loser: HOME, reason } })),
        { what: "withdrew over a disqualified entrant", outcome: { kind: "award", winner: AWAY, loser: HOME, reason: "withdrew" }, departed: "disqualified" as const },
        { what: "double walkover", outcome: { kind: "double_walkover" } },
      ];
      for (const sport of SET_SPORTS) {
        const rig = startedLedger(sport);
        winMatch(rig, 0);
        for (const v of variants) {
          const sideInputs: typeof SIDES = [{ ...sides[0], ...(v.departed === undefined ? {} : { departed: v.departed }) }, sides[1]];
          const frame = setFrame(rig, { msg, ui, sides: sideInputs, status: v.status ?? "finalized", outcome: v.outcome });
          const head = headOf(frame);
          expect(head, `${locale}/${sport}/${v.what}: an ended match with a verdict says how it ended`).not.toBeNull();
          expect(head, `${locale}/${sport}/${v.what}: the head IS the model's short sentence`).toBe(frame.model.header.period);
          // The cell lays a sentence over both rows in two halves (`evenLines`): every word is kept, and the widest half is what the cell must be as wide as.
          const halves = headLinesOf(frame)!;
          expect(halves[1] === null ? halves[0] : `${halves[0]} ${halves[1]}`, `${locale}/${sport}/${v.what}: the halves are the whole sentence, no word lost`).toBe(head!.replace(/\s+/g, " "));
          if (halves[1] !== null) expect(Array.from(head!).length, `${locale}/${sport}/${v.what}: only a sentence past ${HEAD_LINE_MAX_CHARS} characters is split`).toBeGreaterThan(HEAD_LINE_MAX_CHARS);
          const w = Math.max(...halves.filter((l): l is string => l !== null).map((l) => widthIn(".st-head", l))) + 2 * headPad();
          if (w > worst.px) worst = { px: w, locale, sport, what: v.what, text: head! };
          expect(w, `${locale}/${sport}/${v.what}: "${head}"`).toBeLessThanOrEqual(tokenPx("--st-head-max") - slack);
          heads.set(locale, [...(heads.get(locale) ?? []), head!]);
          lines++;
          rows++;
        }
      }
    }
    // R62: the sentences the header airs are the reader's language in es / fr / nl - no English run beside the (made-up) codes.
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const found = englishRunsIn(heads.get(locale)!, forbiddenIn(locale), [sides[0].name, sides[1].name]);
      expect(found.hits, `${locale}: English runs in the header's ended sentences`).toEqual([]);
      scanned += found.scanned;
    }
    expect(scanned, "anti-vacuity: the sentences were scanned").toBeGreaterThan(100);
    console.log(`header ended lines checked: ${lines}; worst ${worst.px.toFixed(0)}px (${worst.locale}/${worst.sport}/${worst.what}: "${worst.text}") of ${tokenPx("--st-head-max")}px, slack held ${slack.toFixed(0)}px`);
    expect(lines, "anti-vacuity: 4 locales x 4 sports x every variant").toBeGreaterThanOrEqual(4 * 4 * (3 + awards.length));
    expect(tokenPx("--st-head-max"), "the cap is the token's").toBe(HEAD_MAX);
  });

  it("every slab word, in every locale, leaves its name room inside the slot: alone, with a set's score, with MATCH WON's sets tally (winner first)", () => {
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
    // A set's own score is two digits a side at most ("30-28"). MATCH WON's is the sets TALLY, winner first, at the big slab's smaller score
    // size: the most sets any sport's best-of can ask a winner for (the engine's own `bestOf`s) against one fewer, in the widest digit.
    const setScore = widthIn(".st-slab-score", "30\u201328");
    const bigScoreSize = px(".st-slab--big .st-slab-score", "font-size");
    const need = Math.max(...SET_SPORTS.flatMap((s) => bestOfs(s)).map((b) => Math.ceil(b / 2)));
    const digit = [..."0123456789"].reduce((best, c) => (barlowBold.width(c, bigScoreSize, 0) > barlowBold.width(best, bigScoreSize, 0) ? c : best), "0");
    const tally = barlowBold.width(`${digit.repeat(String(need).length)}\u2013${digit.repeat(String(need - 1).length)}`, bigScoreSize, spacingOf(".st-slab-score"));
    // The widest 8-code-point label at the slab name's full size (MATCH WON: the big slab keeps a team's code whole, never shrunk) and at
    // its SHRUNK floor (a set slab: a code is never cut).
    const labelFull = widthIn(".st-slab-text", "W".repeat(BOX_NAME_MAX_CHARS));
    const labelFloor = labelFull * FIT_FLOOR;
    let widest = 0;
    let narrowest = Number.POSITIVE_INFINITY;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      for (const { key, score } of WORDS) {
        const w = widthIn(".st-slab-word", msg(key, { n: 5 })) + wordPad;
        widest = Math.max(widest, w);
        const scoreW = score === "none" ? 0 : px(".st-slab-score", "margin-left") + (score === "set" ? setScore : tally);
        const room = slot - w - px(".st-slab-text", "padding-left") - scoreW - px(".st-slab", "padding-right");
        expect(room, `${locale} ${key} (${score}): room for the side at the floor`).toBeGreaterThanOrEqual(labelFloor);
        if (score === "match") {
          narrowest = Math.min(narrowest, room);
          expect(room, `${locale} ${key}: MATCH WON's name is not squeezed - the code keeps its full size`).toBeGreaterThanOrEqual(labelFull);
        }
        rows++;
      }
      // The point-state words draw alone: the word block must fit the slot by itself.
      for (const key of ["overlay.moment.breakPoint", "overlay.moment.setPoint", "overlay.moment.gamePoint", "overlay.moment.matchPoint"]) {
        expect(widthIn(".st-slab-word", msg(key)) + wordPad, `${locale} ${key}: alone`).toBeLessThanOrEqual(slot);
        rows++;
      }
    }
    console.log(`slab: widest word block ${widest.toFixed(0)}px, MATCH WON tally ${tally.toFixed(0)}px, name room left in the narrowest locale ${narrowest.toFixed(0)}px of ${slot}px (a full-size code needs ${labelFull.toFixed(0)}px)`);
  });

  it("the title lockup's name: 'Acme Building Supplies Ltd' and the gallery's 43-character name show WHOLE in every locale; only a name past the room is cut", () => {
    const four = (selector: string, prop: string): { top: number; right: number; bottom: number; left: number } => {
      const v = (valueOf(selector, prop) ?? "").trim().split(/\s+/).map((p) => (p === "0" ? 0 : Number.parseFloat(p)));
      expect(v.length, `premise: ${selector} { ${prop} } is the four-value form`).toBe(4);
      const [top, right, bottom, left] = v as [number, number, number, number];
      return { top, right, bottom, left };
    };
    const LOCK = ".st-lockup-slot .ovl-lockup";
    const pad = four(LOCK, "padding");
    const gap = px(LOCK, "gap");
    const logo = px(".st-lockup-slot .ovl-lockup-logo", "width");
    expect(px(".st-lockup-slot .ovl-lockup-mono", "width"), "the monogram is the logo's width too").toBe(logo);
    // The slot is the design's own box (`lockupBoxOf`, applied inline by the design): the lockup's whole width is the name's room plus the
    // padding, the label, the plate and the two gaps between them.
    const slot = lockupBoxOf("top").width;
    expect(lockupBoxOf("bottom").width, "both corners hang the same lockup").toBe(slot);
    const sample = "Acme Building Supplies Ltd";
    const long = GALLERY_SPONSOR_CARDS[0]!.name;
    expect([...long], "premise: the brief's realistic long name").toHaveLength(43);
    const witness = GALLERY_SPONSOR_CARDS.find((c) => c.id === GALLERY_SPONSOR_WITNESS_ID)!.name;
    let checked = 0;
    for (const locale of LOCALES) {
      const label = widthIn(".st-lockup-slot .ovl-lockup-label", msgOf(locale)("overlay.sponsor.presentedBy"));
      const room = slot - pad.left - pad.right - label - logo - 2 * gap;
      const nameW = (text: string): number => widthIn(".st-lockup-slot .ovl-lockup-name", text);
      console.log(`lockup ${locale}: label ${label.toFixed(0)}px, name room ${room.toFixed(0)}px; Acme ${nameW(sample).toFixed(0)}px, 43 chars ${nameW(long).toFixed(0)}px, longest allowed ${nameW(witness).toFixed(0)}px`);
      expect(nameW(sample), `${locale}: "${sample}" is whole`).toBeLessThanOrEqual(room);
      expect(nameW(long), `${locale}: the 43-character name is whole`).toBeLessThanOrEqual(room);
      // The cut is real, not unreachable: the longest name an organiser can enter (80 characters) is the one that ellipsises.
      expect(nameW(witness), `${locale}: the longest allowed name is the one cut`).toBeGreaterThan(room);
      checked += 3;
      rows += 3;
    }
    expect(checked, "anti-vacuity: 3 names x 4 locales").toBe(12);
  });

  it("the lockup spans the band the design reserves and hits nothing: inside the safe area, clear of the slab slot and the toss card", () => {
    const apart = (a: { y: number; height: number }, b: { y: number; height: number }): boolean => a.y + a.height <= b.y || b.y + b.height <= a.y;
    let checked = 0;
    for (const corner of ["top", "bottom"] as const) {
      const lock = lockupBoxOf(corner);
      const band = safeAreaOf(corner);
      expect(lock.width, `${corner}: the lockup takes the band's whole width`).toBe(band.width);
      expect(lock.width).toBe(LOCKUP_W);
      expect(LOCKUP_W, "never wider than the band the scene cards keep clear of").toBeLessThanOrEqual(SAFE_W);
      expect(lock.x).toBeGreaterThanOrEqual(band.x);
      expect(lock.x + lock.width).toBeLessThanOrEqual(band.x + band.width);
      expect(lock.y, `${corner}: it hangs directly under the box`).toBe(band.y + BOX_H);
      expect(apart(lock, slabSlotOf(corner)), `${corner}: clear of the slab slot`).toBe(true);
      expect(apart(lock, tossBoxOf(corner)), `${corner}: clear of the toss card`).toBe(true);
      checked += 6;
    }
    expect(checked).toBe(12);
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
