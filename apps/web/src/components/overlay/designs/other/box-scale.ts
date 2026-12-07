// The "other" design's SIZE TOKENS (carrom, generic and - H8 - chess): how big the scorebug box is drawn, in ONE place.
//
// The same compact scorebug the set box and the clock-and-goal bar draw (OWNER RULING 2026-12-04: every text exactly 30 px, a name whole up to 12 characters,
// `shared/compact.ts`), plus the one thing those two dropped and this design keeps: the HEADER STRIP above the rows (mock g3m06d1, section 4: the board and the timer
// for carrom, LIVE for generic, the board and the time control for chess). The strip is the shortest that holds a 30 px line with 4 px above and below
// (`STRIP_PX`, 38, the same as the lockup under the box), so the box is 3 + 38 + 31 + 2 + 31 = 105 px against the set box's 67.
//
// THE HEADER STRIP'S TRACKING is the one open owner choice of the mocks (HS1-HS8): option A is the signed 3.95 px, option B a tighter 2 px at the same 30 px.
// It is ONE token, so a swap is one number and `other-css.test.ts` (which reads `other.css`) names the declaration that no longer follows it. Built as B, the
// orchestrator's recommendation: at A, eight of the mocks' frames widen the box past its rows.
//
// To retune, change a token in `shared/compact.ts` or here: `other-css.test.ts` reads `other.css` and holds every declaration that follows a token to it.
import { DIVIDER_PX, ROW_PX, RULE_PX, STRIP_PX, TEXT_PX } from "../shared/compact";
import { digitsW } from "../shared/digit-fit";

/** Every text the box draws: the names, the digits, the header strip. The owner's one size. */
export const BOX_TEXT_PX = TEXT_PX;

/** The box's heights, top to bottom: the lime rule, the header strip, a row, the divider between the rows (the lockup strip hangs under the box). */
export const BOX_RULE_H = RULE_PX;
export const BOX_HEAD_H = STRIP_PX;
export const BOX_ROW_H = ROW_PX;
export const BOX_DIV_H = DIVIDER_PX;
export const LOCKUP_H = STRIP_PX;
/** Chess's TIE-BREAK chip: a block of its own inside the strip, 3 px of strip above and below it. 32 px, not the mock's 30: a 30 px line in a 30 px block leaves 3.6 px of ink room
 *  above its capitals, under the house 4 px floor (`DIGIT_GAP_MIN`), and 32 leaves 4.6. */
export const CHIP_H = BOX_HEAD_H - 6;

/** The header strip's letter-spacing, px: option B of the mocks' HS1-HS8 (A is 3.95). */
export const HEAD_TRACKING_PX = 2;

/** The toss card's title at its TRUE size (the signed mock g3m06d1's own `.g_toss h3`: 62 px, 3 px tracking; orchestrator ruling "toss title at true size"): the card is a raised
 *  card, not the compact box, so it does not take the box's 30 px. `Fit` shrinks it by at most the 75 % floor (46.5 px, still over 30). The coin beside it is 114 px. */
export const TOSS_TITLE_PX = 62;
export const TOSS_TITLE_TRACKING_PX = 3;
export const TOSS_COIN_PX = 114;

/** The digit cells' widths: what their digits need - two for a finished game (700), three for the live cell and the generic tally (800: its digits are 4 % wider
 *  than the 700's, `DIGIT_FACES`) - with a pad each side. A cell grows to its content past these (`minmax(w, max-content)`), so a line like "N/R" never clips. */
export const GAME_W = digitsW(2, BOX_TEXT_PX);
export const LIVE_W = digitsW(3, BOX_TEXT_PX, 800);

/** The coin / tick column, the kit bar's column, the name column's cap (the widest 12 capitals of the face and the name's padding fit it) and the header
 *  strip's cap (the widest label the strip can say, with its timer or its chip: chess's Spanish and French delay-clock label with the armageddon chip is 926). */
export const MARK_W = 30;
export const KIT_COL = 6;
export const NAME_MAX = 300;
export const HEAD_MAX = 940;
