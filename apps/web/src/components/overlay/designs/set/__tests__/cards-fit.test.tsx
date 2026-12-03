// Groups 1-2 G5b - every break-card label and value of the set design, in en / es / fr / nl, MEASURED against its cell with the house face's
// own glyph advances (`assets/fonts`: Barlow Condensed SemiBold for the 30 px / 3 px labels, Bold for the 54 px values) at the sizes READ OFF
// THE SHEET, over the LOADED walks (`loadedSetWalks`: the fullest card each sport's best-of allows). A word that does not fit is named here and
// not cut by an ellipsis on a TV. Counted: every figure prints how many it checked, and zero fails.
import { describe, expect, it } from "vitest";
import { SET_MAX_CELLS_PER_ROW } from "../break-card";
import { SET_SPORTS } from "./_set-frames";
import { loadedSetWalks } from "./_set-card-frames";
import { CARD_W, FIRST_PAD_LEFT, LABEL, LOCALES, VALUE, contentWidth, measureAll, measureCallers, padRight } from "./_set-card-fit";
import { valueOf } from "./_set-cards-css";

/** Browser rounding the measure cannot see: a word must clear its box by this much. */
const SLACK_PX = 2;

describe("every set break-card label and value fits its cell, in en / es / fr / nl", () => {
  it("premise: the sheet's boxes are what the measure reads (labels uppercase, one line, 600; values 700; the card is 1050 wide; the 30 px floor)", () => {
    expect(valueOf(".st-bc-cell-label", "text-transform")).toBe("uppercase");
    expect(valueOf(".st-bc-cell-label", "white-space")).toBe("nowrap");
    expect(valueOf(".st-bc-cell-label", "font-weight")).toBe("600");
    expect(valueOf(".st-bc-cell-value", "font-weight")).toBe("700");
    expect(valueOf(".st-bc-cell-value", "text-transform")).toBe("uppercase");
    expect(CARD_W).toBe(1050);
    expect(LABEL.size, "the 30 px floor").toBeGreaterThanOrEqual(30);
    expect(VALUE.size).toBeGreaterThanOrEqual(30);
    expect(contentWidth(0, 3), "three cells: the first cell's room").toBeCloseTo(CARD_W / 3 - FIRST_PAD_LEFT - padRight, 5);
  });

  it("the loaded walks reach every sport, the widest card (more cells than one row holds) and a card of every kind (counted)", () => {
    const walks = loadedSetWalks();
    expect(new Set(walks.map((w) => w.sport)).size, "every set sport").toBe(SET_SPORTS.length);
    expect(walks.length).toBe(8);
  });

  it("every label and value of every loaded card fits (counted per locale; a miss names locale, card, cell and the widths)", () => {
    const all = measureAll();
    const perLocale = Object.fromEntries(LOCALES.map((l) => [l, all.filter((f) => f.locale === l).length]));
    expect(new Set(Object.values(perLocale)).size, `every locale draws the same cells (${JSON.stringify(perLocale)})`).toBe(1);
    expect(Math.min(...Object.values(perLocale)), "cells measured per locale").toBeGreaterThanOrEqual(30);
    expect(all.some((f) => f.rows === 2), "a two-row card was reached").toBe(true);
    expect(Math.max(...all.map((f) => f.cols)), "a row is never wider than the limit").toBeLessThanOrEqual(SET_MAX_CELLS_PER_ROW);
    const over = all.flatMap((f) => [
      ...(f.labelPx + SLACK_PX > f.box ? [`${f.locale} ${f.walk} [${f.cols} cols] ${f.cell}: label "${f.label}" ${f.labelPx.toFixed(1)}px in ${f.box.toFixed(1)}px`] : []),
      ...(f.valuePx + SLACK_PX > f.box ? [`${f.locale} ${f.walk} [${f.cols} cols] ${f.cell}: value "${f.value}" ${f.valuePx.toFixed(1)}px in ${f.box.toFixed(1)}px`] : []),
    ]);
    console.log(`set cards cells measured: ${all.length} (${JSON.stringify(perLocale)})`);
    expect(over.join("\n"), `cells cut by the ellipsis (of ${all.length} measured)`).toBe("");
  });

  it("a timeout's calling side fits the caption row (measured: names, title and words in the house face, in every locale; counted; the worst fits are printed)", () => {
    const all = measureCallers();
    const perLocale = Object.fromEntries(LOCALES.map((l) => [l, all.filter((f) => f.locale === l).length]));
    expect(new Set(Object.values(perLocale)).size, `every locale draws the same cards (${JSON.stringify(perLocale)})`).toBe(1);
    // 4 timeout walks (2 default, 2 loaded) x 3 name sets x 4 locales.
    expect(all.length, "caller rows measured").toBe(4 * 3 * LOCALES.length);
    const worst = (names: string) => all.filter((f) => f.names === names).reduce((a, b) => (b.room - b.namePx < a.room - a.namePx ? b : a));
    for (const names of ["teams", "persons", "pairs"]) {
      const w = worst(names);
      console.log(`caller fit [${names}] worst: ${w.locale} ${w.walk}: "${w.name}" ${w.namePx.toFixed(1)}px at the floor (${w.fullPx.toFixed(1)}px full) in ${w.room.toFixed(1)}px (${w.title} + ${w.words})`);
    }
    const over = all.filter((f) => f.namePx + SLACK_PX > f.room);
    expect(over.map((f) => `${f.locale} ${f.walk} ${f.names}: "${f.name}" ${f.namePx.toFixed(1)}px in ${f.room.toFixed(1)}px`).join("\n"), "a calling side cut by the ellipsis at the floor").toBe("");
  });
});
