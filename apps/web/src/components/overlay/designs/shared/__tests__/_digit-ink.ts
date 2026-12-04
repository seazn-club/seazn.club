// Where a score digit's INK sits in its cell, worked from the house face's own metrics (`_font-measure.ts`), so a guard can say "4 px above and
// below" about what the viewer sees and not about a number written in a sheet. Leading underscore = helper, not a suite.
import { barlowBold, barlowExtraBold, type Face } from "../../clock-goal/__tests__/_font-measure";

/** The face a score digit is drawn in, from the sheet's own `font-weight` for it (the page loads Barlow Condensed 600/700/800; a digit is 700 or 800 and the
 *  two differ in width: 498 against 520 per mille). Any other weight is a named premise, never a silent Bold. */
export function faceOfWeight(weight: string | undefined): Face {
  if (weight === "700") return barlowBold;
  if (weight === "800") return barlowExtraBold;
  throw new Error(`premise: a score digit is set in weight 700 or 800 (the sheet says ${String(weight)})`);
}

/** Space between the cell's top and the highest digit's ink, and between the lowest digit's ink and the cell's bottom, for digits set at `size` px
 *  in a line box `lineHeight` tall that stands at the top of a cell `cellH` tall (text-align and the cell's own height do the rest). The ink is the
 *  digits' OUTLINES (the 8's top, the 0's undershoot), not the capitals' nominal height: a browser draws the curve. The baseline is laid the way
 *  Blink lays it, read off the face file: ascent and descent each rounded to a whole px, the line's slack split evenly about that content area, and
 *  the baseline snapped to a whole pixel (Chrome floors it: 61.9 was drawn at 61). The snap's direction is not this reader's to guess, so the room
 *  ABOVE is worked at the floor and the room BELOW at the ceiling: the worse of the two whole-pixel neighbours each way. */
export function inkGaps(face: Face, size: number, lineHeight: number, cellH: number): { above: number; below: number } {
  const ascent = Math.round(face.ascent(size));
  const descent = Math.round(face.descent(size));
  const baseline = (lineHeight - (ascent + descent)) / 2 + ascent;
  const ink = face.digitInk(size);
  return { above: Math.floor(baseline + 1e-9) - ink.above, below: cellH - Math.ceil(baseline - 1e-9) - ink.below };
}

/** The owner's ratio (2026-12-04, the LED-scoreboard photo): a name is "about half the height of the numbers", so a digit is at least this many
 *  times its name's font size (the floor-bound 40 against the largest digit its row holds is 1.95 in the set box, 2.1 in the bug). */
export const DIGIT_TO_NAME_MIN = 1.9;
/** How far the room above a digit's ink may differ from the room below it, px: the whole-pixel baseline snap and the 0's overshoot cost one pixel
 *  each at most, so a digit that is lopsided by more than this is not centred. */
export const GAP_SKEW_MAX = 2;

/** A sheet's `line-height` as px for a digit of `size` px: a plain `<n>px`, or `calc(<n>px | var(--x) - <k>em)` with `vars` resolving `--x`. A
 *  form this cannot read is a named premise, never a silent number. */
export function lineHeightPx(value: string | undefined, size: number, vars: Readonly<Record<string, number>> = {}): number {
  if (value === undefined) throw new Error("premise: the digit's line-height is declared");
  const plain = /^(-?\d+(?:\.\d+)?)px$/.exec(value);
  if (plain !== null) return Number(plain[1]);
  const calc = /^calc\(\s*(?:var\((--[\w-]+)\)|(-?\d+(?:\.\d+)?)px)\s*-\s*(\d*\.?\d+)em\s*\)$/.exec(value);
  if (calc === null) throw new Error(`premise: line-height ${value} is a px length or calc(<px|var> - <n>em)`);
  const base = calc[1] !== undefined ? vars[calc[1]] : Number(calc[2]);
  if (base === undefined || Number.isNaN(base)) throw new Error(`premise: line-height ${value} names a variable the caller resolved`);
  return base - Number(calc[3]) * size;
}
