// Groups 1-2 G4b review I-F: every label and value on every break card, in every locale, MEASURED against its cell. The cells are a
// `repeat(n, minmax(0, 1fr))` grid across the card's 1200 px, so a card with five cells gives each 240 px less its padding and divider; a
// label that does not fit is cut by the ellipsis (`es TARJETAS AMARILLAS` 283 px in 252, `en PENALTY MINUTES` 238 in 192, the fr / es
// extra-time cells, measured by the review). This fits them by the house face's OWN glyph advances (`assets/fonts`, Barlow Condensed
// SemiBold for the 30 px / 3 px labels, Bold for the 54 px values) at the sizes and spacings READ OFF THE SHEET, over every card the
// real producer raises for loaded ledgers of every sport (`_card-walks.ts`) - never a typed word list.
// Counted: every figure prints how many it checked, and zero fails.
import { describe, expect, it } from "vitest";
import { valueOf } from "./_clock-goal-css";
import { FIRST_PAD_LEFT, LABEL, LOCALES, VALUE, contentWidth, measureAll, padRight } from "./_card-fit";

/** Browser rounding the measure cannot see (a glyph advance is hinted to whole pixels on some hosts): a word must clear its box by this much. */
const SLACK_PX = 2;

describe("every break-card label and value fits its cell, in en / es / fr / nl", () => {
  it("premise: the sheet's boxes are what the measure reads (labels uppercase, one line; the cells' grid is 1200 wide)", () => {
    expect(valueOf(".cg-bc-cell-label", "text-transform")).toBe("uppercase");
    expect(valueOf(".cg-bc-cell-label", "white-space")).toBe("nowrap");
    expect(valueOf(".cg-bc-cell-label", "font-weight")).toBe("600");
    expect(valueOf(".cg-bc-cell-value", "font-weight")).toBe("700");
    expect(LABEL.size, "the 30 px floor").toBeGreaterThanOrEqual(30);
    expect(VALUE.size).toBeGreaterThanOrEqual(30);
    expect(contentWidth(0, 5), "five cells: the first cell's room").toBeCloseTo(240 - FIRST_PAD_LEFT - padRight!, 5);
  });

  it("every label and value of every card of every loaded ledger fits (counted per locale; a miss names locale, card, cell and the widths)", () => {
    const all = measureAll();
    const perLocale = Object.fromEntries(LOCALES.map((l) => [l, all.filter((f) => f.locale === l).length]));
    // Anti-vacuity: the same cells in every locale, a five-cell row (the tightest single row) and a two-row card were reached.
    expect(new Set(Object.values(perLocale)).size, `every locale draws the same cells (${JSON.stringify(perLocale)})`).toBe(1);
    expect(Math.min(...Object.values(perLocale)), "cells measured per locale").toBeGreaterThanOrEqual(30);
    expect(Math.max(...all.filter((f) => f.rows === 1).map((f) => f.cols)), "a five-cell single row was reached").toBe(5);
    expect(all.some((f) => f.rows === 2), "a two-row card was reached").toBe(true);
    expect(Math.min(...all.map((f) => f.valueSize)), "no value under the 30 px floor").toBeGreaterThanOrEqual(30);
    const over = all.flatMap((f) => [
      ...(f.labelPx + SLACK_PX > f.box ? [`${f.locale} ${f.walk} ${f.card} [${f.cols} cols] ${f.cell}: label "${f.label}" ${f.labelPx.toFixed(1)}px in ${f.box.toFixed(1)}px`] : []),
      ...(f.valuePx + SLACK_PX > f.box ? [`${f.locale} ${f.walk} ${f.card} [${f.cols} cols] ${f.cell}: value "${f.value}" ${f.valuePx.toFixed(1)}px in ${f.box.toFixed(1)}px`] : []),
    ]);
    expect(over, `cells cut by the ellipsis (of ${all.length} measured)`).toEqual([]);
  });

  it("a card of more than five cells takes two rows of ceil(n/2) columns; five or fewer stay one row (the drawn markup, counted)", () => {
    const all = measureAll();
    let cards = 0;
    for (const f of all.filter((x) => x.locale === "en")) {
      expect(f.cols, `${f.walk} ${f.card}: a row never exceeds five columns`).toBeLessThanOrEqual(5);
      if (f.rows === 2) expect(f.cols, `${f.walk} ${f.card}: two rows`).toBeGreaterThanOrEqual(3);
      cards++;
    }
    expect(cards).toBeGreaterThan(20);
  });
});
