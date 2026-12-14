// `Hint` (the pricing table's dotted-underline label with its explanation bubble): the two pure decisions behind it, so a node-only vitest
// can drive every branch. What a press does (open, or close what is showing) and where the bubble goes (below or above the label, kept
// inside the viewport, with its caret on the label).
//
// The oracles are the owner's rules, not the code: "opens on hover and on keyboard focus; on a phone a tap opens it and a second tap
// closes it; Escape closes it", and "the bubble never clips off-screen at 320: it flips or clamps".
import { describe, expect, it } from "vitest";
import { TIP_CLOSED, tipShown, type TipState } from "@/components/v2/desk/reason-tip-state";
import { CARET_INSET, hintPress, placeHint, type Box } from "../hint-state";

describe("hintPress: a press on the label", () => {
  it("opens the bubble when nothing is showing, and closes it again on the second press (a phone: no hover, no focus ring)", () => {
    const first = hintPress(TIP_CLOSED, false);
    expect(tipShown(first, false), "the first tap shows it").toBe(true);
    const second = hintPress(first, false);
    expect(tipShown(second, false), "the second tap closes it").toBe(false);
    // And a third opens it once more: a toggle, not a one-way door.
    expect(tipShown(hintPress(second, false), false)).toBe(true);
  });

  it("pins a bubble that hover or keyboard focus is holding up: it stays when the pointer leaves, and the next press closes it", () => {
    // The pointer is over the label (engaged) and nothing was tapped: the bubble is up already.
    expect(tipShown(TIP_CLOSED, true)).toBe(true);
    const pinned = hintPress(TIP_CLOSED, true);
    expect(tipShown(pinned, false), "a press while hovering keeps it open after the pointer has gone").toBe(true);
    const closed = hintPress(pinned, true);
    expect(tipShown(closed, true), "the next press closes it even with the pointer still on the label").toBe(false);
    // ...and it comes back when pressed once more.
    expect(tipShown(hintPress(closed, true), true)).toBe(true);
  });

  it("brings a bubble back that Escape put away: Escape dismissed it, a press asks for it again", () => {
    const dismissed: TipState = { open: false, dismissed: true };
    expect(tipShown(dismissed, true), "premise: Escape hid a bubble hover was holding up").toBe(false);
    expect(tipShown(hintPress(dismissed, true), true)).toBe(true);
  });
});

/** A label box of the given size at (left, top), in viewport coordinates. */
const box = (left: number, top: number, width = 120, height = 20): Box => ({ left, top, right: left + width, bottom: top + height });
const BUBBLE = { width: 288, height: 96 };

describe("placeHint: where the bubble goes", () => {
  it("hangs below the label, centred on it, when there is room (1280 x 800, a label in the middle)", () => {
    const anchor = box(500, 300);
    const p = placeHint({ anchor, bubble: BUBBLE, viewport: { width: 1280, height: 800 } });
    expect(p.side).toBe("below");
    expect(p.top, "below the label, with the gap").toBeGreaterThan(anchor.bottom);
    expect(p.left + BUBBLE.width / 2, "centred on the label").toBeCloseTo((anchor.left + anchor.right) / 2, 5);
    // The caret points at the label's centre.
    expect(p.left + p.caret).toBeCloseTo((anchor.left + anchor.right) / 2, 5);
  });

  it("flips ABOVE the label when it would run off the bottom, and only then", () => {
    const viewport = { width: 1280, height: 800 };
    const low = box(500, 760);
    const flipped = placeHint({ anchor: low, bubble: BUBBLE, viewport });
    expect(flipped.side).toBe("above");
    expect(flipped.top + BUBBLE.height, "the bubble ends above the label").toBeLessThan(low.top);
    expect(flipped.top, "and starts on screen").toBeGreaterThanOrEqual(0);
    // A label with room below stays below: the flip is not the default.
    expect(placeHint({ anchor: box(500, 100), bubble: BUBBLE, viewport }).side).toBe("below");
  });

  it("takes the side with more room when neither fits, never off the top of the screen first", () => {
    const viewport = { width: 1280, height: 120 };
    const nearTop = placeHint({ anchor: box(500, 10), bubble: BUBBLE, viewport });
    expect(nearTop.side, "more room below a label near the top").toBe("below");
    const nearBottom = placeHint({ anchor: box(500, 95), bubble: BUBBLE, viewport });
    expect(nearBottom.side, "more room above a label near the bottom").toBe("above");
  });

  it("clamps inside the viewport at 320: a label at the left edge, at the right edge, and a bubble as wide as the screen", () => {
    const viewport = { width: 320, height: 568 };
    let checked = 0;
    for (const anchor of [box(0, 200, 90), box(100, 200, 90), box(230, 200, 90), box(16, 200, 288)]) {
      const p = placeHint({ anchor, bubble: { width: 304, height: 110 }, viewport });
      expect(p.left, `left edge for a label at ${anchor.left}`).toBeGreaterThanOrEqual(0);
      expect(p.left + 304, `right edge for a label at ${anchor.left}`).toBeLessThanOrEqual(viewport.width);
      expect(p.caret, "the caret stays on the bubble").toBeGreaterThanOrEqual(CARET_INSET);
      expect(p.caret).toBeLessThanOrEqual(304 - CARET_INSET);
      checked++;
    }
    expect(checked, "anti-vacuity: four labels checked").toBe(4);
  });

  it("keeps the caret on the label when the bubble is pushed sideways by the edge", () => {
    const viewport = { width: 320, height: 568 };
    const anchor = box(230, 200, 60); // centre 260: a centred 288-wide bubble would run off the right
    const p = placeHint({ anchor, bubble: { width: 288, height: 90 }, viewport });
    expect(p.left + 288).toBeLessThanOrEqual(320);
    expect(p.left + p.caret, "the caret is still under the label").toBeCloseTo(260, 5);
  });

  it("answers with the margin when the bubble is wider than the screen allows", () => {
    const p = placeHint({ anchor: box(100, 100), bubble: { width: 400, height: 60 }, viewport: { width: 320, height: 568 } });
    expect(p.left, "pinned to the margin, not pushed to a negative").toBeGreaterThanOrEqual(0);
  });
});
