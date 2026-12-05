// The 30 px floor has exactly ONE named exception (owner ruling 2026-12-04): the title lockup's PRESENTED BY label, exactly 20 px. This holds the allow-list itself:
// its size, its single entry, and the arithmetic every scan relies on (a 21 and a 19 are both refused for the label; a 29 is still refused for everything else).
import { describe, expect, it } from "vitest";
import { FLOOR_EXCEPTIONS, TEXT_FLOOR_PX, exceptionOf, floorViolation } from "./_text-floor";

describe("the text floor's one exception", () => {
  it("the allow-list has exactly ONE entry: the lockup's label, 20 px (the owner's number, typed here and nowhere derived from the code)", () => {
    expect(FLOOR_EXCEPTIONS.length, "anti-vacuity and the owner's 'one element': not zero, not two").toBe(1);
    expect(FLOOR_EXCEPTIONS[0]!.selector).toBe(".ovl-lockup-label");
    expect(FLOOR_EXCEPTIONS[0]!.px).toBe(20);
    expect(FLOOR_EXCEPTIONS[0]!.ruling).toMatch(/2026-12-04/);
    expect(TEXT_FLOOR_PX, "the floor itself is untouched").toBe(30);
  });

  it("the label is held to EXACTLY 20: 21 and 19 are both refused, 20 passes - in the core's rule and in every design's own (counted)", () => {
    let checked = 0;
    for (const selector of [".ovl-lockup-label", ".st-lockup-slot .ovl-lockup-label", ".cg-lockup-slot .ovl-lockup-label", ".cx-lockup .ovl-lockup-label"]) {
      expect(floorViolation(selector, 20), `${selector}: 20 is the ruling`).toBeUndefined();
      expect(floorViolation(selector, 21), `${selector}: 21 drifts up`).toBeDefined();
      expect(floorViolation(selector, 21.6), `${selector}: the old cricket 21.6`).toBeDefined();
      expect(floorViolation(selector, 19), `${selector}: 19 drifts down`).toBeDefined();
      expect(floorViolation(selector, 30), `${selector}: the old 30 is no longer the label's size`).toBeDefined();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(4);
  });

  it("every OTHER selector is still held to 30: 29.9 is refused, 30 and 31 pass, and 20 is not a size anything else may take", () => {
    let checked = 0;
    for (const selector of [".ovl-lockup-name", ".ovl-lockup-mono", ".st-lockup-slot .ovl-lockup-name", ".cg-code", ".cx-nm", ".ovl-lockup-label-extra", ".ovl-lockup-label .x", ".ovl-lockup"]) {
      expect(exceptionOf(selector), `${selector} is not the exception`).toBeUndefined();
      expect(floorViolation(selector, 30), `${selector}: 30`).toBeUndefined();
      expect(floorViolation(selector, 31), `${selector}: 31`).toBeUndefined();
      expect(floorViolation(selector, 29.9), `${selector}: 29.9`).toBeDefined();
      expect(floorViolation(selector, 20), `${selector}: 20 is the label's alone`).toBeDefined();
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(8);
  });
});
