// Groups 1-2 G6 review I-2 — the Starting soon card FITS the region the core hands it, summed child by child.
//
// The defect (Chrome-measured by the review, real font): on a set design's canvas the sponsor carousel's banner narrows the card region
// to `cardRegionBeside` = 536 px, and the card's natural height was 607 px - `.gs-card` is `max-height: 100%; overflow: hidden` and its
// children were flex-shrinkable, so the pill shrank 55 -> 23 px and the schedule line 49 -> 13 px (a doubles pair: 15 px and 4 px,
// the line invisible). Node has no layout, so this is the next best thing and it is NOT a guess about a browser: every child of the
// plate is a ONE-LINE `.cx-fit` box (nowrap, so its height is its CSS line-height + padding), a fixed-height box (a row, a tile) or the
// countdown's grid (a stack of `line-height: normal` lines and one em-tall reel row), and `line-height: normal` of the page's face is
// read off the font file (`hhea`: ascent + descent + gap). The heights come from the SHEETS the page loads (`scene-cards.css`,
// `cricket.css`) and the markup the REAL component renders - never from numbers typed here - and the region from each design's own
// declared geometry (`cardRegionFor(sceneCardSafeArea)`, then `cardRegionBeside(region, sponsorSlots.banner)`).
//
// The model is deliberately a touch pessimistic (the review's browser read 607 where the same model says ~625 for the old sheet), so a
// green here is a card that fits with room to spare, and it fails the moment a child grows past the region again. What only a browser
// can settle - the Fit scale that a very long name lands on, a font that falls back - stays the captures' (reported, not claimed).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { declaredValue, parseCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { cardRegionBeside, cardRegionFor } from "../../../canvas-geometry";
import { FIT_FLOOR } from "../../cricket/fit";
import { SPORTS, started } from "../../clock-goal/__tests__/_break-frames";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { group1Frame } from "../../clock-goal/__tests__/_group1-frames";
import type { ClockGoalSport } from "../../clock-goal/clock-goal-design";
import { designFor } from "../../index";
import { SET_SPORTS, setFrame, startedLedger, uiMsgOf } from "../../set/__tests__/_set-frames";
import type { OverlayFrame } from "../../types";
import { msgOf } from "../../clock-goal/__tests__/_group1-frames";

const HERE = dirname(fileURLToPath(import.meta.url));
const SHEET: readonly CssRule[] = parseCss(readFileSync(join(HERE, "../scene-cards.css"), "utf8"));
const CRICKET: readonly CssRule[] = parseCss(readFileSync(join(HERE, "../../cricket/cricket.css"), "utf8"));
const LOCALES = ["en", "es", "fr", "nl"] as const;
const ALL = [...SPORTS, ...SET_SPORTS] as const;
const isSet = (s: string): boolean => (SET_SPORTS as readonly string[]).includes(s);
const UPCOMING = ".gs-card--upcoming";
/** Room the model leaves for the browser: the plate holds at most eight boxes whose height is fractional (a `line-height: normal` line is 43.2 or 36 px, the
 *  countdown's digit gap 9.6) and each rounds to a whole pixel when painted. A card that sums to the region's last pixel is a card one rounding from clipping
 *  (review mutant F9: the old padding summed to 535.2 in a 536 region and passed), so the sum must clear the region by this much. */
const ROUNDING_SLACK_PX = 8;

/** The last declaration of `prop` among the rules whose selector is exactly one of `selectors` (the cascade for equal-or-rising specificity:
 *  `selectors` is listed in increasing specificity, a later selector's declaration beats an earlier one's). */
function declared(rules: readonly CssRule[], prop: string, ...selectors: string[]): string | undefined {
  let found: string | undefined;
  for (const sel of selectors) for (const r of rules) if (r.selector === sel) found = declaredValue(r, prop) ?? found;
  return found;
}
const px = (v: string | undefined, what: string): number => {
  const m = v === undefined ? null : /^(-?\d+(?:\.\d+)?)px$/.exec(v.trim()) ?? /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(v.trim());
  if (m === null) throw new Error(`premise: ${what} is a px value in the sheet (got ${String(v)})`);
  return Number(m[1]);
};
/** `padding: 3px 21px` -> [top, bottom]; one, two, three or four values, as CSS reads them. */
function padY(v: string | undefined, what: string): [number, number] {
  if (v === undefined) return [0, 0];
  const p = v.trim().split(/\s+/).map((x) => px(x === "0" ? "0px" : x, what));
  return [p[0]!, p[2] ?? p[0]!];
}
const lineHeight = (rules: readonly CssRule[], sel: string, override?: string): number => px(declared(rules, "line-height", sel, ...(override ? [override] : [])), `${sel} line-height`);

/** Height of one plate child, from its class and the markup it carries. Anything not modelled is a thrown premise: a child added to the card
 *  must be given a height here before the sum can pass (an unmodelled child would let the sum read short). */
