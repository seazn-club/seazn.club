// `digit-fit.ts` holds the house face's numbers a score digit's cell is sized from (the owner's 2026-12-04 ratio ruling, both designs). This reads
// them back off the font FILE (`_font-measure.ts`: `OS/2`, `hhea`, `GSUB` tnum) and holds the derived size to the property the owner named - 4 px
// of room above and below the digit's ink - by working out where the ink sits, never by trusting the constant that produced the size.
// Every sweep reports how many it checked, and zero checked is a failure.
import { describe, expect, it } from "vitest";
import { barlowBold, barlowExtraBold } from "../../clock-goal/__tests__/_font-measure";
import {
  ASCENT_PERMILLE,
  CAP_HEIGHT_PERMILLE,
  CAP_LINE_TRIM_EM,
  DESCENT_PERMILLE,
  DIGIT_GAP_MIN,
  DIGIT_FACES,
  DIGIT_PAD_X,
  type DigitWeight,
  digitRoom,
  digitsW,
  maxDigitPx,
  minCellPx,
} from "../digit-fit";
import { faceOfWeight, inkGaps } from "./_digit-ink";

const WEIGHTS: readonly DigitWeight[] = [700, 800];

const EPS = 1e-6;
/** The line box `calc(<cell> - 0.1em)` gives a digit of `size` px in a cell `cellH` tall. */
const trimmed = (cellH: number, size: number): number => cellH - CAP_LINE_TRIM_EM * size;
/** The room the worst of `weights`' digits keeps in the cell (the smaller of above and below, over every weight). */
const room = (cellH: number, size: number, lineHeight: number, weights: readonly DigitWeight[]): number =>
  Math.min(...weights.map((w) => {
    const g = inkGaps(faceOfWeight(String(w)), size, lineHeight, cellH);
    return Math.min(g.above, g.below);
  }));

describe("digit-fit's numbers are the house face's own", () => {
  it("the capital height, the tabular digit advance and the line trim are what the font file says", () => {
    expect(barlowBold.useTypoMetrics, "premise: the typo metrics rule, and they are the hhea ones read here").toBe(true);
    expect(CAP_HEIGHT_PERMILLE, "OS/2 sCapHeight").toBe(Math.round(barlowBold.capHeight(1000)));
    expect(Object.keys(DIGIT_FACES).sort(), "the weights the table holds").toEqual(["700", "800"]);
    for (const weight of WEIGHTS) {
      const face = faceOfWeight(String(weight));
      const row = DIGIT_FACES[weight];
      // The face's own numbers (the 800 from the OFL fixture beside this test, equal to the production woff2 the page loads: `fonts/README.txt`).
      expect(row.advance, `${weight}: the tnum digit's advance (every digit the same)`).toBe(Math.round(face.tabularDigitWidth(1000)));
      expect(row.above, `${weight}: the tallest digit's ink over the baseline (the 8)`).toBe(Math.round(face.digitInk(1000).above));
      expect(row.below, `${weight}: the lowest digit's ink under the baseline (the 0)`).toBe(Math.round(face.digitInk(1000).below));
      expect(face.digitInk(1000).above, `${weight}: premise - the digits' ink is taller than the capitals (a cap-height guard alone is not the owner's 4 px)`).toBeGreaterThan(face.capHeight(1000));
      expect(Math.round(face.ascent(1000)), `${weight}: hhea ascent`).toBe(ASCENT_PERMILLE);
      expect(Math.round(face.descent(1000)), `${weight}: hhea descent`).toBe(DESCENT_PERMILLE);
    }
    expect(DIGIT_FACES[800].advance, "the 800's digits are WIDER than the 700's (the live points cell is 800)").toBeGreaterThan(DIGIT_FACES[700].advance);
    // Where the ink sits low: the baseline is half the line's slack plus the ascent; the cap's top is the cap height above it.
    const lowBy = (barlowBold.ascent(1000) - barlowBold.descent(1000) - barlowBold.capHeight(1000)) / 1000;
    expect(CAP_LINE_TRIM_EM, "the line's ink-centre sits 0.05 em under its middle: the trim is twice that").toBeCloseTo(lowBy, 9);
    expect(DIGIT_GAP_MIN, "the owner's guard").toBe(4);
    expect(DIGIT_PAD_X).toBeGreaterThan(0);
  });

  it("the tabular figures are WIDER than the proportional ones the old guards measured (the reason a cell is sized from the tabular advance)", () => {
    // `font-variant-numeric: tabular-nums` is on `.st` and `.cg`, so the browser sets every digit at the tnum advance: the plain `hmtx` advance of
    // the widest digit under-reads it.
    const widestPlain = Math.max(...[..."0123456789"].map((d) => barlowBold.width(d, 1000, 0)));
    expect(barlowBold.tabularDigitWidth(1000), "tabular > the widest proportional digit").toBeGreaterThan(widestPlain);
  });
});

