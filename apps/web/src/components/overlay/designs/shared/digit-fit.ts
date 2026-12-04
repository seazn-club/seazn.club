// What a SCORE DIGIT needs of its cell, for both designs that draw one (the set design's box, the clock-and-goal design's bug). One place,
// because the owner's ruling (2026-12-04, the LED-scoreboard photo: names small, numbers big and bold, about two to one) is a RATIO and
// the two designs must keep it the same way: the digit is as big as its row lets it be with 4 px of room above and below its INK, the name is
// the 30 px floor's smallest base (40, so its fit floor x 0.75 is still 30), and a cell is as wide as its digits need.
//
// Every number here is the HOUSE FACE's own (Barlow Condensed 700 and 800, the page's `--font-barlow`) written once; the guards
// (`set-box-scale.test.ts`, `bug-scale.test.ts`, `digit-fit.test.ts`) read them back off the font file itself, so a face swap names this file.
// The ink is measured on the digits' OUTLINES, not the capitals' nominal 700: the 8 rises to 713 (Bold) and the 0 dips to -11, so a guard spent on the
// cap height alone leaves a round digit about a pixel closer to the edge than the owner's 4 px (measured in Chrome, 2026-12-04).

/** The room a digit's ink keeps above and below inside its cell, px (the owner's guard). */
export const DIGIT_GAP_MIN = 4;
/** The face's capital and lining-digit height, per mille of the font size (`OS/2` `sCapHeight` 700 of 1000). */
export const CAP_HEIGHT_PERMILLE = 700;
/** The face's ascent and descent, per mille of the font size (`hhea`, the same in every weight; the typo metrics are the same and the face asks for them). */
export const ASCENT_PERMILLE = 1000;
export const DESCENT_PERMILLE = 200;
/** What a weight's digits are, per mille of the font size: one TABULAR advance (`GSUB` `tnum`: all ten digits the same; both sheets turn `tabular-nums` on)
 *  and how far the digits' INK rises over the baseline (the 8) and drops under it (the 0) - the outlines, not the capitals' nominal 700. The page loads
 *  Barlow Condensed 600/700/800 (`lib/fonts.ts`): the score digits are 700 (the bug's score, the set box's sets won and finished sets) or 800 (the set
 *  box's live points), and the 800's digits are 4 % WIDER than the 700's, so a cell is sized from the weight it is set in. `digit-fit.test.ts` reads each
 *  row back off the font file. */
export const DIGIT_FACES = {
  700: { advance: 498, above: 713, below: 11 },
  800: { advance: 520, above: 714, below: 12 },
} as const;
export type DigitWeight = keyof typeof DIGIT_FACES;
/** The room a digit string keeps to each side inside its cell, px. */
export const DIGIT_PAD_X = 4;
/** A digit's ink sits LOW in a line box set at the line's own height: the face's ascent (1000) over its descent (200) puts the baseline
 *  at `lineHeight / 2 + 0.4 em` and the cap top at `lineHeight / 2 - 0.3 em`, so the ink's centre is 0.05 em under the line's. The
 *  digit's `line-height` is the cell's height LESS this twice (`calc(<cell> - 0.1em)`), which lifts the ink to the cell's middle. */
export const CAP_LINE_TRIM_EM = 0.1;

const EPS = 1e-9;

/** Where the digit's baseline lands, px under the top of a cell `cellH` tall whose digit has `line-height: calc(<cell> - 0.1em)`: the way
 *  the browser lays the line out. Blink rounds the face's ascent and descent to whole px, splits the line's slack evenly about that content
 *  area, and puts the baseline on a WHOLE pixel (measured in Chrome: 61.9 laid at 61, 56.2 at 56, 67.0 at 67 - it floors). So a guard has to
 *  take the baseline's whole-pixel neighbours on both sides: `floor` for the room above the ink, `ceil` for the room below. */
export function digitBaseline(cellH: number, px: number): number {
  const ascent = Math.round((px * ASCENT_PERMILLE) / 1000);
  const descent = Math.round((px * DESCENT_PERMILLE) / 1000);
  const line = cellH - CAP_LINE_TRIM_EM * px;
  return (line - (ascent + descent)) / 2 + ascent;
}

/** The room above the highest digit's ink and below the lowest's for `px` in a cell `cellH` tall, the baseline taken at its worse whole pixel, for the digits
 *  of one `weight` (700 unless the cell is set in another). */
export function digitRoom(cellH: number, px: number, weight: DigitWeight = 700): { above: number; below: number } {
  const baseline = digitBaseline(cellH, px);
  const face = DIGIT_FACES[weight];
  return {
    above: Math.floor(baseline + EPS) - (face.above * px) / 1000,
    below: cellH - Math.ceil(baseline - EPS) - (face.below * px) / 1000,
  };
}

/** The largest whole font size whose digit ink leaves `DIGIT_GAP_MIN` above and below in a cell `cellH` tall (the digit lifted by
 *  `CAP_LINE_TRIM_EM`, the baseline on its worse whole pixel) in EVERY one of `weights` - cells set in two weights that share a size must hold both.
 *  It searches DOWN from the capital-height bound (the ink is never shorter than the capitals), because the whole-pixel snap makes the room jitter by a
 *  pixel from one size to the next: the largest size that passes is not the first below one that fails. */
export function maxDigitPx(cellH: number, weights: readonly DigitWeight[] = [700]): number {
  for (let px = Math.floor(((cellH - 2 * DIGIT_GAP_MIN) * 1000) / CAP_HEIGHT_PERMILLE); px > 0; px--) {
    if (weights.every((w) => {
      const r = digitRoom(cellH, px, w);
      return r.above >= DIGIT_GAP_MIN - EPS && r.below >= DIGIT_GAP_MIN - EPS;
    })) return px;
  }
  throw new Error(`no digit size keeps ${DIGIT_GAP_MIN} px above and below in a ${cellH} px cell`);
}

/** The smallest whole-px cell that holds a line of digits at `px` with `DIGIT_GAP_MIN` of ink room above and below in EVERY one of `weights` (the line
 *  trimmed by `CAP_LINE_TRIM_EM`, the baseline on its worse whole pixel): the inverse of `maxDigitPx`. The compact scorebug (owner, 2026-12-04: every
 *  text exactly 30 px) is the first caller - its ROW is this, 31 px for a 30 px line in 700 and 800 - so a row is never a number typed beside a size.
 *  The capitals a name is set in rise 700 and sink 0, inside the digits' 713 / 11, so a cell that holds the digits holds the names too. It searches UP
 *  from the capital-height bound (no cell under it can hold the ink), the whole-pixel snap again making the first fit the answer only because every
 *  smaller cell was tried. */
export function minCellPx(px: number, weights: readonly DigitWeight[] = [700]): number {
  for (let cell = Math.ceil((px * CAP_HEIGHT_PERMILLE) / 1000) + 2 * DIGIT_GAP_MIN; cell <= 8 * px; cell++) {
    if (weights.every((w) => {
      const r = digitRoom(cell, px, w);
      return r.above >= DIGIT_GAP_MIN - EPS && r.below >= DIGIT_GAP_MIN - EPS;
    })) return cell;
  }
  throw new Error(`no cell holds a ${px} px digit with ${DIGIT_GAP_MIN} px above and below`);
}

/** The width a cell needs for `count` tabular digits of `weight` at `px`: their advance (a whole pixel up) and the room to each side. */
export const digitsW = (count: number, px: number, weight: DigitWeight = 700): number =>
  Math.ceil((count * px * DIGIT_FACES[weight].advance) / 1000) + 2 * DIGIT_PAD_X;
