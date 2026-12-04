// Groups 1-2 G4a (review I4, m9): the clock-and-goal stylesheet's own floor and the declarations its geometry leans on.
//
// `overlay-readability-css.test.ts` reads only `.ovl-` selectors of `globals.css`, and the design's `.cg-` sheet is a separate file
// (`core/design-sheets.ts`), so before this the D9 30 px text floor (`overlay-gallery.spec.ts` TEXT_FLOOR_PX, check 2) had no teeth
// here. Every declaration is READ from the sheet; every box it must agree with is the design's own export.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { declaredValue } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { BUG_BODY_H, BUG_RULE_H, BUG_TOP, LOCKUP_BOX, LOCKUP_H, clockGoalDesign } from "../clock-goal-design";
import { BREAK_CARD_BOX, SLOT_LEFT, SLOT_TOP, SPONSOR_SLOTS, TITLE_BANNER_MAX_W } from "../sponsor-slots";
import { CARD_CLEARANCE_PX } from "../../../canvas-geometry";
import { designSheetPaths } from "../../__tests__/_design-sheets";
import { FIT_FLOOR } from "../../cricket/fit";
import { lineHeightPx } from "../../shared/__tests__/_digit-ink";
import { CLOCK_GOAL_RULES, pxOf, valueOf } from "./_clock-goal-css";
import { TEXT_FLOOR_PX, exceptionOf, floorViolation } from "../../../__tests__/_text-floor"; // spec 2026-10-15 §4.5 (D9): no overlay text below 30 px at 1920x1080 - bar ONE named exception (owner ruling 2026-12-04: the lockup's PRESENTED BY label, exactly 20)


/** [the selector whose size is the FIT form, the selector that declares the one-line ellipsis box]. */
const FITTED: readonly (readonly [string, string])[] = [
  [".cg-bc-name", ".cg-bc-name"],
  [".cg-bc-teams--two .cg-bc-name", ".cg-bc-name"],
  [".cg-tb-name", ".cg-tb-name"],
  [".cg-fo-text", ".cg-fo-text"],
];

