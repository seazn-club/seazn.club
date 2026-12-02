// `_THEMES.md` §1's size step, measured (W2-F45).
//
// "Team names never wrap and never truncate on the overlay… a name longer than
// the cell can hold at 45 px falls to the entrant's short name, then to the
// three-letter code; this is the only size step." Nothing in CSS can express
// that: wrapping and an ellipsis are the two things CSS offers and §1 forbids
// both, so the rung is a MEASUREMENT the browser makes.
//
// SPLIT ON PURPOSE. `pickNameRung` is arithmetic and is unit-tested; everything
// that touches a box is in `availableNameWidth`, which `apps/web` vitest
// (`environment: "node"`) cannot run and the e2e covers instead.

/**
 * How much room a step UP has to find before it is taken.
 *
 * Not a cosmetic margin — see `pickNameRung`. 8 px at a 45 px face is under a
 * third of one character's width, so no name is held a rung lower than it needs
 * to be by a visible amount.
 */
export const NAME_RUNG_HYSTERESIS_PX = 8;

/**
 * The rung to render: the FIRST (longest) candidate that fits `available`.
 *
 * Falls to the LAST rung when none fits. That is the three-letter code, which
 * at 45 px is ~70 px wide and fits any cell the bar can produce; the branch
 * exists for the degenerate frame (a 200-px cell during a resize) and clips
 * there rather than painting over the brand mark.
 *
 * WHY `current` AND A HYSTERESIS. The team cell is `flex: 1 1 auto` (§3), so
 * its basis — and therefore the space its name gets — GROWS with the name
 * actually rendered. A rung that fits only because a shorter one is on screen
 * would stop fitting the moment it was taken, and the two would chase each
 * other for the length of the broadcast. Requiring `NAME_RUNG_HYSTERESIS_PX` of
 * spare room to step UP makes "fits at the shorter rung" strictly stronger than
 * "does not fit at the longer one", so no pair of rungs can alternate.
 *
 * @param widths  each candidate's natural width, longest-first order
 * @param available  the width the name may occupy, from `availableNameWidth`
 * @param current  the rung on screen; a step up must clear the hysteresis
 */
export function pickNameRung(
  widths: readonly number[],
  available: number,
  current = 0,
  hysteresis: number = NAME_RUNG_HYSTERESIS_PX,
): number {
  for (let i = 0; i < widths.length; i++) {
    const room = i < current ? available - hysteresis : available;
    if (widths[i]! <= room) return i;
  }
  return Math.max(0, widths.length - 1);
}

/**
 * The width the name element may occupy: its own box, plus the slack the
 * score's `margin-left: auto` (§3) is currently absorbing.
 *
 * READING THE GAP IS WHAT MAKES THIS EXACT IN BOTH STATES. The name is
 * `flex: 0 1 auto; min-width: 0`, so when it FITS its box is its natural width
 * and the leftover sits in the auto margin ahead of the score; when it does NOT
 * fit its box is exactly the space it was allotted and the margin is zero.
 * Either way box + slack is the same number — the space the name may have —
 * which is why a rung can be chosen from any rung without the answer depending
 * on which one happens to be on screen.
 *
 * Returns 0 for an unlaid-out element (a display:none preview, a node not in
 * the document), where every candidate would otherwise read as too wide.
 */
export function availableNameWidth(el: HTMLElement): number {
  const box = el.getBoundingClientRect().width;
  if (box === 0) return 0;
  const next = el.nextElementSibling;
  // An absolutely positioned sibling (`.ovl-led` is `position: absolute`) is
  // not a flex item and its left edge says nothing about the slack.
  if (!(next instanceof HTMLElement) || getComputedStyle(next).position === "absolute") return box;
  const parent = el.parentElement;
  const gap = parent === null ? 0 : parseFloat(getComputedStyle(parent).columnGap) || 0;
  const slack = next.getBoundingClientRect().left - el.getBoundingClientRect().right - gap;
  return box + Math.max(0, slack);
}

/**
 * The overlay's text floor (spec 2026-10-15 §4.5, D9): no overlay text below this many px at 1920×1080. The code's scale
 * never takes it under (`codeFitScale`'s `minScale`, as `BugCode` derives it from the code's own computed font size).
 */
export const CODE_TEXT_FLOOR_PX = 30;

/**
 * The bug's code column, measured too (#987 confirm pass N2). `_THEMES.md` §4 draws the code at Barlow 48/600 in a
 * 96 px column — a width chosen for three-letter codes. The pair rule (`disambiguatedShorts`) mints four, and the widest
 * of them paint past the column into the gap before the cells: WOME 100.4 px, TOWN 99.1, and four of the face's widest
 * capital (ÆÆÆÆ) 141.1. R51 (groups 1-2 G2b) lets the label be the NAME itself up to `BOX_NAME_MAX_CHARS` (8): eight
 * capitals are about 200 px, which would need a scale of about 0.48 — 23 px type, below the 30 px floor.
 *
 * The column stays, and a code that does not fit it SCALES DOWN to it — a transform on the code alone, so the column,
 * the row and every other box keep their place, and a code that fits (every three-letter code, HARL at 86.8) is drawn
 * exactly as before. Uniform, so the glyphs keep their shape. The scale is held at `minScale` (the text floor over the
 * code's font size); a code that still does not fit there is `codeColumnWidth`'s: the column widens to the scaled code.
 *
 * @param natural  the code's natural (unscaled) width, in layout px
 * @param room  the column's declared width, in layout px
 * @param minScale  the floor as a scale (`CODE_TEXT_FLOOR_PX / the code's computed font-size`); REQUIRED, so a caller
 *          cannot forget it. NaN or 0 is no floor — the pre-R51 behaviour.
 * @returns 1 when the code fits, or when either box is unmeasured — a box that is not laid out reads 0 (or NaN), and
 *          a code is never shrunk on a measurement that did not happen; else `room / natural`, but never below the floor
 */
export function codeFitScale(natural: number, room: number, minScale: number): number {
  if (!Number.isFinite(natural) || !Number.isFinite(room) || !(natural > 0) || !(room > 0)) return 1;
  if (natural <= room) return 1;
  const floor = Number.isFinite(minScale) && minScale > 0 ? minScale : 0;
  return Math.max(floor, room / natural);
}

/**
 * The width the code's column widens to when the floor held the scale above `room / natural` (R51): exactly the scaled
 * code, `natural * scale`. `null` when the code fits the declared column — the column is then left as the stylesheet has
 * it — and on a box that was not measured.
 */
export function codeColumnWidth(natural: number, room: number, scale: number): number | null {
  if (!Number.isFinite(natural) || !Number.isFinite(room) || !(natural > 0) || !(room > 0)) return null;
  const drawn = natural * scale;
  return drawn > room + 0.01 ? drawn : null;
}
