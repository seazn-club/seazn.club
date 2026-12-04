// The set design's SIZE TOKEN (tennis, badminton, table tennis, volleyball): how big the scorebug box is drawn, in ONE place.
//
// OWNER RULING 2026-12-04 (demo variant C, "85 % footprint"): the box was too big in every sport. Its footprint is drawn at 85 % of what the
// 1.5x mock gave (`BOX_BASE_PX`, below, is that earlier size - the scale's input), with three things the owner kept OUT of the scale:
//   - the NAMES and the SCORE DIGITS are not scaled with it: see the next ruling;
//   - no text goes under the 30 px floor (D9): the header and the lockup strips tighten only as far as a 30 px line with 4 px above and below
//     allows (`STRIP_MIN_H`), and a name's base stays at 40 px or more so its FIT floor (x 0.75) is still 30;
//   - the stack's anchors (36 off the edge, the 1250 band) do not move.
//
// OWNER RULING 2026-12-04, second (a photo of a real LED scoreboard, table tennis): the NAME is small, about half the height of the numbers, and
// the SCORE NUMBERS are big and bold in solid cells - "look at the font size". So the names go to the floor-bound 40 (`NAME_PX`) and the digits grow to
// the largest their row holds with 4 px of ink above and below (`DIGIT_PX.live`, from `shared/digit-fit.ts`; a finished set's figure the owner's 66
// so the box does not grow with every cell). The ROWS DO NOT GROW (the owner wanted a smaller box): a digit's line is trimmed so its ink sits in the
// row's middle, and the three digit cells widen to hold their digits (`SET_W`, `WON_W`, `PTS_W`), the box's width the one thing that moves.
//
// To retune, change `BOX_SCALE` and the sheet's `--st-*` / box rules the guard (`set-box-scale.test.ts`) names: it reads `set.css` and holds
// every scaled declaration to `scaled(BOX_BASE_PX.x)`, so a drifted number is named, never silently left behind. Everything TS-side that
// depends on the box's height (the safe area, the lockup, the slab and toss slots, the break items, the stale pill's bands) is derived from
// the four heights below in `set-design.tsx`.

import { digitsW, maxDigitPx } from "../shared/digit-fit";

/** The owner's pick: 85 % of the earlier footprint. */
export const BOX_SCALE = 0.85;

/** The earlier size (px, 1920 canvas; the 1.5x mock): the scale's input. */
export const BOX_BASE_PX = {
  rule: 6,
  head: 42,
  row: 78,
  lockup: 42,
  /** The serve marker's column, the volleyball kit bar's column, the name column's cap, a finished set's cell, sets won, the live points. */
  svW: 51,
  barCol: 33,
  nameMax: 350,
  setW: 81,
  wonW: 96,
  ptsW: 138,
  /** The box's own side padding and a name's right padding. */
  pad: 24,
  /** The serve marker's drawing. */
  svg: 36,
  /** The lockup's gap and its left and right padding. */
  lockupGap: 12,
  lockupPadL: 48,
  lockupPadR: 18,
  /** The name's face size and tracking. */
  name: 51,
  nameSpacing: 1.5,
  /** The live points and sets won, and a finished set's cell, as the 1.5x mock drew them: what `DIGIT_PX` grew from (the scale never touches them). */
  digitLive: 66,
  digitSet: 57,
} as const;

/** `px` at the token's scale, a whole pixel (a fractional box edge blurs on a TV). */
export const scaled = (px: number): number => Math.round(px * BOX_SCALE);

/** The shortest a strip may be and still hold its 30 px line: 4 px above and below (D9: the text floor is never scaled). */
export const STRIP_MIN_H = 38;

/** The least a name's base size may be: `FIT_FLOOR` (0.75) of it is still the 30 px text floor. */
export const NAME_MIN_PX = 40;
/** The name's face size: the owner's pick (the photo ruling), the smallest base the floor allows - smaller than the earlier 51 and than `scaled(51)` (43). */
export const NAME_PX = NAME_MIN_PX;

/** The box's four heights (the stack's TS geometry, `set-design.tsx`, is derived from these). */
export const BOX_RULE_H = scaled(BOX_BASE_PX.rule);
export const BOX_HEAD_H = Math.max(scaled(BOX_BASE_PX.head), STRIP_MIN_H);
export const BOX_ROW_H = scaled(BOX_BASE_PX.row);
export const LOCKUP_H = Math.max(scaled(BOX_BASE_PX.lockup), STRIP_MIN_H);

/** The score digits, NOT scaled with the box (the owner's two rulings). The live points (800) and sets won (700) are the largest the row holds with 4 px of
 *  ink above and below in BOTH weights (`maxDigitPx`); a finished set's figure is the owner's 66 - narrower, so the cells (up to four of them in tennis) do not widen the
 *  box by a digit's worth each. */
export const DIGIT_PX = { live: maxDigitPx(BOX_ROW_H, [700, 800]), set: 66 } as const;

/** The digit cells' widths: the scaled earlier width, or what the digits need (a finished figure and sets won are two digits, the live points three:
 *  a deuce, and the face's tabular advance) with a pad each side - whichever is more. The live points are set in weight 800, whose digits are 4 % wider
 *  than the 700 the other cells use (`DIGIT_FACES`), so that cell is sized from the 800's advance. */
export const SET_W = Math.max(scaled(BOX_BASE_PX.setW), digitsW(2, DIGIT_PX.set));
export const WON_W = Math.max(scaled(BOX_BASE_PX.wonW), digitsW(2, DIGIT_PX.live));
export const PTS_W = Math.max(scaled(BOX_BASE_PX.ptsW), digitsW(3, DIGIT_PX.live, 800));
