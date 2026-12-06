// Per-sport overlay group 3 H11 - every match card of the "other" design FITS the region the core hands it, summed child by child, for every sport x locale x card (R59 f).
//
// The same model as `shared/__tests__/scene-fit-budget.test.ts` (G6 review I-2: a plate that outgrows its region is clipped or squeezes a line): every child of the plate is a ONE-LINE `.cx-fit` box
// (nowrap, so its height is its CSS line-height), a fixed-height box (the header, a tile, a side row), a stack of those, or the countdown's grid (a stack of `line-height: normal` lines and one
// em-tall reel row; `normal` is read off the house face's own metrics). The heights come from the SHEETS the page loads (`other.css`, `cricket.css`) and the markup the REAL design renders -
// never from numbers typed here - and the region from the design's own declared geometry (`cardRegionFor(sceneCardSafeArea)`, then `cardRegionBeside(region, sponsorSlots.banner)` for the two
// cards that share the picture with the scene carousel's banner: Starting soon and Reconnecting). The model is deliberately a touch pessimistic, so a green here is a card that fits with room to
// spare, and an unmodelled child is a THROWN premise (a child added to a card must be given a height before the sum can pass). What only a browser settles - the Fit scale a very long name lands on,
// a font that falls back - is the captures' and the gallery's.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { declaredValue, parseCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { cardRegionBeside, cardRegionFor } from "../../../canvas-geometry";
import { barlowBold } from "../../clock-goal/__tests__/_font-measure";
import { designFor } from "../../index";
import type { OverlayFrame } from "../../types";
import { AWAY, LOCALES } from "./_other-frames";
import {
  ABANDONED, ENDED, FINAL, DECIDED, RECONNECTING, RESULT, SCHEDULED, SPORTS, STARTING, frameOfRig, withScene, type Sport,
} from "./_scene-frames";
import {
  carromThreeGames, carromWon, chessDrawn, chessTiebreakWon, chessWithdrawn, chessWon, genericScoreDrawn, genericWinLossDrawn, genericWon,
} from "./_scene-rigs";
import { OTHER_RULES } from "./_other-css";
import { forfeitTag, NO_LEDGER } from "@/lib/forfeit-tag";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";

const HERE = dirname(fileURLToPath(import.meta.url));
const CRICKET: readonly CssRule[] = parseCss(readFileSync(join(HERE, "../../cricket/cricket.css"), "utf8"));
/** Room the model leaves for the browser: a `line-height: normal` line is 43.2 or 36 px and each box rounds to a whole pixel when painted (the G6 review's own margin). */
const ROUNDING_SLACK_PX = 8;

/** The last declaration of `prop` among the rules whose selector is exactly one of `selectors` (listed in rising specificity: a later selector's declaration beats an earlier one's). */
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
/** `padding: 12px 48px 18px` -> [top, bottom]; one, two, three or four values, as CSS reads them. */
function padY(v: string | undefined, what: string): [number, number] {
  if (v === undefined) return [0, 0];
  const p = v.trim().split(/\s+/).map((x) => px(x === "0" ? "0px" : x, what));
  return [p[0]!, p[2] ?? p[0]!];
}
const own = (sel: string, prop: string, ...more: string[]): string | undefined => declared(OTHER_RULES, prop, sel, ...more);
const lineHeight = (sel: string, ...more: string[]): number => px(own(sel, "line-height", ...more), `${sel} line-height`);