describe("maxDigitPx is the largest size that keeps 4 px of ink room above and below (counted)", () => {
  it("for every cell height a scorebug row could take (40..140) and every weight set: the size passes, EVERY larger size up to the capital-height bound fails, and the code's room is the face's", () => {
    let checked = 0;
    let largerChecked = 0;
    for (const weights of [[700], [800], [700, 800]] as const) {
      for (let cellH = 40; cellH <= 140; cellH++) {
        const size = maxDigitPx(cellH, weights);
        expect(size, `cell ${cellH} ${weights}: a real size`).toBeGreaterThan(0);
        expect(room(cellH, size, trimmed(cellH, size), weights), `cell ${cellH} ${weights}: ${size} px keeps 4 px each side`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - EPS);
        // The whole-pixel snap makes the room jitter by a pixel from one size to the next, so "one more px fails" is not enough: none above passes.
        const capBound = Math.floor(((cellH - 2 * DIGIT_GAP_MIN) * 1000) / barlowBold.capHeight(1000));
        for (let larger = size + 1; larger <= capBound + 3; larger++) {
          expect(room(cellH, larger, trimmed(cellH, larger), weights), `cell ${cellH} ${weights}: ${larger} px does not`).toBeLessThan(DIGIT_GAP_MIN - EPS);
          largerChecked++;
        }
        // The code's room (digitRoom) and the face-derived one (inkGaps) are the same numbers: the constants in digit-fit.ts are the font files'.
        for (const px of [size - 1, size, size + 1]) {
          for (const w of weights) {
            const code = digitRoom(cellH, px, w);
            const face = inkGaps(faceOfWeight(String(w)), px, trimmed(cellH, px), cellH);
            expect(code.above, `cell ${cellH} @ ${px} w${w}: room above`).toBeCloseTo(face.above, 2);
            expect(code.below, `cell ${cellH} @ ${px} w${w}: room below`).toBeCloseTo(face.below, 2);
          }
        }
        // Balanced: the whole-pixel snap and the 0's overshoot cost a pixel at most, so neither side is starved to feed the other.
        for (const w of weights) {
          const g = inkGaps(faceOfWeight(String(w)), size, trimmed(cellH, size), cellH);
          expect(Math.abs(g.above - g.below), `cell ${cellH} w${w}: the two gaps stay within 2 px of each other`).toBeLessThanOrEqual(2);
        }
        checked++;
      }
    }
    expect(checked, "anti-vacuity: the sweep ran (3 weight sets x 101 cells)").toBe(303);
    expect(largerChecked, "anti-vacuity: larger sizes were actually tried").toBeGreaterThan(303);
  });

  it("a shared size holds the stricter weight: 700 + 800 together never exceed either alone, and for some row it is strictly smaller than the 700's", () => {
    let checked = 0;
    let stricter = 0;
    for (let cellH = 40; cellH <= 140; cellH++) {
      const both = maxDigitPx(cellH, [700, 800]);
      expect(both, `cell ${cellH}`).toBeLessThanOrEqual(Math.min(maxDigitPx(cellH, [700]), maxDigitPx(cellH, [800])));
      if (both < maxDigitPx(cellH, [700])) stricter++;
      checked++;
    }
    expect(checked).toBe(101);
    expect(stricter, "anti-vacuity: the 800 face's taller overshoot actually binds for some row (else the table row is dead weight)").toBeGreaterThan(0);
  });

  it("the trim is load-bearing: the same size in an UNTRIMMED line (line-height = the cell) leaves the baseline under 4 px from the cell's bottom", () => {
    let checked = 0;
    for (const cellH of [31, 66, 71]) {
      const size = maxDigitPx(cellH);
      const g = inkGaps(barlowBold, size, cellH, cellH);
      expect(g.below, `cell ${cellH} at ${size} px untrimmed: the ink's bottom room`).toBeLessThan(DIGIT_GAP_MIN);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("digitsW holds the digits and the room: n tabular digits OF THE CELL'S WEIGHT, a whole pixel up, and the pad each side", () => {
    let checked = 0;
    for (const weight of WEIGHTS) {
      const face = faceOfWeight(String(weight));
      for (const count of [1, 2, 3]) {
        for (const size of [57, 66, 78, 85]) {
          const w = digitsW(count, size, weight);
          expect(w, `${count} x ${size} w${weight}`).toBeGreaterThanOrEqual(count * face.tabularDigitWidth(size) + 2 * DIGIT_PAD_X - EPS);
          expect(w - 1, `${count} x ${size} w${weight}: not a pixel wider than it must be`).toBeLessThan(count * face.tabularDigitWidth(size) + 2 * DIGIT_PAD_X);
          checked++;
        }
      }
    }
    expect(checked).toBe(24);
    expect(digitsW(3, 78, 800), "the 800 cell is wider than the 700 one for the same digits").toBeGreaterThan(digitsW(3, 78, 700));
  });
});

describe("minCellPx is the smallest cell that keeps 4 px of ink room above and below a line of digits (counted)", () => {
  it("for every size a scorebug could set (20..80) and every weight set: the cell passes by the face's own room, and EVERY smaller cell down to a bare cap height fails", () => {
    let checked = 0;
    let smallerChecked = 0;
    for (const weights of [[700], [800], [700, 800]] as const) {
      for (let size = 20; size <= 80; size++) {
        const cell = minCellPx(size, weights);
        expect(room(cell, size, trimmed(cell, size), weights), `${size} px ${weights}: a ${cell} px cell keeps 4 px each side`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - EPS);
        // Not one cell smaller passes - found by the face, not by the function under test (a cell shorter than the capitals' own height cannot hold them).
        for (let smaller = Math.ceil((size * barlowBold.capHeight(1000)) / 1000); smaller < cell; smaller++) {
          expect(room(smaller, size, trimmed(smaller, size), weights), `${size} px ${weights}: a ${smaller} px cell does not`).toBeLessThan(DIGIT_GAP_MIN - EPS);
          smallerChecked++;
        }
        // The inverse of maxDigitPx: the size fits its own cell, and (the jitter aside) is no more than that cell's largest.
        expect(maxDigitPx(cell, weights), `${size} px ${weights}: the cell's largest size is at least the size`).toBeGreaterThanOrEqual(size);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: 3 weight sets x 61 sizes").toBe(183);
    expect(smallerChecked, "anti-vacuity: smaller cells were really tried").toBeGreaterThan(183);
  });

  it("the owner's 30 px line: the row is 31 in both weights, and 30 fails by less than a pixel above the ink (the demo's table, from the face)", () => {
    expect(minCellPx(30, [700, 800])).toBe(31);
    for (const weight of WEIGHTS) {
      const at31 = inkGaps(faceOfWeight(String(weight)), 30, trimmed(31, 30), 31);
      expect(Math.min(at31.above, at31.below), `w${weight} in 31`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - EPS);
    }
    const at30 = inkGaps(faceOfWeight("700"), 30, trimmed(30, 30), 30);
    expect(at30.above, "30 px in a 30 px cell: short of the 4 px above the ink").toBeLessThan(DIGIT_GAP_MIN);
    expect(DIGIT_GAP_MIN - at30.above, "...by under a pixel").toBeLessThan(1);
    // The capitals a name is set in (700 above the baseline, nothing below) sit inside the digits' ink, so the digits' row holds the names.
    const caps = { above: Math.floor(((31 - 0.1 * 30 - 36) / 2 + 30) + 1e-9) - (barlowBold.capHeight(1000) * 30) / 1000, below: 31 - Math.ceil(((31 - 0.1 * 30 - 36) / 2 + 30) - 1e-9) };
    expect(Math.min(caps.above, caps.below), "a name's capitals keep 4 px in the same row").toBeGreaterThanOrEqual(DIGIT_GAP_MIN - EPS);
  });

  it("a size no cell can hold is a named refusal, never a silent number", () => {
    expect(() => minCellPx(0)).toThrow();
  });
});
