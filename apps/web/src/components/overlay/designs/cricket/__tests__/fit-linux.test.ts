// Per-sport overlay T6b — FIT on a platform whose text width is a STAIRCASE in the font size (Linux Chromium: whole-pixel glyph
// advances), not a straight line. Found by CI (run 46653353630) on two lines green on macOS:
//   * T6b-6: the Reconnecting card's name settled at --cx-fit 0.941 and read scroll 1441 / client 1440 — one pixel over, the last
//     letter cut by the ellipsis, with room left to shrink;
//   * T6b-13: the gold banner's name settled at 0.906 and the banner stopped at 1002.4 px, short of the largest scale that fits.
// `fitTo` once assumed width = a straight line in the scale (a ratio, then a secant, four layouts) and returned the last scale it
// computed WITHOUT reading it back. These tests drive it through measured widths, never through a model of its own.
//
// No DOM here (`environment: "node"`): the two worlds below are the browser's own numbers (`_fit-linux-widths.ts`, read in CI's
// Chromium), looked up at the scale `fitTo` asks for. The expected scale for a box is the LARGEST one in the table that fits,
// scanned off the table itself — never off `fitTo`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FIT_FLOOR, FIT_PASSES, FIT_RESOLUTION_EXACT_PX, FIT_RESOLUTION_PX, fitTo } from "../fit";
import { FIT_GRID, GOLD_NAME_CAP, GOLD_NAME_WIDTH_CENTI_PX, SCENE_NAME_COLUMN, SCENE_NAME_SCROLL_PX } from "./_fit-linux-widths";

// How far under the box the settled text may sit, in px of text width: the one thing a person sees. Where the browser reads whole
// pixels (`scrollWidth`) a bracket can close no tighter than one; `Fit`'s `exact` reads fractions and asks for a quarter.

type Measure = { client: number; scroll: number };
const gridAt = (scale: number): number => Math.min(FIT_GRID.count - 1, Math.max(0, Math.round((scale - FIT_GRID.from) / FIT_GRID.step)));

/** A line in a box that is as wide as the text up to `cap` (what `max-width: 100%` / the gold banner's 1008 px cap make it). */
function world(widths: readonly number[], cap: number) {
  const layouts: number[] = [];
  const read = (scale: number): Measure => {
    const scroll = widths[gridAt(scale)]!;
    return { client: Math.min(scroll, cap), scroll };
  };
  return {
    layouts,
    measureAt: (scale: number): Measure => {
      layouts.push(scale);
      return read(scale);
    },
    fits: (scale: number): boolean => {
      const m = read(scale);
      return m.scroll <= m.client;
    },
    /** The text's width at a scale, off the table. */
    widthAt: (scale: number): number => widths[gridAt(scale)]!,
    /** The largest scale on the table that fits, or null when even the floor does not (read off the table, never `fitTo`). */
    largestFit: (): number | null => {
      for (let i = FIT_GRID.count - 1; i >= 0; i--) if (widths[i]! <= cap) return FIT_GRID.from + i * FIT_GRID.step;
      return null;
    },
    /** True when the scales that fit are everything up to one scale and nothing past it — a single boundary, the only shape a
     *  search for the LARGEST fit can promise to find. A width that drops as the font grows (the gold name, at 0.9525) makes an
     *  island of fitting scales above a stretch that overflows; there the answer must still fit, and no more is promised. */
    singleBoundary: (): boolean => {
      const flags = widths.map((x) => x <= cap);
      const firstOver = flags.indexOf(false);
      return firstOver === -1 || !flags.slice(firstOver).includes(true);
    },
  };
}
const sceneName = (column: number) => world(SCENE_NAME_SCROLL_PX, column);
const goldName = (cap: number) => world(GOLD_NAME_WIDTH_CENTI_PX.map((c) => c / 100), cap);

