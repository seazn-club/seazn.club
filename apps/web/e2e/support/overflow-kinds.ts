// Pure: how a box whose content overflows (scrollWidth > clientWidth) is read by the mobile specs' "nothing from the text up to the page is clipped" scan.
// No Playwright import, so a vitest file can drive it (src/__tests__/overflow-kinds.test.ts) and the scan's own verdicts get a mutation check.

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
  /** The one edge-bleed this box is allowed to show: the negative right margin, in px, of a STICKY band INSIDE the box (the public site's tab band,
   *  `sticky ... -mx-4 px-4`), measured from the page - never a typed number. null when the box contains no such band: then nothing excuses its spill. */
  bandBleed: number | null;
}

export interface OverflowKinds {
  /** overflow-x auto / scroll: the content is reachable by scrolling (excused, but it must be focusable, with a role and a name). */
  reachable: OverflowBox[];
  /** overflow-x visible, ending inside the viewport, and spilling no more than the sticky band it contains bleeds: nothing is hidden by it. */
  bleeds: OverflowBox[];
  /** Everything else - hidden / clip, a spill from a box that holds no such band (a card-internal 12px spill), a spill past the band's own bleed, or
   *  one that leaves the screen: content cut off, or off-screen. */
  clipped: OverflowBox[];
}

/** Every box lands in exactly one kind. */
export function classifyOverflow(boxes: readonly OverflowBox[], viewportWidth: number): OverflowKinds {
  const reachable = boxes.filter((b) => b.ox === "auto" || b.ox === "scroll");
  const bleeds = boxes.filter((b) => b.ox === "visible" && b.bandBleed !== null && b.spill <= b.bandBleed && b.reach <= viewportWidth + 1);
  const clipped = boxes.filter((b) => !reachable.includes(b) && !bleeds.includes(b));
  return { reachable, bleeds, clipped };
}
