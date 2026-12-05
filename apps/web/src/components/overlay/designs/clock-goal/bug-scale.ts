// The clock-and-goal design's SIZE TOKENS (football, hockey, ice hockey): how big the scorebug is drawn, in ONE place.
//
// OWNER RULING 2026-12-04 (the compact scorebug, demo "one bar": a single thin row, the kit stripe and the name, the score in a dark cell, the other
// side, then the orange clock cell with the reading and the period on one line): about half the footprint, with a full name up to 12 characters and EVERY
// text exactly 30 px - the names, the scores, the clock reading and its period. Nothing is under 30, nothing is shrunk by a Fit, nothing is exempt: the
// clock cell's own 48 / 60 words are 30 now (a status word, an interval, a shoot-out word, the reading). That replaces the two earlier rulings the same
// day (85 % of the 1.5x mock; then names small and the digit big - a photo of an LED scoreboard), whose `BUG_SCALE` and `BUG_BASE_PX` are gone: the bug is
// no longer a scale of an earlier size but is built up from the text.
//
// So the row is the smallest cell that holds a 30 px line with 4 px of ink above and below it in both weights the page sets digits in (`ROW_PX`,
// `shared/compact.ts`: 31) under a 3 px lime rule, a 2 px divider between the two sides; the score cell is as wide as two digits need (`digitsW`). The
// lockup strip under the bug keeps its 30 px line with 4 px each side (`STRIP_PX`, 38).
//
// To retune, change a token in `shared/compact.ts` or here: `bug-scale.test.ts` reads `clock-goal.css` and holds every declaration that follows a token
// to it. Everything TS-side that hangs off the bug (the safe area, the lockup, the slab slot, the break items, the state column, the stale pill's bands) is
// derived from the heights below.
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../shared/compact";
import { digitsW } from "../shared/digit-fit";

/** Every text the bug draws: the names, the scores, the clock reading and its period. The owner's one size. */
export const NAME_PX = TEXT_PX;
export const DIGIT_PX = TEXT_PX;
export const CLOCK_PX = TEXT_PX;

/** The bug's pinned heights (the design's TS geometry, `clock-goal-design.tsx`, is derived from these). */
export const BUG_TOP = 36;
export const BUG_RULE_H = RULE_PX;
/** The body under the rule: ONE row, which a side, the score cell and the clock cell each stand as tall as. */
export const BUG_BODY_H = ROW_PX;
export const SIDE_H = ROW_PX;
export const LOCKUP_H = STRIP_PX;
/** The divider between the two sides, and a side's kit stripe (the demo's 6, a stripe the row's height). */
export const BUG_DIV_W = DIVIDER_PX;
export const KIT_BAR_W = 6;
/** The bottom of the bug's band: the bug and the lockup under it. Everything the design airs below starts from it. */
export const BAND_BOTTOM = BUG_TOP + BUG_RULE_H + BUG_BODY_H + LOCKUP_H;

/** The score cell's width: what two digits need (the face's tabular advance, a pad each side). */
export const SCORE_W = digitsW(2, DIGIT_PX);
/** The widest a name cell draws (the widest 12 capitals of the face and the cell's padding fit it: `bug-scale.test.ts`), and the clock cell's left and right padding. */
export const NAME_MAX = 310;
export const CLOCK_PAD_X = 14;