/** Height of one plate child, from its class list and the markup it carries. Anything not modelled is a thrown premise. */
function childHeight(cls: string, card: string, html: string): number {
  const first = cls.split(/\s+/)[0]!;
  switch (first) {
    case "ot-sc-hd":
      return px(own(".ot-sc-hd", "height"), ".ot-sc-hd height");
    case "ot-sc-teams":
      return px(own(".ot-sc-tile", "height"), ".ot-sc-tile height") + px(own(".ot-sc-team", "gap"), ".ot-sc-team gap") + lineHeight(".ot-sc-name");
    case "ot-sc-count": {
      // The digits' column (startsin line, the reel row at the card's own digit size, the unit labels) and STARTING SHORTLY share one grid cell; then the schedule line when the page names a start.
      const reel = px(own(".ot-sc-card--upcoming .cx-reel", "font-size") ?? declared(CRICKET, "font-size", ".cx-reel"), "the reel's font-size");
      const startsin = barlowBold.lineHeightNormal(px(declared(CRICKET, "font-size", ".cx-sn-startsin"), ".cx-sn-startsin font-size"));
      const gap = px(declared(CRICKET, "gap", ".cx-count-digits"), ".cx-count-digits gap");
      const labelMargin = px(declared(CRICKET, "margin-top", ".cx-count-label"), ".cx-count-label margin-top");
      const label = barlowBold.lineHeightNormal(px(declared(CRICKET, "font-size", ".cx-count-label"), ".cx-count-label font-size"));
      const shortly = px(declared(CRICKET, "font-size", ".cx-shortly"), ".cx-shortly font-size") * Number(declared(CRICKET, "line-height", ".cx-shortly"));
      expect(html, "the countdown is the cricket face").toContain("cx-count-digits");
      const sched = html.includes("ot-sc-sched") ? px(own(".ot-sc-count", "gap"), ".ot-sc-count gap") + lineHeight(".ot-sc-sched") : 0;
      return Math.max(startsin + gap + reel + labelMargin + label, shortly) + sched;
    }
    case "ot-sc-headbox": {
      // The headline: the scoreline / sentence ladder (a one-line fit box), or a plain word.
      const inner = /class="cx-fit ([^"]*)"/.exec(html.slice(html.indexOf(cls)))?.[1] ?? "";
      if (/\bot-sc-title\b/.test(inner)) return lineHeight(".ot-sc-title");
      if (/\bot-sc-sentence\b/.test(inner)) return lineHeight(".ot-sc-sentence");
      if (/\bot-sc-plain--big\b/.test(inner)) return lineHeight(".ot-sc-plain--big");
      if (/\bot-sc-plain--muted\b/.test(inner)) return lineHeight(".ot-sc-plain--muted");
      if (/\bot-sc-plain\b/.test(inner)) return lineHeight(".ot-sc-plain");
      throw new Error(`premise: no height model for the headline "${inner}" (${card})`);
    }
    case "ot-sc-cells": {
      const border = px(own(".ot-sc-cells", "border-top")?.split(/\s+/)[0], ".ot-sc-cells border-top");
      const [pt, pb] = padY(own(".ot-sc-cell", "padding"), ".ot-sc-cell padding");
      return border + pt + pb + lineHeight(".ot-sc-cell-label") + px(own(".ot-sc-cell-value", "margin-top"), ".ot-sc-cell-value margin-top") + lineHeight(".ot-sc-cell-value");
    }
    case "ot-sc-sides":
      return 2 * px(own(".ot-sc-side", "height"), ".ot-sc-side height") + px(own(".ot-sc-sides", "gap"), ".ot-sc-sides gap");
    case "ot-sc-kicker":
      return lineHeight(".ot-sc-kicker");
    case "ot-sc-rc":
      return Math.max(px(own(".ot-sc-lamp", "height"), ".ot-sc-lamp height"), lineHeight(".ot-sc-pairing") + lineHeight(".ot-sc-line"));
    default:
      throw new Error(`premise: no height model for the plate child "${cls}" (${card})`);
  }
}

/** The plate's direct children (class attribute of each), from the real design's markup: a tag walk, depth-counted. */
function plateChildren(html: string): string[] {
  const open = /<div data-testid="ot-sc-card"[^>]*>/.exec(html);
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
    // a void element (`<br>`) never nests; none is drawn on the plate
    depth++;
  }
  return out;
}

/** The natural height of a plate: border + padding + every child + the gaps between them. `card` selects the card's own padding and gap (Starting soon is the tightest). */
function plateHeight(html: string, card: string): { total: number; children: number } {
  const children = plateChildren(html);
  const border = px(own(".ot-sc-card", "border-top")?.split(/\s+/)[0], ".ot-sc-card border-top");
  const variant = `.ot-sc-card--${card}`;
  const [pt, pb] = padY(own(".ot-sc-card", "padding", variant), ".ot-sc-card padding");
  const gap = px(own(".ot-sc-card > * + *", "margin-top", `${variant} > * + *`), "the child gap");
  const heights = children.map((c) => childHeight(c, card, html));
  return { total: border + pt + pb + heights.reduce((a, b) => a + b, 0) + gap * (heights.length - 1), children: heights.length };
}

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));

