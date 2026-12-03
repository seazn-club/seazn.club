// Groups 1-2 G4a (review I4, m9): the clock-and-goal stylesheet's own floor and the declarations its geometry leans on.
//
// `overlay-readability-css.test.ts` reads only `.ovl-` selectors of `globals.css`, and the design's `.cg-` sheet is a separate file
// (`core/design-sheets.ts`), so before this the D9 30 px text floor (`overlay-gallery.spec.ts` TEXT_FLOOR_PX, check 2) had no teeth
// here. Every declaration is READ from the sheet; every box it must agree with is the design's own export.
import { describe, expect, it } from "vitest";
import { declaredValue } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { BUG_BODY_H, BUG_RULE_H, BUG_TOP, LOCKUP_BOX, LOCKUP_H, clockGoalDesign } from "../clock-goal-design";
import { CLOCK_GOAL_RULES, pxOf, valueOf } from "./_clock-goal-css";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 §4.5 (D9): no overlay text below 30 px at 1920x1080 (overlay-gallery.spec.ts:69)

describe("the 30 px text floor (D9) over the design's own sheet", () => {
  it("every font-size the sheet declares is px >= the floor, in a form the scan can read (count reported)", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    for (const rule of CLOCK_GOAL_RULES) {
      const shorthand = declaredValue(rule, "font");
      if (shorthand !== undefined) unparsed.push(`${rule.selector} { font: ${shorthand} } - unparsed font-size form`);
      const size = declaredValue(rule, "font-size");
      if (size === undefined) continue;
      checked++;
      const px = /^(\d+(?:\.\d+)?)px$/.exec(size);
      if (!px) {
        unparsed.push(`${rule.selector} { font-size: ${size} } - unparsed font-size form`);
        continue;
      }
      if (Number(px[1]) < TEXT_FLOOR_PX) below.push(`${rule.selector} ${size}`);
    }
    console.log(`clock-goal.css font-size declarations checked: ${checked}`);
    expect(checked, "anti-vacuity: the sheet declares its sizes (12 today)").toBeGreaterThanOrEqual(12);
    expect(unparsed, "font-size forms the scan cannot read").toEqual([]);
    expect(below, `rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });

  it("every selector the lockup and clock cell restyle is read (the floor reaches the borrowed .ovl- words too)", () => {
    for (const selector of [".cg-lockup-slot .ovl-lockup-label", ".cg-lockup-slot .ovl-lockup-mono", ".cg-lockup-slot .ovl-lockup-name", ".cg-clock small"]) {
      expect(pxOf(selector, "font-size"), selector).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    }
  });
});

describe("the sheet agrees with the design's own boxes (m9)", () => {
  const design = clockGoalDesign("football");

  it("the bug is placed and sized by the exports the safe area and the lockup are derived from", () => {
    expect(pxOf(".cg-bug", "top")).toBe(BUG_TOP);
    const rule = /^(\d+)px solid /.exec(valueOf(".cg-bug", "border-top") ?? "");
    expect(rule, "premise: the lime rule is `<n>px solid <colour>`").not.toBeNull();
    expect(Number(rule![1])).toBe(BUG_RULE_H);
    expect(pxOf(".cg-bug", "height"), "the rule plus the body").toBe(BUG_RULE_H + BUG_BODY_H);
    expect(LOCKUP_BOX.y, "the lockup hangs directly under the bug").toBe(BUG_TOP + BUG_RULE_H + BUG_BODY_H);
    expect(pxOf(".cg-lockup-slot .ovl-lockup", "height")).toBe(LOCKUP_H);
    expect(LOCKUP_BOX.height).toBe(LOCKUP_H);
  });

  it("the slab slot clears the safe area (it starts at or below its bottom) and clips, so a slab slides out from under the bug", () => {
    expect(pxOf(".cg-moment-slot", "top"), "below the lockup").toBeGreaterThanOrEqual(design.sceneCardSafeArea.y + design.sceneCardSafeArea.height);
    expect(valueOf(".cg-moment-slot", "overflow")).toBe("hidden");
    expect(valueOf(".cg-moment-slot", "position")).toBe("absolute");
  });

  it("reduced motion is ONE class that stops every animation and transition on the design's whole tree", () => {
    const frozen = CLOCK_GOAL_RULES.filter((r) => /^\.cg-frozen\b/.test(r.selector));
    expect(frozen.length, "the rule exists for the element and both pseudo-elements").toBeGreaterThanOrEqual(3);
    for (const rule of frozen) {
      expect(declaredValue(rule, "animation"), rule.selector).toBe("none !important");
      expect(declaredValue(rule, "transition"), rule.selector).toBe("none !important");
    }
  });

  it("the clock cell never wraps and its contents fit it (I1): width follows the text, one line each, inside the bug's body", () => {
    expect(valueOf(".cg-clock", "width")).toBe("max-content");
    expect(valueOf(".cg-clock", "white-space")).toBe("nowrap");
    expect(pxOf(".cg-clock", "min-width")).toBeGreaterThan(0);
    const height = pxOf(".cg-clock", "height");
    expect(height, "inside the bug's body").toBeLessThanOrEqual(BUG_BODY_H);
    expect(pxOf(".cg-clock b", "line-height") + pxOf(".cg-clock", "gap") + pxOf(".cg-clock small", "line-height"), "the reading over the period").toBeLessThanOrEqual(height);
    expect(pxOf(".cg-clock--word b", "line-height"), "the interval word").toBeLessThanOrEqual(height);
  });
});
