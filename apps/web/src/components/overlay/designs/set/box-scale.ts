// The set design's SIZE TOKEN (tennis, badminton, table tennis, volleyball): how big the scorebug box is drawn, in ONE place.
//
// OWNER RULING 2026-12-04 (demo variant C, "85 % footprint"): the box was too big in every sport. Its footprint is drawn at 85 % of what the
// 1.5x mock gave (`BOX_BASE_PX`, below, is that earlier size - the scale's input), with three things the owner kept OUT of the scale:
//   - the NAMES are smaller (43 px) but the SCORE DIGITS are not scaled at all (66 px live points and sets won, 57 px finished-set cells), so
//     the numbers are relatively bigger in a smaller box;
//   - no text goes under the 30 px floor (D9): the header and the lockup strips tighten only as far as a 30 px line with 4 px above and below
//     allows (`STRIP_MIN_H`), and a name's base stays at 40 px or more so its FIT floor (x 0.75) is still 30;
//   - the stack's anchors (36 off the edge, the 1250 band) do not move.
//
// To retune, change `BOX_SCALE` and the sheet's `--st-*` / box rules the guard (`set-box-scale.test.ts`) names: it reads `set.css` and holds
// every scaled declaration to `scaled(BOX_BASE_PX.x)`, so a drifted number is named, never silently left behind. Everything TS-side that
// depends on the box's height (the safe area, the lockup, the slab and toss slots, the break items, the stale pill's bands) is derived from
// the four heights below in `set-design.tsx`.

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
  /** The live points and sets won, and a finished set's cell: the figures the scale does NOT touch. */
  digitLive: 66,
  digitSet: 57,
} as const;

/** `px` at the token's scale, a whole pixel (a fractional box edge blurs on a TV). */
export const scaled = (px: number): number => Math.round(px * BOX_SCALE);

/** The shortest a strip may be and still hold its 30 px line: 4 px above and below (D9: the text floor is never scaled). */
export const STRIP_MIN_H = 38;

/** The least a name's base size may be: `FIT_FLOOR` (0.75) of it is still the 30 px text floor. */
export const NAME_MIN_PX = 40;
/** The name's face size. Smaller than the earlier 51, never under `NAME_MIN_PX`: `scaled(51)` is 43. */
export const NAME_PX = Math.max(scaled(BOX_BASE_PX.name), NAME_MIN_PX);

/** The score digits, NOT scaled (owner, 2026-12-04): the live points and sets won, and a finished set's cell. The header, rows and widths
 *  shrink round them. These are the earlier sizes, kept. */
export const DIGIT_PX = { live: BOX_BASE_PX.digitLive, set: BOX_BASE_PX.digitSet } as const;

/** The box's four heights (the stack's TS geometry, `set-design.tsx`, is derived from these). */
export const BOX_RULE_H = scaled(BOX_BASE_PX.rule);
export const BOX_HEAD_H = Math.max(scaled(BOX_BASE_PX.head), STRIP_MIN_H);
export const BOX_ROW_H = scaled(BOX_BASE_PX.row);
export const LOCKUP_H = Math.max(scaled(BOX_BASE_PX.lockup), STRIP_MIN_H);