/** Each card at its WORST: the long competition and stage on the pill, a start label on the schedule line, a long pair of names, the richest result each sport can draw. */
interface Case {
  name: string;
  card: "upcoming" | "result" | "ended" | "reconnecting";
  /** The core narrows the region beside the carousel's banner for these two cards. */
  beside: boolean;
  frame: (sport: Sport, locale: (typeof LOCALES)[number]) => OverlayFrame;
}
const LONG = { competition: "Harbour Under 14s League", stage: "Matchday 6" } as const;
const WITH_META = (f: OverlayFrame): OverlayFrame => ({ ...f, model: { ...f.model, slateMeta: { ...LONG } } });
const startingOf = (sport: Sport, locale: (typeof LOCALES)[number], over: Partial<OverlayFrame["live"]>, header?: string): OverlayFrame => {
  const base = WITH_META(frameOfRig(sport, SCHEDULED[sport](), "scheduled", locale));
  return withScene({ ...base, live: { ...base.live, ...over }, model: header === undefined ? base.model : { ...base.model, header: { ...base.model.header, context: header } } }, STARTING);
};
const CASES: readonly Case[] = [
  { name: "starting: countdown + start label", card: "upcoming", beside: true, frame: (s, l) => startingOf(s, l, { scheduledAtMs: Date.UTC(2026, 11, 5, 15, 30) }, "Sat 5 Dec · 15:30") },
  { name: "starting: no start time", card: "upcoming", beside: true, frame: (s, l) => startingOf(s, l, { scheduledAtMs: undefined }) },
  { name: "starting: cancelled", card: "upcoming", beside: true, frame: (s, l) => startingOf(s, l, { scheduledAtMs: undefined, status: "cancelled" }) },
  { name: "result", card: "result", beside: false, frame: (s, l) => withScene(WITH_META(frameOfRig(s, DECIDED[s](), "finalized", l)), RESULT) },
  { name: "stream ended: decided", card: "result", beside: false, frame: (s, l) => withScene(WITH_META(frameOfRig(s, DECIDED[s](), "finalized", l)), FINAL) },
  { name: "stream ended: abandoned", card: "result", beside: false, frame: (s, l) => withScene(WITH_META(frameOfRig(s, ABANDONED[s](), "abandoned", l)), FINAL) },
  { name: "stream ended: undecided", card: "ended", beside: false, frame: (s, l) => withScene(WITH_META(frameOfRig(s, SCHEDULED[s](), "in_play", l)), ENDED) },
  { name: "reconnecting", card: "reconnecting", beside: true, frame: (s, l) => withScene(WITH_META(frameOfRig(s, SCHEDULED[s](), "in_play", l)), RECONNECTING) },
];
/** The richest decided cards each sport draws (a tie-break sentence, three games and the queens, a draw flag): the tallest the Result gets. */
const RICHEST: Record<Sport, readonly (() => LedgerRig)[]> = {
  boardgame: [chessWon, chessDrawn, chessTiebreakWon, chessWithdrawn],
  carrom: [carromWon, carromThreeGames],
  generic: [() => genericWon("score"), () => genericWon("win_loss"), genericScoreDrawn, genericWinLossDrawn],
};

