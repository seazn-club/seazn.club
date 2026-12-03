// The break-card FIT measure for the set design (`cards-fit.test.tsx` and its mutation probe): every cell of every card the real producer raises
// for the LOADED walks (the longest cards the engine's best-ofs allow), in every locale, with the widths the house face's own glyph advances
// give it, against the room the sheet's grid leaves it. The sheet's sizes are READ (`_set-cards-css.ts`); the 1050 px card is the sheet's own.
//
// Leading underscore = helper, not a suite.
import { expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { barlowBold, barlowSemiBold } from "../../clock-goal/__tests__/_font-measure";
import { setDesign } from "../set-design";
import { cardFrame, loadedSetWalks } from "./_set-card-frames";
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
