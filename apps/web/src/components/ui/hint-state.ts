// `Hint` (components/ui/hint.tsx): what a press does, and where the bubble goes. Pure, so a node-only vitest can drive every branch.
//
// The show/dismiss states are the desk's reason bubble's, reused rather than written twice (`components/v2/desk/reason-tip-state.ts`):
// `open` is a tap (or an Enter/Space press), `dismissed` is Escape putting away a bubble that hover or keyboard focus is holding up
// (WCAG 1.4.13), and "engaged" is hover or keyboard focus, which the component reads from its own events.
import { tipEscape, tipToggle, type TipState } from "@/components/v2/desk/reason-tip-state";

/** A press on the label. A bubble that is tapped open closes; anything else opens it, so the second tap closes what the first opened
 *  (a phone: no hover, no focus ring), and a press on a bubble that hover or keyboard focus is holding up PINS it, so it stays when
 *  the pointer goes. The close is the Escape's own transition: when hover or focus is still on the label the bubble stays away until
 *  both have left (`tipLeft`), and a press after Escape asks for it again. */
export function hintPress(s: TipState, engaged: boolean): TipState {
  return s.open ? tipEscape(s, engaged).state : tipToggle(s);
}

/** A rectangle in viewport coordinates (what `getBoundingClientRect` answers). */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The space left between the bubble and the label, and between the bubble and the viewport's edge. */
export const HINT_GAP = 10;
export const HINT_MARGIN = 8;
/** The caret never sits closer than this to a bubble's corner (the bubble's own radius is 12px). */
export const CARET_INSET = 16;

export interface HintPlacement {
  /** The bubble's top-left corner, in viewport coordinates (it is `position: fixed`). */
  left: number;
  top: number;
  /** Which side of the label it hangs from. */
  side: "below" | "above";
  /** The caret's centre, from the bubble's left edge: under (or over) the label's centre, kept on the bubble. */
  caret: number;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(Math.max(n, lo), Math.max(lo, hi));

/**
 * Where a bubble of `bubble`'s size goes for a label at `anchor`, inside `viewport`.
 *
 * Horizontally it is centred on the label and clamped to the viewport's margin (a label at the edge pushes the bubble inward, and the
 * caret keeps pointing at the label). Vertically it hangs below the label, and flips above only when it would run off the bottom and
 * fits above; when it fits on neither side it takes the side with more room, so it is cut off as little as possible rather than
 * jumping to the top of the page.
 */
export function placeHint({
  anchor,
  bubble,
  viewport,
  gap = HINT_GAP,
  margin = HINT_MARGIN,
}: {
  anchor: Box;
  bubble: { width: number; height: number };
  viewport: { width: number; height: number };
  gap?: number;
  margin?: number;
}): HintPlacement {
  const centre = (anchor.left + anchor.right) / 2;
  const left = clamp(centre - bubble.width / 2, margin, viewport.width - margin - bubble.width);
  const belowTop = anchor.bottom + gap;
  const aboveTop = anchor.top - gap - bubble.height;
  const fitsBelow = belowTop + bubble.height <= viewport.height - margin;
  const fitsAbove = aboveTop >= margin;
  const side: HintPlacement["side"] = fitsBelow
    ? "below"
    : fitsAbove
      ? "above"
      : viewport.height - anchor.bottom >= anchor.top
        ? "below"
        : "above";
  return {
    left,
    top: side === "below" ? belowTop : aboveTop,
    side,
    caret: clamp(centre - left, CARET_INSET, bubble.width - CARET_INSET),
  };
}