describe("every match card fits the region the core hands it, child by child (R59 f)", () => {
  it("each sport x locale x card: the sum of the plate's children (and its border, padding and gaps) is within the region - the narrowed one beside the banner for Starting soon / Reconnecting (counted)", () => {
    let checked = 0;
    let tightest = Infinity;
    const worst: Record<string, number> = {};
    for (const sport of SPORTS) {
      const design = designFor(sport);
      const region = cardRegionFor(design.sceneCardSafeArea)!;
      const beside = cardRegionBeside(region, design.sponsorSlots.banner);
      for (const locale of LOCALES) {
        for (const c of CASES) {
          // With no room beside the banner the core mounts NO carousel and the card has the whole region; with room, the narrowed one is the budget.
          const budget = c.beside ? (beside ?? region).height : region.height;
          const html = draw(c.frame(sport, locale));
          const { total, children } = plateHeight(html, c.card);
          expect(children, `${sport}/${locale}/${c.name}: the plate draws its children`).toBeGreaterThanOrEqual(2);
          expect(total, `${sport}/${locale}/${c.name}: plate ${total.toFixed(1)} px in a ${budget} px region (keeping ${ROUNDING_SLACK_PX} px of rounding room)`).toBeLessThanOrEqual(budget - ROUNDING_SLACK_PX);
          tightest = Math.min(tightest, budget - total);
          worst[`${sport}/${c.card}`] = Math.max(worst[`${sport}/${c.card}`] ?? 0, total);
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: every variant was summed").toBe(SPORTS.length * LOCALES.length * CASES.length);
    expect(tightest, `the tightest variant keeps room: ${JSON.stringify(worst)}`).toBeGreaterThanOrEqual(ROUNDING_SLACK_PX);
  });

  it("the richest Result each sport draws (tie-break sentence, three games and the queens, the draw flag) fits the full region", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const design = designFor(sport);
      const region = cardRegionFor(design.sceneCardSafeArea)!;
      for (const rig of RICHEST[sport]) {
        for (const locale of LOCALES) {
          const html = draw(withScene(WITH_META(frameOfRig(sport, rig(), "finalized", locale)), RESULT));
          const { total } = plateHeight(html, "result");
          expect(total, `${sport}/${locale}: a rich Result is ${total.toFixed(1)} px in ${region.height}`).toBeLessThanOrEqual(region.height - ROUNDING_SLACK_PX);
          checked++;
        }
      }
    }
    expect(checked).toBe(Object.values(RICHEST).reduce((n, l) => n + l.length, 0) * LOCALES.length);
  });

  it("a credited Result whose sentence wraps at the floor (the headline up to three lines) still fits the full region: every sport x locale x credited reason (counted)", () => {
    // `Ladder` wraps a credited sentence that is wider than the box even at the floor (`ladder-pick.ts`): the card then holds a few more title lines and NOTHING else (no sentence, no facts). The model
    // counts the headbox as three lines of the wrapped headline's own line-height (read off the sheet at its unscaled 84 px: pessimistic against the floor's 63) where the one-line model counts one.
    let checked = 0;
    const lines = 3;
    const wrapLine = lineHeight(".ot-sc-title--wrap");
    expect(wrapLine, "the wrapped headline's line is read off the sheet").toBeGreaterThan(0);
    for (const sport of SPORTS) {
      const design = designFor(sport);
      const region = cardRegionFor(design.sceneCardSafeArea)!;
      for (const reason of ["withdrew", "disqualified"] as const) {
        for (const locale of LOCALES) {
          const rig = SCHEDULED[sport]();
          rig.add("core.forfeit", { by: AWAY, reason });
          const frame = withScene(WITH_META(frameOfRig(sport, rig, "forfeited", locale)), RESULT);
          expect(forfeitTag(frame.live.outcome, NO_LEDGER), `${sport}/${locale}/${reason}: premise - the engine credits the match`).not.toBeNull();
          const html = draw(frame);
          const children = plateChildren(html);
          expect(children.some((c) => c.startsWith("ot-sc-cells")), `${sport}/${locale}/${reason}: premise - a credited card holds no facts to make room for`).toBe(false);
          expect(html, `${sport}/${locale}/${reason}: premise - one headline, no sentence line`).not.toContain("ot-sc-sentence-box");
          const { total } = plateHeight(html, "result");
          const wrapped = total - lineHeight(".ot-sc-title") + lines * wrapLine;
          expect(wrapped, `${sport}/${locale}/${reason}: a ${lines}-line headline makes the plate ${wrapped.toFixed(1)} px in ${region.height}`).toBeLessThanOrEqual(region.height - ROUNDING_SLACK_PX);
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: every sport x credited reason x locale was summed").toBe(SPORTS.length * 2 * LOCALES.length);
  });

  it("the model refuses a child nobody sized (anti-vacuity of the guard itself), and the digit size is the R23 rung of cricket's 108 px", () => {
    expect(() => childHeight("ot-sc-mystery", "result", "")).toThrow(/no height model/);
    const base = px(declared(CRICKET, "font-size", ".cx-reel"), ".cx-reel font-size");
    expect(px(own(".ot-sc-card--upcoming .cx-reel", "font-size"), "the card's reel size")).toBeCloseTo(base * 0.75, 0);
    expect(own(".ot-sc-card > *", "flex-shrink"), "a child never gives up height").toBe("0");
  });
});
