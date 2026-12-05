// The COMPACT SCOREBUG's tokens, for both designs that draw one (the set box: tennis, badminton, table tennis, volleyball; the clock-and-goal bar:
// football, hockey, ice hockey). One place, because the owner's ruling is one size and one rhythm for both.
//
// OWNER RULING 2026-12-04 (the demo `scorebug-size/compact.html`, variants "C, no header strip" and "one bar"; the reference is a beach-volleyball
// scorebug - two thin rows, sets won on the left, serve and name, the per-set scores on the right): reduce the scorebug to about half, with a full
// name up to 12 characters and EVERY scorebug text exactly 30 px - the names, the digits, the left cell, the unit and the clock. Nothing under 30,
// no Fit shrink, no exemption. The row is then no bigger than the smallest that keeps the owner's 4 px of ink above and below a 30 px line in both
// the weights the page sets digits in (`minCellPx`); the rule over the box, the divider between the rows and the strips are the demo's.
import { minCellPx } from "./digit-fit";

/** Every scorebug text: the names, the digits (700 and 800), the unit and timer cell, the clock and its period. The owner's one size (the 30 px floor, D9). */
export const TEXT_PX = 30;

/** A row of the bug: the smallest cell that holds a `TEXT_PX` line of digits in 700 and 800 with 4 px of ink room above and below (the capitals the names
 *  are set in sit inside the digits' ink, so the same row holds them). 31 for 30. */
export const ROW_PX = minCellPx(TEXT_PX, [700, 800]);

/** The lime rule over the box (the demo's 3, the earlier 5 and 6) and the divider between a box's two rows. */
export const RULE_PX = 3;
export const DIVIDER_PX = 2;

/** The shortest a strip may be and still hold its 30 px line with 4 px above and below (D9: the text floor): the lockup under the bug, a sponsor's strip,
 *  the timer pill. A strip is measured by its line box, a stricter measure than the ink the rows are held to. */
export const STRIP_PX = TEXT_PX + 2 * 4;
