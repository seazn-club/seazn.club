// The break-card FIT measure for the set design (`cards-fit.test.tsx` and its mutation probe): every cell of every card the real producer raises
// for the LOADED walks (the longest cards the engine's best-ofs allow), in every locale, with the widths the house face's own glyph advances
// give it, against the room the sheet's grid leaves it. The sheet's sizes are READ (`_set-cards-css.ts`); the 1050 px card is the sheet's own.
//
// Leading underscore = helper, not a suite.
import { expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { OverlaySideInput } from "@/lib/overlay-model";
import { barlowBold, barlowSemiBold } from "../../clock-goal/__tests__/_font-measure";
import { FIT_FLOOR } from "../../cricket/fit";
import { setCardOf } from "../break-rows";
import { setDesign } from "../set-design";
import { cardFrame, loadedSetWalks, setWalks } from "./_set-card-frames";
import { pxOf, valueOf } from "./_set-cards-css";
import { msgOf } from "./_set-frames";

export const LOCALES = ["en", "es", "fr", "nl"] as const;
const parts = (v: string | undefined, what: string): number[] => {
  if (v === undefined) throw new Error(`premise: ${what} is declared in set-cards.css`);
  return v.trim().split(/\s+/).map((p) => (p === "0" ? 0 : parseFloat(p)));
};
export const CARD_W = pxOf(".st-bc", "width");
export const LABEL = { size: pxOf(".st-bc-cell-label", "font-size"), spacing: pxOf(".st-bc-cell-label", "letter-spacing") };
export const VALUE = { size: pxOf(".st-bc-cell-value", "font-size") };
const pad = parts(valueOf(".st-bc-cell", "padding"), ".st-bc-cell padding");
export const padRight = pad[1] ?? pad[0]!;
export const padLeft = pad[3] ?? pad[1] ?? pad[0]!;
export const FIRST_PAD_LEFT = pxOf(".st-bc-cell:first-child", "padding-left");
const DIVIDER = ((v) => {
  const m = v === undefined ? null : /^(\d+(?:\.\d+)?)px\s/.exec(v);
  if (m === null) throw new Error(`premise: .st-bc-cell { border-left } is a px border in set-cards.css (got ${String(v)})`);
  return Number(m[1]);
})(valueOf(".st-bc-cell", "border-left"));
/** The width a cell's content box has, for cell `index` of `n` across the card. */
export const contentWidth = (index: number, n: number): number => CARD_W / n - (index === 0 ? FIRST_PAD_LEFT : padLeft + DIVIDER) - padRight;

export interface CellFit {
  locale: string;
  walk: string;
  cell: string;
  label: string;
  value: string;
  cols: number;
  rows: number;
  labelPx: number;
  valuePx: number;
  box: number;
}
const unescape = (t: string): string => t.replace(/&#x27;/gi, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Every cell of every loaded card, measured. A SERVING value is a fitted text (R23: it may shrink to 75 %), so its width is judged at that floor. */
export function measureAll(): CellFit[] {
  const out: CellFit[] = [];
  for (const locale of LOCALES) {
    const msg = msgOf(locale);
    for (const w of loadedSetWalks()) {
      const html = renderToStaticMarkup(createElement(setDesign(w.sport).Component, { frame: cardFrame(w, { msg }) }));
      const rows = html.split('data-testid="ovl-break-cell-row"').slice(1);
      for (const row of rows) {
        const cols = Number(/repeat\((\d+),/.exec(row)?.[1]);
        expect(Number.isInteger(cols) && cols > 0, `${locale} ${w.name}: a row names its columns`).toBe(true);
        const cells = [...row.matchAll(/data-cell="([^"]+)" class="st-bc-cell"><span class="st-bc-cell-label">([^<]*)<\/span>(?:<b class="st-bc-cell-value">([^<]*)<\/b>|<span class="cx-fit st-bc-cell-value"[^>]*>([^<]*)<\/span>)/g)];
        cells.forEach((m, k) => {
          const label = unescape(m[2]!).toUpperCase();
          const value = unescape(m[3] ?? m[4]!);
          expect(barlowSemiBold.missing(label), `${locale} ${m[1]}: a glyph the face lacks`).toEqual([]);
          const fitted = m[4] !== undefined;
          out.push({
            locale,
            walk: w.name,
            cell: m[1]!,
            label,
            value,
            cols,
            rows: rows.length,
            labelPx: barlowSemiBold.width(label, LABEL.size, LABEL.spacing),
            valuePx: barlowBold.width(value.toUpperCase(), VALUE.size * (fitted ? 0.75 : 1), 0),
            box: contentWidth(k, cols),
          });
        });
      }
    }
  }
  return out;
}

// ---- a timeout's CALLING SIDE (review I-1): the caption row's room for the name -----------------------------------------------------------
const CAPTION = { size: pxOf(".st-bc-caption", "font-size"), spacing: pxOf(".st-bc-caption", "letter-spacing") };
const NAME = { size: pxOf(".st-bc-by-name", "font-size"), spacing: CAPTION.spacing };
const HEAD_PAD = parts(valueOf(".st-bc-head", "padding"), ".st-bc-head padding");
const CAPTION_W = CARD_W - 2 * (HEAD_PAD[1] ?? HEAD_PAD[0]!);
const GAP_TITLE_BY = pxOf(".st-bc-caption--by", "gap");
const GAP_WORDS_NAME = pxOf(".st-bc-by", "gap");

export interface CallerFit {
  locale: string;
  walk: string;
  names: string;
  name: string;
  title: string;
  words: string;
  /** The name's width at the R23 floor (the engine's `FIT_FLOOR` of the sheet's size): the most the Fit can shrink it to. */
  namePx: number;
  /** The name's width at full size (what the Fit starts from). */
  fullPx: number;
  room: number;
}

/** The side-name sets a timeout can be drawn for: the fixture's teams, persons, a doubles pair - each the caller of both walks' sides. */
export const CALLER_NAME_SETS: Readonly<Record<string, [OverlaySideInput, OverlaySideInput]>> = {
  teams: [
    { id: "H", name: "Harbour Hawks", kind: "team", masked: false },
    { id: "A", name: "Riverside Royals", kind: "team", masked: false },
  ],
  persons: [
    { id: "H", name: "Nadira Okonkwo", kind: "person", masked: false },
    { id: "A", name: "Elin Marsh", kind: "person", masked: false },
  ],
  pairs: [
    { id: "H", name: "Nadira Okonkwo / Tom Ashdown", kind: "pair", masked: false },
    { id: "A", name: "Elin Marsh & Rory Penn", kind: "pair", masked: false },
  ],
};

/** Every timeout card (default and loaded walks) x locale x name set: the room the caption row leaves the calling side's name, and the
 *  width the name takes at the floor. The caption's words and the title are measured in the caption's own face (Barlow Bold, 33 px). */
export function measureCallers(): CallerFit[] {
  const out: CallerFit[] = [];
  for (const locale of LOCALES) {
    const msg = msgOf(locale);
    for (const w of [...setWalks(), ...loadedSetWalks()].filter((x) => x.kind === "timeout")) {
      for (const [names, sides] of Object.entries(CALLER_NAME_SETS)) {
        // The walk's own sides are the engine's entrant ids; the sets above only name them.
        const frame = cardFrame(w, { msg, sides: [{ ...sides[0], id: w.rig.home }, { ...sides[1], id: w.rig.away }] });
        if (frame.onAir?.kind !== "break-card") throw new Error("premise: a break card is on air");
        const view = setCardOf(frame, frame.onAir.moment.breakCard!, frame.onAir.moment);
        expect(view?.by, `${locale} ${w.name}: the card names its caller`).toBeDefined();
        const { before, name, after } = view!.by!;
        const title = view!.title;
        const words = [before, after].filter((t) => t !== "");
        expect(barlowBold.missing(`${title}${words.join("")}${name}`.toUpperCase()), `${locale} ${w.name}: a glyph the face lacks`).toEqual([]);
        const wordsPx = words.reduce((sum, t) => sum + barlowBold.width(t.toUpperCase(), CAPTION.size, CAPTION.spacing) + GAP_WORDS_NAME, 0);
        const titlePx = barlowBold.width(title.toUpperCase(), CAPTION.size, CAPTION.spacing);
        out.push({
          locale,
          walk: w.name,
          names,
          name,
          title,
          words: words.join(" "),
          namePx: barlowBold.width(name.toUpperCase(), NAME.size * FIT_FLOOR, NAME.spacing),
          fullPx: barlowBold.width(name.toUpperCase(), NAME.size, NAME.spacing),
          room: CAPTION_W - titlePx - GAP_TITLE_BY - wordsPx,
        });
      }
    }
  }
  return out;
}
