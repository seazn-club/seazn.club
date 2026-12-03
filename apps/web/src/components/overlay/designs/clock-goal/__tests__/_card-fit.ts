// The break-card fit MEASURE (shared by `break-card-fit.test.tsx` and its probe): every cell of every card the real producer raises, with the
// widths the house face's own glyph advances give it, against the room the sheet's grid leaves it.
//
// Leading underscore = helper, not a suite.
import { expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BREAK_CARD_BOX } from "../sponsor-slots";
import { clockGoalDesign } from "../clock-goal-design";
import { barlowBold, barlowSemiBold } from "./_font-measure";
import { pxOf, valueOf } from "./_clock-goal-css";
import { group1Frame, msgOf } from "./_group1-frames";
import { breakCardsOf, onAirBreakCard } from "./_break-frames";
import { loadedWalks } from "./_card-walks";

export const LOCALES = ["en", "es", "fr", "nl"] as const;
const parts = (v: string | undefined, what: string): number[] => {
  if (v === undefined) throw new Error(`premise: ${what} is declared in clock-goal.css`);
  return v.trim().split(/\s+/).map((p) => (p === "0" ? 0 : parseFloat(p)));
};

export const LABEL = { size: pxOf(".cg-bc-cell-label", "font-size"), spacing: pxOf(".cg-bc-cell-label", "letter-spacing") };
export const VALUE = { size: pxOf(".cg-bc-cell-value", "font-size") };
export const [, padRight, , padLeft] = ((p) => [p[0]!, p[1] ?? p[0]!, p[2] ?? p[0]!, p[3] ?? p[1] ?? p[0]!])(parts(valueOf(".cg-bc-cell", "padding"), ".cg-bc-cell padding"));
export const FIRST_PAD_LEFT = pxOf(".cg-bc-cell:first-child", "padding-left");
/** The divider's width: the first token of `border-left: 1.5px solid #…`. */
const DIVIDER = ((v) => {
  const m = v === undefined ? null : /^(\d+(?:\.\d+)?)px\s/.exec(v);
  if (m === null) throw new Error(`premise: .cg-bc-cell { border-left } is a px border in clock-goal.css (got ${String(v)})`);
  return Number(m[1]);
})(valueOf(".cg-bc-cell", "border-left"));

/** The width a cell's content box has, for cell `index` of `n` across the card. */
export const contentWidth = (index: number, n: number): number => BREAK_CARD_BOX.width / n - (index === 0 ? FIRST_PAD_LEFT : padLeft! + DIVIDER) - padRight!;

export interface Fit {
  locale: string;
  walk: string;
  card: string;
  cell: string;
  label: string;
  value: string;
  /** The columns of the row this cell sits in, read off the drawn row's own `grid-template-columns`. */
  cols: number;
  rows: number;
  labelPx: number;
  valuePx: number;
  /** The value's font size the sheet gives THIS cell (the shoot-out phrase is set smaller than the numbers). */
  valueSize: number;
  box: number;
}

/** The text a browser shows for markup text: React escapes `'` `&` `"` and `<` `>` (a Dutch word carries an apostrophe). */
const unescape = (t: string): string =>
  t.replace(/&#x27;/gi, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The value font size the sheet declares for `cellId`: its own rule where there is one, else the base. */
const valueSizeOf = (cellId: string): number => {
  const own = valueOf(`.cg-bc-cell[data-cell="${cellId}"] .cg-bc-cell-value`, "font-size");
  return own === undefined ? VALUE.size : pxOf(`.cg-bc-cell[data-cell="${cellId}"] .cg-bc-cell-value`, "font-size");
};

/** Every cell of every card the real producer raises, with its measured widths. */
export function measureAll(): Fit[] {
  const out: Fit[] = [];
  for (const locale of LOCALES) {
    const msg = msgOf(locale);
    for (const w of loadedWalks()) {
      const frame = group1Frame(w.rig, { msg });
      const cards = breakCardsOf(frame);
      cards.forEach((c, i) => {
        const html = renderToStaticMarkup(createElement(clockGoalDesign(w.sport).Component, { frame: onAirBreakCard(frame, i) }));
        const rows = html.split('data-testid="ovl-break-cell-row"').slice(1);
        for (const row of rows) {
          const cols = Number(/repeat\((\d+),/.exec(row)?.[1]);
          expect(Number.isInteger(cols) && cols > 0, `${locale} ${w.name}: a row names its columns`).toBe(true);
          const cells = [...row.matchAll(/data-cell="([^"]+)" class="cg-bc-cell"><span class="cg-bc-cell-label">([^<]*)<\/span><b class="cg-bc-cell-value">([^<]*)</g)];
          cells.forEach((m, k) => {
            const label = unescape(m[2]!).toUpperCase();
            const value = unescape(m[3]!);
            expect(barlowSemiBold.missing(label), `${locale} ${m[1]}: a glyph the face lacks would be set in a fallback face`).toEqual([]);
            const valueSize = valueSizeOf(m[1]!);
            out.push({
              locale,
              walk: w.name,
              card: `${c.breakCard!.closedPhase}>${c.breakCard!.nextPhase}`,
              cell: m[1]!,
              label,
              value,
              cols,
              rows: rows.length,
              labelPx: barlowSemiBold.width(label, LABEL.size, LABEL.spacing),
              valuePx: barlowBold.width(value.toUpperCase(), valueSize, 0),
              valueSize,
              box: contentWidth(k, cols),
            });
          });
        }
      });
    }
  }
  return out;
}