function childHeight(cls: string, html: string): number {
  const first = cls.split(/\s+/)[0]!;
  switch (first) {
    case "cx-fit": {
      // A one-line Fit box: the class list names which (`cx-fit gs-pill` / `gs-sched`).
      if (!/\bcx-fit\b/.test(cls)) throw new Error(`premise: ${cls} is a one-line fit box`);
      if (/\bgs-pill\b/.test(cls)) {
        const [t, b] = padY(declared(SHEET, "padding", ".gs-pill", `${UPCOMING} .gs-pill`), ".gs-pill padding");
        return lineHeight(SHEET, ".gs-pill") + t + b;
      }
      if (/\bgs-sched\b/.test(cls)) return lineHeight(SHEET, ".gs-sched");
      throw new Error(`premise: no height model for the fit box "${cls}"`);
    }
    case "gs-tiles": {
      const tile = px(declared(SHEET, "height", ".gs-tile", `${UPCOMING} .gs-tile`), ".gs-tile height");
      const gap = px(declared(SHEET, "gap", ".gs-team"), ".gs-team gap");
      const [t, b] = padY(declared(SHEET, "padding", ".gs-team-name"), ".gs-team-name padding");
      return tile + gap + t + b + lineHeight(SHEET, ".gs-team-name");
    }
    case "gs-rows": {
      const row = px(declared(SHEET, "height", ".gs-row", `${UPCOMING} .gs-row`), ".gs-row height");
      const vs = px(declared(SHEET, "height", ".gs-vsr", `${UPCOMING} .gs-vsr`), ".gs-vsr height");
      return 2 * row + vs;
    }
    case "gs-big":
      return lineHeight(SHEET, ".gs-big");
    case "cx-count": {
      // The digits' column (startsin line, the reel row at the card's own digit size, the unit labels) and STARTING SHORTLY share one grid cell.
      const reel = px(declared(SHEET, "font-size", ".cx-reel", `${UPCOMING} .cx-reel`) ?? declared(CRICKET, "font-size", ".cx-reel"), "the reel's font-size");
      const startsin = barlowBold.lineHeightNormal(px(declared(CRICKET, "font-size", ".cx-sn-startsin"), ".cx-sn-startsin font-size"));
      const gap = px(declared(CRICKET, "gap", ".cx-count-digits"), ".cx-count-digits gap");
      const labelMargin = px(declared(CRICKET, "margin-top", ".cx-count-label"), ".cx-count-label margin-top");
      const label = barlowBold.lineHeightNormal(px(declared(CRICKET, "font-size", ".cx-count-label"), ".cx-count-label font-size"));
      const digits = startsin + gap + reel + labelMargin + label;
      const shortly = px(declared(CRICKET, "font-size", ".cx-shortly"), ".cx-shortly font-size") * Number(declared(CRICKET, "line-height", ".cx-shortly"));
      expect(html, "the countdown is the cricket face").toContain("cx-count-digits");
      return Math.max(digits, shortly);
    }
    default:
      throw new Error(`premise: no height model for the plate child "${cls}"`);
  }
}

/** The plate's direct children (class attribute of each), from the real component's markup: a tag walk, depth-counted. */
function plateChildren(html: string): string[] {
  const open = /<div data-testid="gs-scene-card"[^>]*>/.exec(html);
  if (open === null) throw new Error("premise: the card's plate is in the markup");
  const out: string[] = [];
  let depth = 1;
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*?)(\/?)>/g;
  tag.lastIndex = open.index + open[0].length;
  for (let m = tag.exec(html); m !== null && depth > 0; m = tag.exec(html)) {
    if (m[1] === "/") {
      depth--;
      continue;
    }
    if (m[4] === "/") continue;
    if (depth === 1) out.push(/class="([^"]*)"/.exec(m[3]!)?.[1] ?? "");
    depth++;
  }
  return out;
}

/** The natural height of the Starting soon plate: border + padding + every child + the gaps between them. */
function plateHeight(html: string): { total: number; children: number } {
  const children = plateChildren(html);
  const border = px(declared(SHEET, "border-top", ".gs-card")?.split(/\s+/)[0], ".gs-card border-top");
  const [pt, pb] = padY(declared(SHEET, "padding", ".gs-card", `${UPCOMING}`), ".gs-card padding");
  const gap = px(declared(SHEET, "margin-top", ".gs-card > * + *", `${UPCOMING} > * + *`), "the child gap");
  const heights = children.map((c) => childHeight(c, html));
  return { total: border + pt + pb + heights.reduce((a, b) => a + b, 0) + gap * (heights.length - 1), children: heights.length };
}

type Kind = "teams" | "singles" | "pairs";
type State = "countdown" | "startingSoon" | "cancelled";
const STATES: readonly State[] = ["countdown", "startingSoon", "cancelled"];

