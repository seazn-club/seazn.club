// Pure: how a box whose content overflows (scrollWidth > clientWidth) is read by the mobile specs' "nothing from the text up to the page is clipped" scan.
// No Playwright import, so a vitest file can drive it (src/__tests__/overflow-kinds.test.ts) and the scan's own verdicts get a mutation check.

/** The page's gutter: the most a house edge-bleed band (`-mx-4 px-4`, the public site's sticky tab band and every `max-md:-mx-4 max-md:px-4` rail) spills. */
export const EDGE_BLEED_MAX = 16;

export interface OverflowBox {
  /** For a failure message. */
  desc: string;
  /** Computed overflow-x. */
  ox: string;
  tabIndex: number;
  role: string;
  name: string;
  /** scrollWidth - clientWidth. */
  spill: number;
  /** Where the spilled content ends: the box's left edge + its scrollWidth. */
  reach: number;
}

export interface OverflowKinds {
  /** overflow-x auto / scroll: the content is reachable by scrolling (excused, but it must be focusable, with a role and a name). */
  reachable: OverflowBox[];
  /** overflow-x visible, ending inside the viewport, spilling no more than the page gutter: nothing is hidden by it. */
  bleeds: OverflowBox[];
  /** Everything else - hidden / clip, or a visible spill that leaves the screen or exceeds the gutter: content cut off or off-screen. */
  clipped: OverflowBox[];
}

/** Every box lands in exactly one kind. */
export function classifyOverflow(boxes: readonly OverflowBox[], viewportWidth: number): OverflowKinds {
  const reachable = boxes.filter((b) => b.ox === "auto" || b.ox === "scroll");
  const bleeds = boxes.filter((b) => b.ox === "visible" && b.reach <= viewportWidth + 1 && b.spill <= EDGE_BLEED_MAX);
  const clipped = boxes.filter((b) => !reachable.includes(b) && !bleeds.includes(b));
  return { reachable, bleeds, clipped };
}
