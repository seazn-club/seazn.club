// The set design's SIZE TOKENS (tennis, badminton, table tennis, volleyball): how big the scorebug box is drawn, in ONE place.
//
// OWNER RULING 2026-12-04 (the compact scorebug, demo variant C "no header strip"; the reference is a beach-volleyball scorebug: two thin rows, the
// sets won on the left, the serve and the name, the per-set scores on the right): about half the footprint, with a full name up to 12 characters and
// EVERY text exactly 30 px - the names, the digits, the left cell and the orange unit / timer cell. Nothing is under 30, nothing is shrunk by a Fit, and
// nothing is exempt. That replaces the two earlier rulings the same day (85 % of the 1.5x mock; then names small and digits big - a photo of an LED
// scoreboard), whose `BOX_SCALE` and `BOX_BASE_PX` are gone: the box is no longer a scale of an earlier size but is built up from the text.
//
// So the row is the smallest cell that holds a 30 px line with 4 px of ink above and below it in both weights the page sets digits in (`ROW_PX`,
// `shared/compact.ts`: 31), the rule over the box is 3 and the divider between the rows 2; a digit cell is as wide as its digits need (`digitsW`: the
// face's tabular advance and a pad each side). The header strip is gone: the unit and the match timer are the orange cell at the right end. The lockup
// strip under the box keeps its 30 px line with 4 px each side (`STRIP_PX`, 38).
//
// To retune, change a token in `shared/compact.ts` or here: `set-box-scale.test.ts` reads `set.css` and holds every declaration that follows a token
// to it, so a number that no longer follows is named, never silently left behind. Everything TS-side that hangs off the box (the safe area, the lockup, the
// slab and toss slots, the break items, the stale pill's bands) is derived from the heights below in `set-design.tsx`.
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../shared/compact";
import { digitsW } from "../shared/digit-fit";

/** Every text the box draws: the names, the digits, the unit and the timer. The owner's one size. */
export const NAME_PX = TEXT_PX;
export const DIGIT_PX = TEXT_PX;

/** The box's heights (the stack's TS geometry, `set-design.tsx`, is derived from these): the lime rule, a row, the divider between the rows, the lockup
 *  strip. */
export const BOX_RULE_H = RULE_PX;
export const BOX_ROW_H = ROW_PX;
export const BOX_DIV_H = DIVIDER_PX;
export const LOCKUP_H = STRIP_PX;

/** The digit cells' widths: what their digits need - two for a finished figure and for the sets won (700), three for the live points (800: its digits are
 *  4 % wider than the 700's, `DIGIT_FACES`) - with a pad each side. */
export const SET_W = digitsW(2, DIGIT_PX);
export const WON_W = digitsW(2, DIGIT_PX);
export const PTS_W = digitsW(3, DIGIT_PX, 800);

/** The serve marker's column and its drawing, the volleyball kit bar's column, the name column's cap (the widest 12 capitals of the face and the name's
 *  padding fit it: `set-box-scale.test.ts`), and the orange cell's cap (the widest line it can draw: `set-css.test.ts`). */
export const SV_W = 30;
export const SV_SVG = 20;
export const BAR_COL = 6;
export const NAME_MAX = 300;
export const HEAD_MAX = 560;