describe("FIT on a staircase of text widths (Linux Chromium, measured)", () => {
  it("premise: the measured tables are staircases, not lines (steps > 5 px, a width that drops) — or this file proves nothing", () => {
    const steps = (w: readonly number[]) => w.slice(1).map((x, i) => x - w[i]!);
    expect(Math.max(...steps(SCENE_NAME_SCROLL_PX)), "the scene name's widest step").toBeGreaterThan(5);
    expect(Math.min(...steps(GOLD_NAME_WIDTH_CENTI_PX.map((c) => c / 100))), "the gold name's width drops as the font grows").toBeLessThan(0);
    expect(SCENE_NAME_SCROLL_PX.length).toBe(FIT_GRID.count);
    expect(GOLD_NAME_WIDTH_CENTI_PX.length).toBe(FIT_GRID.count);
  });

  it("T6b-6: the Reconnecting name's settled scale was READ BACK as fitting — not the unmeasured next guess (1441 in 1440)", () => {
    const w = sceneName(SCENE_NAME_COLUMN);
    const scale = fitTo(w.measureAt);
    const read = w.measureAt(scale);
    expect(read.scroll, `settled at ${scale}: scroll ${read.scroll} / client ${read.client}`).toBeLessThanOrEqual(read.client);
    expect(scale, "above the floor: the name shrinks, it is not ellipsised").toBeGreaterThan(FIT_FLOOR);
    expect(w.layouts.length - 1, "one layout to read it back is not part of fitTo's own budget").toBeLessThanOrEqual(FIT_PASSES);
  });

  it("T6b-13: the gold name settles at the LARGEST scale that fits (817.56 px drawn where 819.94 px fits)", () => {
    const w = goldName(GOLD_NAME_CAP);
    const best = w.largestFit()!;
    const scale = fitTo(w.measureAt, FIT_RESOLUTION_EXACT_PX);
    expect(w.fits(scale), `settled at ${scale}`).toBe(true);
    expect(w.widthAt(best) - w.widthAt(scale), `largest scale that fits ${best}, settled at ${scale}`).toBeLessThanOrEqual(FIT_RESOLUTION_EXACT_PX);
  });

  it("every box width the scene name can meet: fits when it can, the floor when it cannot, never short of the largest fit (counted)", () => {
    let checked = 0;
    let atFloor = 0;
    let dipped = 0;
    let worst = 0;
    for (let column = SCENE_NAME_SCROLL_PX[0]! - 20; column < SCENE_NAME_SCROLL_PX[FIT_GRID.count - 1]!; column += 1) {
      const w = sceneName(column);
      const best = w.largestFit();
      const scale = fitTo(w.measureAt, FIT_RESOLUTION_PX);
      expect(w.layouts.length, `column ${column}: bounded`).toBeLessThanOrEqual(FIT_PASSES);
      expect(scale, `column ${column}: never below the floor`).toBeGreaterThanOrEqual(FIT_FLOOR);
      if (best === null || best <= FIT_FLOOR + 1e-9) {
        // Nothing above the floor fits: the floor is the answer (the ellipsis takes the rest).
        if (best === null) {
          expect(scale, `column ${column}: nothing fits, so the floor`).toBe(FIT_FLOOR);
          // The floor read as overflowing is the end: the ellipsis cuts the rest, and no more layouts are spent on it.
          expect(w.layouts.length, `column ${column}: layouts spent on a name that cannot fit`).toBeLessThanOrEqual(6);
        }
        atFloor++;
      } else {
        expect(w.fits(scale), `column ${column}: settled at ${scale}, scroll over client`).toBe(true);
        if (w.singleBoundary()) {
          const gap = w.widthAt(best) - w.widthAt(scale);
          worst = Math.max(worst, gap);
          expect(gap, `column ${column}: largest fit ${best} (${w.widthAt(best)} px), settled ${scale} (${w.widthAt(scale)} px)`).toBeLessThanOrEqual(FIT_RESOLUTION_PX);
        } else dipped++;
      }
      checked++;
    }
    console.log(`[T6b fit-linux] scene-name columns checked: ${checked}, at the floor: ${atFloor}, across a dip: ${dipped}, worst gap ${worst} px`);
    expect(checked, "anti-vacuity: columns checked").toBeGreaterThan(300);
    expect(checked - atFloor, "anti-vacuity: columns that shrink above the floor").toBeGreaterThan(200);
  });

  it("every cap the gold name can meet (counted): fits; within an undershoot of the largest fit where there is one boundary; fits across the dip", () => {
    let single = 0;
    let dipped = 0;
    let worst = 0;
    for (let cap = 700; cap < 905; cap += 0.5) {
      const w = goldName(cap);
      const best = w.largestFit();
      if (best === null) continue;
      const scale = fitTo(w.measureAt, FIT_RESOLUTION_EXACT_PX);
      expect(w.layouts.length, `cap ${cap}: bounded`).toBeLessThanOrEqual(FIT_PASSES);
      expect(w.fits(scale), `cap ${cap}: settled at ${scale}`).toBe(true);
      if (w.singleBoundary()) {
        const gap = w.widthAt(best) - w.widthAt(scale);
        worst = Math.max(worst, gap);
        expect(gap, `cap ${cap}: largest fit ${best}, settled ${scale}`).toBeLessThanOrEqual(FIT_RESOLUTION_EXACT_PX);
        single++;
      } else dipped++;
    }
    console.log(`[T6b fit-linux] gold-name caps: ${single} with one boundary (worst gap ${worst.toFixed(2)} px), ${dipped} across the width's dip`);
    expect(single, "anti-vacuity: caps with one boundary").toBeGreaterThan(300);
    expect(dipped, "anti-vacuity: the dip at 0.9525 is crossed by at least one cap").toBeGreaterThan(0);
  });

  // The search must not make the platform that never needed it slower: a line whose width IS a straight line in the scale (macOS,
  // fractional advances; any part that does not scale a fixed px) settles in a handful of layouts, not the bisect's dozen.
  it("a straight-line width (macOS) settles in at most 6 layouts, 3 on average, and within the resolution of the box (counted)", () => {
    let checked = 0;
    let most = 0;
    let total = 0;
    for (const [glyphs, fixed] of [[1525, 0], [905, 0], [460, 45], [470, 34], [452, 12], [300, 150]] as const) {
      for (let client = Math.ceil(glyphs * FIT_FLOOR + fixed); client < glyphs + fixed; client += 7) {
        for (const rounded of [true, false]) {
          const layouts: number[] = [];
          const read = (scale: number): Measure => {
            const width = glyphs * scale + fixed;
            return { client, scroll: rounded ? Math.ceil(width) : width };
          };
          const resolution = rounded ? FIT_RESOLUTION_PX : FIT_RESOLUTION_EXACT_PX;
          const scale = fitTo((s) => (layouts.push(s), read(s)), resolution);
          const m = read(scale);
          expect(m.scroll, `${glyphs}*s+${fixed} in ${client}: settled ${scale}`).toBeLessThanOrEqual(m.client);
          // Tight: a straight line reaches the box exactly, so the settled text sits within the resolution of it.
          expect(client - (glyphs * scale + fixed), `${glyphs}*s+${fixed} in ${client}: settled ${scale}, short of the box`).toBeLessThanOrEqual(resolution);
          most = Math.max(most, layouts.length);
          total += layouts.length;
          checked++;
        }
      }
    }
    console.log(`[T6b fit-linux] straight-line worlds checked: ${checked}, most layouts ${most}, mean ${(total / checked).toFixed(2)}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(200);
    expect(most, "layouts a straight line needs, at most").toBeLessThanOrEqual(6);
    expect(total / checked, "layouts a straight line needs, on average (before the search it was 2)").toBeLessThanOrEqual(3.5);
  });

  // A width that is shallow below the box and steep above it (a kink at the boundary): interpolating between the two ends of the
  // bracket leaves one end where it was, and a search that only interpolates creeps up on the boundary a layout at a time. The
  // bisect it falls back on is what closes it. (Without the fallback 233 of these 448 spent the whole budget, ending up to 73 px short.)
  it("a width with a kink at the box (shallow below, steep above) is closed within the resolution and the budget (counted)", () => {
    let checked = 0;
    let worstGap = 0;
    let most = 0;
    for (const below of [0, 20, 100, 400]) {
      for (const above of [800, 3000, 20000, 200000]) {
        for (let boundary = 0.76; boundary < 0.999; boundary += 0.0173) {
          for (const resolution of [FIT_RESOLUTION_PX, FIT_RESOLUTION_EXACT_PX]) {
            const client = 1000;
            const layouts: number[] = [];
            const read = (scale: number): Measure => ({ client, scroll: scale <= boundary ? client - below * (boundary - scale) : client + 1 + above * (scale - boundary) });
            const scale = fitTo((s) => (layouts.push(s), read(s)), resolution);
            const m = read(scale);
            expect(m.scroll, `below ${below}, above ${above}, boundary ${boundary}: settled ${scale}`).toBeLessThanOrEqual(m.client);
            const gap = client - m.scroll;
            worstGap = Math.max(worstGap, gap);
            expect(gap, `below ${below}, above ${above}, boundary ${boundary}, resolution ${resolution}: ${gap} px short of the box`).toBeLessThanOrEqual(resolution);
            expect(layouts.length).toBeLessThan(FIT_PASSES);
            most = Math.max(most, layouts.length);
            checked++;
          }
        }
      }
    }
    console.log(`[T6b fit-linux] kinked worlds checked: ${checked}, worst gap ${worstGap.toFixed(2)} px, most layouts ${most}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(400);
  });

  // The budget runs out. No width met so far needs more than 12 of the 14 layouts, so the end of the search is reached by giving it
  // a smaller budget: whatever it has read by then, the answer must be a scale it READ as fitting (or the floor) — never the
  // next guess, which it has not laid out, and which in a staircase can sit on the plateau above the box.
  it("when the layouts run out, the answer is still a scale read as fitting — or the floor — on every measured box (counted)", () => {
    let checked = 0;
    let ranOut = 0;
    for (const passes of [2, 3, 4, 5]) {
      for (let column = SCENE_NAME_SCROLL_PX[0]! - 5; column < SCENE_NAME_SCROLL_PX[FIT_GRID.count - 1]!; column += 3) {
        const w = sceneName(column);
        const scale = fitTo(w.measureAt, FIT_RESOLUTION_PX, passes);
        expect(w.layouts.length, `${passes} passes, column ${column}`).toBeLessThanOrEqual(passes);
        if (w.layouts.length === passes) ranOut++;
        if (scale > FIT_FLOOR) expect(w.fits(scale), `${passes} passes, column ${column}: answered ${scale}, never read as fitting`).toBe(true);
        else expect(scale, `${passes} passes, column ${column}`).toBe(FIT_FLOOR);
        checked++;
      }
    }
    console.log(`[T6b fit-linux] short-budget fits checked: ${checked}, budget reached in ${ranOut}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(500);
    expect(ranOut, "anti-vacuity: the budget really ran out in many of them — or the end of the search is untested").toBeGreaterThan(100);
  });

  it("a name that already fits is left alone: scale 1, ONE layout; an unlaid box too (empty case)", () => {
    const w = sceneName(2000);
    expect(fitTo(w.measureAt)).toBe(1);
    expect(w.layouts).toEqual([1]);
    const unlaid: number[] = [];
    expect(fitTo((s) => (unlaid.push(s), { client: 0, scroll: 0 }))).toBe(1);
    expect(unlaid).toEqual([1]);
  });

  it("a second fit of the same name lands on the same scale (the fonts-ready and resize re-measures are re-runs)", () => {
    for (const make of [() => sceneName(SCENE_NAME_COLUMN), () => goldName(GOLD_NAME_CAP)]) {
      const a = fitTo(make().measureAt);
      const b = fitTo(make().measureAt);
      expect(b).toBe(a);
    }
  });

  // The CSS half. Read off the stylesheet, not assumed: the rule every FIT box carries asks for fractional advances (CI measured
  // the Linux staircase with this absent; the Linux probe with it present drew the macOS straight line again).
  it("the .cx-fit rule asks for geometricPrecision (fractional advances), so every FIT line scales straight on Linux too", () => {
    const css = readFileSync(new URL("../cricket.css", import.meta.url), "utf8");
    const rule = /(?:^|\n)\.cx-fit\s*\{([^}]*)\}/.exec(css);
    expect(rule, "the .cx-fit rule").not.toBeNull();
    expect(rule![1], "its declarations").toMatch(/text-rendering:\s*geometricPrecision\s*;/);
    expect(rule![1], "the rule is still the FIT box: one line, cut by an ellipsis").toMatch(/white-space:\s*nowrap\s*;[\s\S]*text-overflow:\s*ellipsis\s*;/);
  });
});