describe("the 30 px text floor (D9) over the design's own sheet", () => {
  it("every font-size the sheet declares is px >= the floor, in a form the scan can read (count reported)", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    let fitChecked = 0;
    let excepted = 0;
    for (const rule of CLOCK_GOAL_RULES) {
      const shorthand = declaredValue(rule, "font");
      if (shorthand !== undefined) unparsed.push(`${rule.selector} { font: ${shorthand} } - unparsed font-size form`);
      const size = declaredValue(rule, "font-size");
      if (size === undefined) continue;
      checked++;
      // A FIT text (R23): `calc(Npx * var(--cx-fit, 1))` shrinks to FIT_FLOOR of N (then the ellipsis cuts), so the SHRUNK size - N x FIT_FLOOR - is
      // the one held to the floor (the whole-branch review's I-1: 33 px and 39 px bases drew 24.75 px and 29.25 px at the floor).
      const plain = /^(\d+(?:\.\d+)?)px$/.exec(size);
      const fit = /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(size);
      if (!plain && !fit) {
        unparsed.push(`${rule.selector} { font-size: ${size} } - unparsed font-size form`);
        continue;
      }
      if (fit) fitChecked++;
      const shown = plain ? Number(plain[1]) : Number(fit![1]) * FIT_FLOOR;
      const wrong = floorViolation(rule.selector, shown);
      if (wrong !== undefined) below.push(`${wrong} <- ${size}`);
      if (exceptionOf(rule.selector) !== undefined) excepted++;
    }
    console.log(`clock-goal.css font-size declarations checked: ${checked}, of them FIT (held at base x ${FIT_FLOOR}): ${fitChecked}, held to the one exception instead of the floor: ${excepted}`);
    expect(excepted, "anti-vacuity: the sheet declares the exception's rule once, so the exception is exercised").toBe(1);
    expect(fitChecked, "anti-vacuity: every fitted selector's declaration was read at its floor").toBeGreaterThanOrEqual(FITTED.length);
    // G4b added the break card, tracker, timers, match tag and title banner: 12 sizes grew to 31 (measured). A floor, so a later trim of
    // an unused rule does not red this; a sheet that lost its new sections (the scan reading a stale file) does.
    expect(checked, "anti-vacuity: the sheet declares its sizes (31 since G4b)").toBeGreaterThanOrEqual(30);
    expect(unparsed, "font-size forms the scan cannot read").toEqual([]);
    expect(below, `rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });

  it("every selector the lockup and clock cell restyle is read (the floor reaches the borrowed .ovl- words too)", () => {
    for (const selector of [".cg-lockup-slot .ovl-lockup-mono", ".cg-lockup-slot .ovl-lockup-name", ".cg-clock small"]) {
      expect(pxOf(selector, "font-size"), selector).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
    }
    // ...and the lockup's label is the ONE exception: exactly 20 (owner ruling 2026-12-04), neither the floor nor anything near it.
    expect(floorViolation(".cg-lockup-slot .ovl-lockup-label", pxOf(".cg-lockup-slot .ovl-lockup-label", "font-size"))).toBeUndefined();
  });

  // G4b: the floor reaches every NEW text selector by name — no exemptions (D9). The smallest text each new item draws.
  it("every text selector G4b added is read, and none is exempt", () => {
    const selectors = [
      ".cg-mt",
      ".cg-fo-text",
      ".cg-slab-detail",
      ".cg-bc-caption",
      ".cg-bc-teams",
      ".cg-bc-teams--two",
      ".cg-bc-cell-label",
      ".cg-bc-cell-value",
      ".cg-tm-side",
      ".cg-tm-label",
      ".cg-tm-strength",
      ".cg-tk-title",
      ".cg-tk-label",
      ".cg-tk-tally",
      ".cg-tk-kick",
      ".cg-tk-foot",
      ".cg-tb-mono",
      ".cg-tb-caption",
      ".cg-tb-name",
      ".cg-tb-link",
    ];
    let checked = 0;
    for (const selector of selectors) {
      expect(pxOf(selector, "font-size"), selector).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
      checked++;
    }
    expect(checked).toBe(selectors.length);
  });
});

describe("the sheet agrees with the design's own boxes (m9)", () => {
  const design = clockGoalDesign("football");

  it("the bug is placed and sized by the exports the safe area and the lockup are derived from", () => {
    // The bug sits in the top row (`.cg-top`, G4b) which owns the offset; the bug itself is in flow.
    expect(pxOf(".cg-top", "top")).toBe(BUG_TOP);
    const rule = /^(\d+)px solid /.exec(valueOf(".cg-bug", "border-top") ?? "");
    expect(rule, "premise: the lime rule is `<n>px solid <colour>`").not.toBeNull();
    expect(Number(rule![1])).toBe(BUG_RULE_H);
    expect(pxOf(".cg-bug", "height"), "the rule plus the body").toBe(BUG_RULE_H + BUG_BODY_H);
    expect(LOCKUP_BOX.y, "the lockup hangs directly under the bug").toBe(BUG_TOP + BUG_RULE_H + BUG_BODY_H);
    expect(pxOf(".cg-lockup-slot .ovl-lockup", "height")).toBe(LOCKUP_H);
    expect(LOCKUP_BOX.height).toBe(LOCKUP_H);
  });

  it("the slab slot sits six below the safe area (the bug and its lockup) and clips, so a slab slides out from under the bug", () => {
    // EXACTLY six below, never just "at or below": a slot left where the bigger bug put it still clears a smaller one and says nothing.
    expect(pxOf(".cg-moment-slot", "top"), "six below the lockup").toBe(design.sceneCardSafeArea.y + design.sceneCardSafeArea.height + 6);
    expect(valueOf(".cg-moment-slot", "overflow")).toBe("hidden");
    expect(valueOf(".cg-moment-slot", "position")).toBe("absolute");
  });

  // G4b: every break item shares ONE corner and the sheet agrees with the declared slot boxes it is drawn in.
  it("the break card, the title banner and the slot boxes share one corner, read off the sheet", () => {
    for (const selector of [".cg-bc", ".cg-tb"]) {
      expect(pxOf(selector, "left"), `${selector} left`).toBe(SLOT_LEFT);
      expect(pxOf(selector, "top"), `${selector} top`).toBe(SLOT_TOP);
    }
    expect(pxOf(".cg-bc", "width")).toBe(BREAK_CARD_BOX.width);
    expect(pxOf(".cg-bc", "width"), "the card is the banner slot's width").toBe(SPONSOR_SLOTS.banner.width);
    expect(pxOf(".cg-tb", "max-width")).toBe(TITLE_BANNER_MAX_W);
    for (const [style, box] of Object.entries(SPONSOR_SLOTS)) {
      expect(box.x, `${style} slot left`).toBe(SLOT_LEFT);
      expect(box.y, `${style} slot top`).toBe(SLOT_TOP);
    }
    expect(SLOT_TOP, "one house card clearance below the lockup").toBe(LOCKUP_BOX.y + LOCKUP_BOX.height + CARD_CLEARANCE_PX);
  });

  it("the timers and tracker stack starts below the slab slot, which ends the item's own band", () => {
    const slabBottom = pxOf(".cg-moment-slot", "top") + pxOf(".cg-moment-slot", "height");
    expect(pxOf(".cg-under", "top"), "twelve under the slab slot").toBe(slabBottom + 12);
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
    expect(valueOf(".cg-clock", "flex-direction"), "the reading and the period stand on ONE line (a stacked 48 + 30 is 81 px, taller than a side row)").toBe("row");
    const height = pxOf(".cg-clock", "height");
    expect(height, "inside the bug's body").toBeLessThanOrEqual(BUG_BODY_H);
    expect(height, "the cell is a side row, no taller").toBeLessThanOrEqual(pxOf(".cg-side", "height"));
    // Each line is trimmed (`calc(<row> - 0.1em)`), so it is read as the sheet's own formula at the cell's own 30 px.
    for (const [what, selector] of [["the reading's line", ".cg-clock b"], ["the period's line", ".cg-clock small"], ["the interval word", ".cg-clock--word b"], ["the status word", ".cg-clock--status b"]] as const) {
      expect(lineHeightPx(valueOf(selector, "line-height"), pxOf(selector, "font-size")), what).toBeLessThanOrEqual(height);
    }
  });

  it("the match tag is ONE 30 px line in a box one row high, level with the bug under its rule - never shrunk by a Fit, never taller than the bug (so it cannot reach the lockup)", () => {
    expect(pxOf(".cg-mt", "font-size"), "the owner's 30").toBe(TEXT_FLOOR_PX);
    expect(pxOf(".cg-mt", "height"), "a row high").toBe(BUG_BODY_H);
    expect(pxOf(".cg-mt", "margin-top"), "level with the row, under the bug's rule").toBe(BUG_RULE_H);
    expect(pxOf(".cg-mt", "margin-top") + pxOf(".cg-mt", "height"), "ends where the bug ends").toBe(BUG_RULE_H + BUG_BODY_H);
    expect(valueOf(".cg-mt-text", "font-size"), "inherits the 30; no Fit size of its own").toBeUndefined();
    expect(valueOf(".cg-mt-text", "white-space"), "one line").toBe("nowrap");
    expect(lineHeightPx(valueOf(".cg-mt", "line-height"), TEXT_FLOOR_PX), "its line fits the box").toBeLessThanOrEqual(pxOf(".cg-mt", "height"));
  });
});

// G4b review I-G (R23): the three texts that FIT (grow, then 75 %, then ellipsis) scale through cricket's one mechanism.
describe("the FIT texts (R23): cricket's own mechanism, scaled through --cx-fit", () => {
  it("each fitted selector declares its size as calc(N px * var(--cx-fit, 1)), N x FIT_FLOOR at or above the 30 px floor; the box is one line with an ellipsis", () => {
    let checked = 0;
    for (const [selector, box] of FITTED) {
      const size = valueOf(selector, "font-size");
      const m = size === undefined ? null : /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(size);
      expect(m, `${selector}: font-size is the FIT form (got ${String(size)})`).not.toBeNull();
      expect(Number(m![1]) * FIT_FLOOR, `${selector}: the shrunk size (base x FIT_FLOOR)`).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
      expect(valueOf(box, "white-space"), `${selector}: one line`).toBe("nowrap");
      expect(valueOf(box, "text-overflow"), `${selector}: the ellipsis past 75 %`).toBe("ellipsis");
      expect(valueOf(box, "overflow"), `${selector}: clips its own box`).toBe("hidden");
      checked++;
    }
    expect(checked).toBe(FITTED.length);
  });

  it("the page loads the sheet that defines the fit box and variable (`.cx-fit`, cricket.css) with this one", () => {
    const sheets = designSheetPaths().map((p) => p.replace(/^.*\/designs\//, ""));
    expect(sheets).toEqual(expect.arrayContaining(["cricket/cricket.css", "clock-goal/clock-goal.css"]));
    expect(readFileSync(designSheetPaths().find((p) => p.endsWith("cricket.css"))!, "utf8")).toMatch(/\.cx-fit \{[^}]*text-overflow: ellipsis/);
  });
});

// G4b review (owner call 4): the credited result's line is the timers' own pill - same height, and inside the width the break card
// holds (1200) - so the stack reads as one family and a long sentence cannot run into the bug's column on the right.
describe("the credited result's line (`.cg-fo`)", () => {
  it("is as tall as a timer pill, no wider than the break card, and its sentence is a one-line FIT text", () => {
    expect(pxOf(".cg-fo", "height")).toBe(pxOf(".cg-tm-pill", "height"));
    expect(pxOf(".cg-fo", "max-width")).toBe(pxOf(".cg-bc", "width"));
    expect(valueOf(".cg-fo", "min-width"), "a flex child may shrink below its text").toBe("0");
    expect(valueOf(".cg-fo-text", "min-width")).toBe("0");
  });
});
