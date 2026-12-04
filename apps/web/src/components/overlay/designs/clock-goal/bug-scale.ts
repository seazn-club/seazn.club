// The clock-and-goal design's SIZE TOKEN (football, hockey, ice hockey): how big the scorebug is drawn, in ONE place.
//
// OWNER RULING 2026-12-04 (demo variant C, "85 % footprint"): the bug was too big in every sport. It is drawn at 85 % of what the 1.5x mock
// gave (`BUG_BASE_PX`, below, is that earlier size - the scale's input), with the owner's three exceptions:
//   - the NAMES are smaller (43 px) but the SCORE DIGITS are not scaled at all (72 px), so the numbers read relatively bigger;
//   - no text goes under the 30 px floor (D9): the lockup strip tightens only as far as a 30 px line with 4 px above and below allows
//     (`STRIP_MIN_H`), a name's base stays at 40 px or more so its FIT floor (x 0.75) is still 30, and the clock cell's own words (48 / 60 / 30)
//     keep their sizes - the cell is redrawn on ONE line instead (a stacked 48 + 30 is 81 px and cannot sit in a 71 px side row);
//   - the bug's anchors (left edge, 36 from the top, the 1718 band) do not move.
//
// To retune, change `BUG_SCALE`: the TS geometry below follows, and `bug-scale.test.ts` reads `clock-goal.css` and holds every scaled
// declaration to `scaled(BUG_BASE_PX.x)`, so a number that no longer follows the token is named, never silently left behind. Everything TS-side
// that hangs off the bug (the safe area, the lockup, the slab slot, the break items, the state column, the stale pill's bands) is derived from
// the heights below.

/** The owner's pick: 85 % of the earlier footprint. */
export const BUG_SCALE = 0.85;

/** The earlier size (px, 1920 canvas; the 1.5x mock): the scale's input. */
export const BUG_BASE_PX = {
  top: 36,
  rule: 6,
  /** The body under the rule (the bug is rule + body tall); a side's row sits in it, centred. */
  body: 90,
  side: 84,
  lockup: 42,
  /** The bug's left padding, a side's colour bar (width, height, right margin), the code cell's floor width. */
  padLeft: 48,
  barW: 9,
  barH: 54,
  barMargin: 18,
  codeMinW: 138,
  /** The score cell (width, height) and its margins (right, left). */
  scoreW: 96,
  scoreH: 84,
  scoreMarginR: 24,
  scoreMarginL: 12,
  /** The clock cell's left margin. */
  clockMarginL: 12,
  /** The lockup's gap and its left and right padding. */
  lockupGap: 12,
  lockupPadL: 48,
  lockupPadR: 18,
  /** The name's face size and tracking. */
  name: 57,
  nameSpacing: 3,
  /** The score digit: the figure the scale does NOT touch. */
  digit: 72,
} as const;

/** `px` at the token's scale, a whole pixel (a fractional box edge blurs on a TV). */
export const scaled = (px: number): number => Math.round(px * BUG_SCALE);

/** The shortest a strip may be and still hold its 30 px line: 4 px above and below (D9: the text floor is never scaled). */
export const STRIP_MIN_H = 38;

/** The least a name's base size may be: `FIT_FLOOR` (0.75) of it is still the 30 px text floor. */
export const NAME_MIN_PX = 40;
/** The name's face size: the owner's pick, 43 (demo C), smaller than the earlier 57 and over `NAME_MIN_PX`. It is NOT `scaled(57)` (48): the
 *  names shrink further than the box does, so the digits read relatively bigger. */
export const NAME_PX = 43;

/** The score digit, NOT scaled (owner, 2026-12-04): it keeps the earlier 72 px, in a score cell that is 71 tall (the row is now about as tall as the digit's own size). */
export const DIGIT_PX = BUG_BASE_PX.digit;

/** The clock cell's left and right padding on its one line (the demo's 16, a pixel over the scaled 15 so the reading is not tight on the edge). */
export const CLOCK_PAD_X = 16;

/** The bug's pinned heights (the design's TS geometry, `clock-goal-design.tsx`, is derived from these). */
export const BUG_TOP = BUG_BASE_PX.top;
export const BUG_RULE_H = scaled(BUG_BASE_PX.rule);
export const BUG_BODY_H = scaled(BUG_BASE_PX.body);
/** A side's row (the code, the score and the clock cell all stand this tall inside the body). */
export const SIDE_H = scaled(BUG_BASE_PX.side);
export const LOCKUP_H = Math.max(scaled(BUG_BASE_PX.lockup), STRIP_MIN_H);
/** The bottom of the bug's band: the bug and the lockup under it. Everything the design airs below starts from it. */
export const BAND_BOTTOM = BUG_TOP + BUG_RULE_H + BUG_BODY_H + LOCKUP_H;
