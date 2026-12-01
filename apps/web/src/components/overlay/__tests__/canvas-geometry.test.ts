// The card-region solver (`canvas-geometry.ts`, step 9b): the largest inset strip beside a box, kept clear of it. It lived
// in `template-registry.test.ts` while the registry did; the registry's stored half went with the template choice (per-sport
// overlay T7) and the solver, which every design's `sceneCardSafeArea` feeds, stays — so its cases moved here, unchanged.
//
// Every expected value here is typed from the spec (§3's default rule, the step 9b card rule and its constants), never
// read back from a call.
import { describe, expect, it } from "vitest";
import { CARD_CLEARANCE_PX, CARD_INSET, CARD_MIN_H, CARD_MIN_W, cardRegionFor, type CanvasBox } from "../canvas-geometry";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../designs";

const CANVAS = { width: 1920, height: 1080 } as const;

describe("cardRegionFor — step 9b: the largest inset strip beside the box, kept clear of it", () => {
  it("a top-left box → the strip to its RIGHT", () => {
    const box: CanvasBox = { x: 60, y: 54, width: 480, height: 600 };
    const x = 60 + 480 + CARD_CLEARANCE_PX;
    expect(cardRegionFor(box)).toEqual({
      x,
      y: CARD_INSET.top,
      width: CANVAS.width - CARD_INSET.right - x,
      height: CANVAS.height - CARD_INSET.top - CARD_INSET.bottom,
    });
  });

  it("a bottom strip → the strip ABOVE it", () => {
    const box: CanvasBox = { x: 72, y: 741, width: 1776, height: 177 };
    expect(cardRegionFor(box)).toEqual({
      x: CARD_INSET.left,
      y: CARD_INSET.top,
      width: CANVAS.width - CARD_INSET.left - CARD_INSET.right,
      height: 741 - CARD_CLEARANCE_PX - CARD_INSET.top,
    });
  });

  it("a top-right box → the strip to its LEFT; a top strip → the strip BELOW", () => {
    const right: CanvasBox = { x: 1380, y: 54, width: 480, height: 600 };
    expect(cardRegionFor(right)).toEqual({
      x: CARD_INSET.left,
      y: CARD_INSET.top,
      width: 1380 - CARD_CLEARANCE_PX - CARD_INSET.left,
      height: CANVAS.height - CARD_INSET.top - CARD_INSET.bottom,
    });
    const top: CanvasBox = { x: 72, y: 40, width: 1776, height: 177 };
    const y = 40 + 177 + CARD_CLEARANCE_PX;
    expect(cardRegionFor(top)).toEqual({
      x: CARD_INSET.left,
      y,
      width: CANVAS.width - CARD_INSET.left - CARD_INSET.right,
      height: CANVAS.height - CARD_INSET.bottom - y,
    });
  });

  it("the full canvas → null: no strip is big enough, so no card renders", () => {
    expect(cardRegionFor({ x: 0, y: 0, width: 1920, height: 1080 })).toBeNull();
  });

  it("a strip just under the minimum is refused; one at the minimum is kept", () => {
    // A box that leaves exactly one strip, to its right, CARD_MIN_W wide (then one px less).
    const fullHeight = { y: 0, height: 1080 };
    const atMin = 1920 - CARD_INSET.right - CARD_MIN_W - CARD_CLEARANCE_PX;
    expect(cardRegionFor({ x: 0, width: atMin, ...fullHeight })?.width).toBe(CARD_MIN_W);
    expect(cardRegionFor({ x: 0, width: atMin + 1, ...fullHeight })).toBeNull();
    // And a strip above, CARD_MIN_H tall (then one px less).
    const fullWidth = { x: 0, width: 1920 };
    const yAtMin = CARD_INSET.top + CARD_MIN_H + CARD_CLEARANCE_PX;
    expect(cardRegionFor({ y: yAtMin, height: 1080 - yAtMin, ...fullWidth })?.height).toBe(CARD_MIN_H);
    expect(cardRegionFor({ y: yAtMin - 1, height: 1080 - yAtMin + 1, ...fullWidth })).toBeNull();
  });

  it("for every design the table hands out, the region exists and never intersects its box", () => {
    const designs = [...new Set([...Object.values(DESIGN_BY_SPORT), LEGACY_BUG_DESIGN])];
    let checked = 0;
    for (const def of designs) {
      const box = def.sceneCardSafeArea;
      const region = cardRegionFor(box);
      expect(region, `${def.id}: no card region`).not.toBeNull();
      const r = region!;
      const apart =
        r.x >= box.x + box.width || r.x + r.width <= box.x || r.y >= box.y + box.height || r.y + r.height <= box.y;
      expect(apart, `${def.id}: region ${JSON.stringify(r)} intersects box ${JSON.stringify(box)}`).toBe(true);
      expect(r.width, def.id).toBeGreaterThanOrEqual(CARD_MIN_W);
      expect(r.height, def.id).toBeGreaterThanOrEqual(CARD_MIN_H);
      checked++;
    }
    console.log(`designs checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(checked).toBe(designs.length);
  });
});