function upcomingFrame(sport: (typeof ALL)[number], locale: (typeof LOCALES)[number], kind: Kind, state: State): OverlayFrame {
  const msg = msgOf(locale);
  const base = isSet(sport) ? setFrame(startedLedger(sport as (typeof SET_SPORTS)[number]), { status: "scheduled", msg, ui: uiMsgOf(locale) }) : group1Frame(started(sport as ClockGoalSport), { status: "scheduled", msg });
  const sides =
    kind === "teams"
      ? base.model.sides
      : kind === "singles"
        ? ([
            { ...base.model.sides[0], kind: "person" as const, name: "Nkechi Okonkwo-Fernandez", masked: false },
            { ...base.model.sides[1], kind: "person" as const, name: "Ike Varga", masked: false },
          ] as typeof base.model.sides)
        : ([
            { ...base.model.sides[0], kind: "pair" as const, name: "Nkechi Okonkwo-Fernandez / Rory Penn-Ashworth", masked: false },
            { ...base.model.sides[1], kind: "pair" as const, name: "Ike Varga / Rory Penn", masked: false },
          ] as typeof base.model.sides);
  return {
    ...base,
    // The worst case on every line: a competition and stage on the pill, a start label on the schedule line.
    model: { ...base.model, sides, slateMeta: { competition: "Harbour Under 14s League", stage: "Matchday 6" }, header: { ...base.model.header, context: "Sat 5 Dec · 15:30" } },
    live: { ...base.live, scheduledAtMs: state === "startingSoon" ? undefined : Date.UTC(2026, 11, 5, 15, 30), status: state === "cancelled" ? "cancelled" : base.live.status },
    scene: { scene: "starting", card: "upcoming" } as never,
  };
}
const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));

describe("Starting soon fits its region, child by child (G6 review I-2)", () => {
  it("premise: the model reads the house face's own metrics and the region the core narrows to is the constant the review measured", () => {
    expect(barlowBold.useTypoMetrics, "Barlow Condensed asks for its typo metrics, so `line-height: normal` is the hhea line on every platform").toBe(true);
    expect(barlowBold.lineHeightNormal(100)).toBeGreaterThan(100);
    const heights = ALL.map((s) => {
      const d = designFor(s);
      const region = cardRegionFor(d.sceneCardSafeArea)!;
      return (cardRegionBeside(region, d.sponsorSlots.banner) ?? region).height;
    });
    expect(Math.min(...heights), "the tightest design's budget is a set design's beside-the-banner region (536 px at review time)").toBeLessThan(Math.max(...heights));
  });

  it("every sport x locale x pairing x state: the sum of the plate's children (and its border, padding and gaps) is within the region the core hands the card - with and without the carousel", () => {
    let checked = 0;
    let tightest = Infinity;
    const worst: Record<string, number> = {};
    for (const sport of ALL) {
      const d = designFor(sport);
      const region = cardRegionFor(d.sceneCardSafeArea)!;
      const beside = cardRegionBeside(region, d.sponsorSlots.banner);
      // The card stands in the narrowed region while the carousel shows; with no room beside the banner the carousel is not mounted and the
      // card has the whole region. The tighter of the two is the one to fit.
      const budget = Math.min(region.height, beside?.height ?? region.height);
      const kinds: Kind[] = isSet(sport) ? ["teams", "singles", "pairs"] : ["teams"];
      for (const locale of LOCALES) {
        for (const kind of kinds) {
          for (const state of STATES) {
            const html = draw(upcomingFrame(sport, locale, kind, state));
            const { total, children } = plateHeight(html);
            expect(children, `${sport}/${locale}/${kind}/${state}: the plate draws its children (pill, pairing, countdown or headline, schedule)`).toBeGreaterThanOrEqual(3);
            expect(total, `${sport}/${locale}/${kind}/${state}: plate ${total.toFixed(1)} px in a ${budget} px region (keeping ${ROUNDING_SLACK_PX} px of rounding room)`).toBeLessThanOrEqual(budget - ROUNDING_SLACK_PX);
            tightest = Math.min(tightest, budget - total);
            worst[sport] = Math.max(worst[sport] ?? 0, total);
            checked++;
          }
        }
      }
    }
    const expected = (SPORTS.length * 1 + SET_SPORTS.length * 3) * LOCALES.length * STATES.length;
    expect(checked, "anti-vacuity: every variant was summed").toBe(expected);
    expect(tightest, `the tightest variant keeps room: ${JSON.stringify(worst)}`).toBeGreaterThanOrEqual(ROUNDING_SLACK_PX);
  });

  it("the digit size is the R23 rung of the cricket face's own (FIT_FLOOR x its 108 px), and no plate child may be squeezed by a neighbour", () => {
    const base = px(declared(CRICKET, "font-size", ".cx-reel"), ".cx-reel font-size");
    expect(px(declared(SHEET, "font-size", `${UPCOMING} .cx-reel`), "the card's reel size")).toBeCloseTo(base * FIT_FLOOR, 0);
    expect(declared(SHEET, "flex-shrink", ".gs-card > *"), "a child never gives up height").toBe("0");
  });
});
