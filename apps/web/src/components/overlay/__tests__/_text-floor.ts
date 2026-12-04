// The overlay's text floor and its ONE exception, for every scan that holds a stylesheet to "no overlay text below 30 px" (spec 2026-10-15 4.5, D9).
// Leading underscore = helper, not a suite. The scans (`overlay-readability-css`, `set-css`, `clock-goal-css`, `bug-scale`, `set-box-scale`, the cricket sheet's
// label pin and the effective-lockup sweep) import it instead of each typing 30 and a private list of what is exempt: the floor and the exception have ONE home.

export const TEXT_FLOOR_PX = 30;

export interface FloorException {
  /** The element's own class selector: a rule is the exception when its LAST compound selector is exactly this (`.st-lockup-slot .ovl-lockup-label` is; `.ovl-lockup-label-x` is not). */
  readonly selector: string;
  /** The size it is held to, exactly: a rule is not "at least" it, it is it - so the exception cannot drift up (back toward the floor) or down (smaller still). */
  readonly px: number;
  /** Where the exemption comes from. */
  readonly ruling: string;
}

/** THE ALLOW-LIST. Owner ruling 2026-12-04 (explicit, one element, every sport and design): the "PRESENTED BY" label of the title-sponsor lockup is 20 px - the
 *  sponsor's name beside it (30 px; cricket 26.4 at its base) and the monogram letter (30 px) are NOT changed, and no other text is below 30. It is not an R62
 *  ruling category: there is no rule that says "labels may be small", there is this one named element. Adding a second entry is an owner decision, and
 *  `overlay-text-floor-exception.test.ts` fails until it is a deliberate change of that test too. */
export const FLOOR_EXCEPTIONS: readonly FloorException[] = [
  { selector: ".ovl-lockup-label", px: 20, ruling: "owner ruling 2026-12-04: the PRESENTED BY label is 20 px in every sport" },
];

/** The exception a rule's selector falls under, if any: the last compound of the (descendant) selector is exactly an allow-listed one. */
export function exceptionOf(selector: string): FloorException | undefined {
  const last = selector.trim().split(/\s+/).at(-1);
  return FLOOR_EXCEPTIONS.find((e) => e.selector === last);
}

/** What is wrong with `selector` drawing at `shownPx` (a Fit text passes its SHRUNK size), or `undefined` when nothing is: the exception is held to EXACTLY its size,
 *  everything else to at least the floor. */
export function floorViolation(selector: string, shownPx: number): string | undefined {
  const exception = exceptionOf(selector);
  if (exception !== undefined) {
    return shownPx === exception.px ? undefined : `${selector} ${shownPx}px (${exception.ruling}: exactly ${exception.px}px, not more and not less)`;
  }
  return shownPx < TEXT_FLOOR_PX ? `${selector} ${shownPx}px (below the ${TEXT_FLOOR_PX}px floor)` : undefined;
}
