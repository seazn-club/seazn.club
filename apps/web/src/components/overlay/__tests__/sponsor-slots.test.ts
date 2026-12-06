// R4 sponsors on stream, S7 — the sponsor slots every scorebug template declares (spec 2026-10-27 §3.5:
// "`OverlayTemplateDef.sponsorSlots: { lower_third; banner }`, both clear of the scorebug; `bar` and `bug` declare both
// ... A test asserts every slot box is disjoint from its template's scorebug box, for every registry entry").
//
// Where the expected values come from — never from the slot numbers under test:
//   - the canvas: 1920 × 1080 (overlay templates spec 2026-10-15 §4.1, "authored at a fixed 1920×1080 canvas");
//   - the floor lift: 150 px (spec 2026-10-15 §4.5, D9 "bar bottom ≥ 150 px"; spec 2026-10-27 §3.5 extends it to
//     sponsor cards);
//   - the clearance and the card minimum: `CARD_CLEARANCE_PX`, `CARD_MIN_W`, `CARD_MIN_H` (the registry's declared
//     card rules, which every card on the canvas already keeps);
//   - the slot names: the looks the planner's tier table hands out (per-sport overlay T4, spec 2026-11-29 R10 / §6.5:
//     title and gold → banner, silver → lower third, partner → chip), and the title lockup's box (`lockupBox`).
import { describe, expect, it } from "vitest";
import { SPONSOR_STYLE_BY_TIER, type SponsorStyle } from "@/lib/sponsor-plan";
import { WATERMARK_BOX } from "../core/watermark";
import { CARD_CLEARANCE_PX, CARD_MIN_H, CARD_MIN_W, cardRegionBeside, cardRegionFor, type CanvasBox } from "../canvas-geometry";
import type { SportDesign } from "../designs/types";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../designs";
import { clockGoalDesign } from "../designs/clock-goal/clock-goal-design";
import { setDesign } from "../designs/set/set-design";
import { otherDesign } from "../designs/other/other-design";

/** Groups 1-2 G4a: the clock-and-goal designs, which G4b switches the table to. They are swept from their own factory until then
 *  (and after: the factory memoises, so the table holds the SAME objects and the set below dedupes them). */
const CLOCK_GOAL_DESIGNS = (["football", "hockey", "icehockey"] as const).map(clockGoalDesign);

/** Groups 1-2 G5a: the set designs (tennis, badminton, table tennis, volleyball), swept from their own factory until G5b switches the table. */
/** Every design the table can hand out — its rows plus the fallback (per-sport overlay T1: the sponsor slots moved off
 *  the template registry onto the designs) — and the clock-and-goal and set designs. */
const SET_DESIGNS = (["tennis", "badminton", "tabletennis", "volleyball"] as const).map(setDesign);
/** Group 3 H6-H8: the "other" designs (carrom, generic, chess), swept from their own factory (the factory memoises, so the table holds the SAME objects). */
const OTHER_DESIGNS = (["carrom", "generic", "boardgame"] as const).map(otherDesign);
/** The designs whose lockup hangs under their own bug or box, inside the band the design reserves: the only ones that opt into the inside rule. */
const UNDER_BAND_DESIGNS = [...CLOCK_GOAL_DESIGNS, ...SET_DESIGNS, ...OTHER_DESIGNS];
const DESIGNS = [...new Set([...Object.values(DESIGN_BY_SPORT), LEGACY_BUG_DESIGN, ...CLOCK_GOAL_DESIGNS, ...SET_DESIGNS, ...OTHER_DESIGNS])];

const CANVAS_W = 1920;
const CANVAS_H = 1080;
const FLOOR_LIFT_PX = 150;
/** The looks a break card can air in, read off the planner's own tier table (every tier names one). */
const STYLES: readonly SponsorStyle[] = [...new Set(Object.values(SPONSOR_STYLE_BY_TIER))];

const ENTRIES: readonly SportDesign[] = DESIGNS;

/** True when the two boxes are at least `gap` apart on some axis (touching counts as apart at gap 0). */
const apart = (a: CanvasBox, b: CanvasBox, gap = 0): boolean =>
  a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;
const inside = (b: CanvasBox, area: CanvasBox): boolean =>
  b.x >= area.x && b.y >= area.y && b.x + b.width <= area.x + area.width && b.y + b.height <= area.y + area.height;
const fmt = (b: CanvasBox | null) => (b === null ? "none" : `{${b.x},${b.y},${b.width}×${b.height}}`);

describe("sponsorSlots — every design (per-sport overlay T1: was every registry entry)", () => {
  it("premise: the spec's three looks (R10: banner, lower third, chip)", () => {
    expect([...STYLES].sort()).toEqual(["banner", "chip", "lower_third"]);
    expect(ENTRIES.length, "anti-vacuity: the design table hands out designs").toBeGreaterThan(0);
    for (const d of CLOCK_GOAL_DESIGNS) expect(ENTRIES, `the sweep holds the clock-and-goal design for ${d.sports.join(",")}`).toContain(d);
    expect(CLOCK_GOAL_DESIGNS.length, "football, hockey, ice hockey").toBe(3);
  });

  it("every registry entry declares both slots, each disjoint from its sceneCardSafeArea (count reported, 0 ⇒ fail)", () => {
    let checked = 0;
    const meeting: string[] = [];
    for (const def of ENTRIES) {
      expect(Object.keys(def.sponsorSlots).sort(), `${def.id}: exactly the spec's slots`).toEqual([...STYLES].sort());
      for (const style of STYLES) {
        const slot = def.sponsorSlots[style];
        checked++;
        // Clear by the gap every card keeps from the template's box, not merely not overlapping it.
        if (!apart(slot, def.sceneCardSafeArea, CARD_CLEARANCE_PX)) {
          meeting.push(`${def.id}.${style} ${fmt(slot)} within ${CARD_CLEARANCE_PX}px of ${fmt(def.sceneCardSafeArea)}`);
        }
      }
    }
    console.log(`slots checked against their scorebug box: ${checked}`);
    expect(checked, "anti-vacuity").toBe(ENTRIES.length * STYLES.length);
    expect(checked).toBeGreaterThan(0);
    expect(meeting).toEqual([]);
  });

  it("every slot box lies inside the 1920×1080 canvas, its bottom at least 150 px off the floor", () => {
    const canvas: CanvasBox = { x: 0, y: 0, width: CANVAS_W, height: CANVAS_H };
    let checked = 0;
    const off: string[] = [];
    for (const def of ENTRIES) {
      for (const style of STYLES) {
        const slot = def.sponsorSlots[style];
        checked++;
        if (!inside(slot, canvas)) off.push(`${def.id}.${style} ${fmt(slot)} leaves the canvas`);
        if (CANVAS_H - (slot.y + slot.height) < FLOOR_LIFT_PX) off.push(`${def.id}.${style} ${fmt(slot)} sits under the floor lift`);
        if (!(slot.width > 0 && slot.height > 0)) off.push(`${def.id}.${style} ${fmt(slot)} is empty`);
      }
    }
    console.log(`slots checked against the canvas and the floor lift: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(off).toEqual([]);
  });

  it("a banner is the bigger look: on every entry its slot covers more canvas than the lower third's (spec §3.2: major)", () => {
    let checked = 0;
    for (const def of ENTRIES) {
      const area = (b: CanvasBox) => b.width * b.height;
      expect(area(def.sponsorSlots.banner), def.id).toBeGreaterThan(area(def.sponsorSlots.lower_third));
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(ENTRIES.length);
  });

  it("a chip is the smallest look: on every entry its slot covers less canvas than the lower third's (R10: partner)", () => {
    let checked = 0;
    for (const def of ENTRIES) {
      const area = (b: CanvasBox) => b.width * b.height;
      expect(area(def.sponsorSlots.chip), def.id).toBeLessThan(area(def.sponsorSlots.lower_third));
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(ENTRIES.length);
  });

  it("the scene carousel's banner leaves the match card a region: clear of the slot, and at least CARD_MIN (count reported)", () => {
    let checked = 0;
    const bad: string[] = [];
    for (const def of ENTRIES) {
      const region = cardRegionFor(def.sceneCardSafeArea);
      expect(region, `${def.id}: premise, the template has a card region`).not.toBeNull();
      const beside = cardRegionBeside(region!, def.sponsorSlots.banner);
      checked++;
      if (beside === null) {
        bad.push(`${def.id}: no region beside the banner ${fmt(def.sponsorSlots.banner)}`);
        continue;
      }
      if (!apart(beside, def.sponsorSlots.banner, CARD_CLEARANCE_PX)) bad.push(`${def.id}: ${fmt(beside)} meets the banner`);
      if (!inside(beside, region!)) bad.push(`${def.id}: ${fmt(beside)} leaves its region ${fmt(region)}`);
      if (beside.width < CARD_MIN_W || beside.height < CARD_MIN_H) bad.push(`${def.id}: ${fmt(beside)} under CARD_MIN`);
    }
    console.log(`carousel regions checked: ${checked}`);
    expect(checked, "anti-vacuity").toBe(ENTRIES.length);
    expect(bad).toEqual([]);
  });
});

describe("cardRegionBeside — the card region, trimmed clear of a slot", () => {
  // Rule (its doc): the largest by area of the four strips of `region` beside `slot` (left, above, right, below — ties in
  // that order), each kept CARD_CLEARANCE_PX clear of it; a slot already clear of the region leaves it untouched; null
  // when no strip is at least CARD_MIN_W × CARD_MIN_H. The expected boxes below are worked by hand from that rule.
  const REGION: CanvasBox = { x: 100, y: 100, width: 1600, height: 800 };

  it("the empty case: a slot clear of the region (by the clearance) returns the region itself", () => {
    const clear: CanvasBox = { x: REGION.x + REGION.width + CARD_CLEARANCE_PX, y: 100, width: 50, height: 50 };
    expect(cardRegionBeside(REGION, clear)).toEqual(REGION);
    const below: CanvasBox = { x: 100, y: REGION.y + REGION.height + CARD_CLEARANCE_PX, width: 50, height: 50 };
    expect(cardRegionBeside(REGION, below)).toEqual(REGION);
  });

  it("a slot inside the clearance (but outside the region) still trims it", () => {
    const near: CanvasBox = { x: REGION.x + REGION.width + CARD_CLEARANCE_PX - 1, y: 100, width: 50, height: 800 };
    const got = cardRegionBeside(REGION, near);
    expect(got).toEqual({ x: 100, y: 100, width: near.x - CARD_CLEARANCE_PX - 100, height: 800 });
  });

  it("a slot at the right: the left strip, CARD_CLEARANCE_PX short of the slot", () => {
    const slot: CanvasBox = { x: 1300, y: 300, width: 300, height: 200 };
    // left: x 100..1276 (1176 × 800); above: y 100..276 (176 tall, under CARD_MIN_H); right: 1624..1700 (76 wide);
    // below: y 524..900 (1600 × 376 = 601 600 < 940 800). Left wins.
    expect(cardRegionBeside(REGION, slot)).toEqual({ x: 100, y: 100, width: 1300 - CARD_CLEARANCE_PX - 100, height: 800 });
  });

  it("a slot along the bottom: the strip above it", () => {
    const slot: CanvasBox = { x: 100, y: 700, width: 1600, height: 200 };
    expect(cardRegionBeside(REGION, slot)).toEqual({ x: 100, y: 100, width: 1600, height: 700 - CARD_CLEARANCE_PX - 100 });
  });

  it("a slot covering the region leaves no card region at all", () => {
    expect(cardRegionBeside(REGION, { x: 0, y: 0, width: 1920, height: 1080 })).toBeNull();
  });

  it("strips under CARD_MIN are not regions, however much is left", () => {
    // A slot in the middle that leaves four strips each narrower than CARD_MIN_W or shorter than CARD_MIN_H.
    const small: CanvasBox = { x: 0, y: 0, width: 1000, height: 600 };
    const slot: CanvasBox = { x: 300, y: 200, width: 400, height: 200 };
    expect(cardRegionBeside(small, slot)).toBeNull();
  });
});

// Per-sport overlay T4 (R10: the title sponsor's permanent "presented by" lockup). The lockup is drawn WHILE a break card
// airs, so beside the four slot rules it keeps clear of every sponsor slot and of the core's watermark.
describe("lockupBox — every design", () => {
  const canvas: CanvasBox = { x: 0, y: 0, width: CANVAS_W, height: CANVAS_H };
  // A lockup is FREE (the four slot rules, as the legacy bug's) or DOCKED on its design's scorebug box: its bottom edge ON
  // the box's top edge and its width inside the box's — the plan's pinned cricket placement (T6b Batch 3: "title lockup
  // right 48, bottom 144", mock v4 `.pres` sitting on the strip). A docked lockup touches its strip by design, so the
  // clearance and the floor lift (both rules for a box that floats) do not apply; anything in between is neither.
  // Groups 1-2 G4a: the clock-and-goal design's lockup hangs UNDER its bug and is part of the safe band the design reserves (the
  // band's bottom is the lockup's bottom, so a scene or break card keeps 24 px clear of the lockup, not just of the bug). It
  // lies INSIDE the safe area — the third arm: a box wholly inside the strip. The arm is an OPT-IN, per design
  // (`lockupInsideSafeArea`, default false; review m1): a design that does not declare it gets the two original rules only. It
  // must still be in the canvas and clear of every slot and the watermark (the two rules below), so "inside" is not a licence
  // to overlap anything else.
  const dockedOn = (box: CanvasBox, strip: CanvasBox, insideOptedIn: boolean): boolean =>
    (box.y + box.height === strip.y && box.x >= strip.x && box.x + box.width <= strip.x + strip.width) || (insideOptedIn && inside(box, strip));
  it("PREMISE: docked means the bottom edge exactly on the box, inside its width — or, for a design that opts in, wholly inside the box (the clock-and-goal bug's lockup)", () => {
    const strip: CanvasBox = { x: 0, y: 936, width: 1920, height: 144 };
    expect(dockedOn({ x: 1312, y: 895, width: 560, height: 41 }, strip, false)).toBe(true);
    expect(dockedOn({ x: 1312, y: 894, width: 560, height: 41 }, strip, false), "a pixel above floats").toBe(false);
    expect(dockedOn({ x: 1312, y: 896, width: 560, height: 41 }, strip, false), "a pixel into the strip overlaps").toBe(false);
    expect(dockedOn({ x: 1400, y: 895, width: 560, height: 41 }, strip, false), "past the strip's right edge").toBe(false);
    // The inside arm, both ways: wholly inside is docked for an opted-in design and NOT for one that did not opt in;
    // straddling any edge is not docked either way.
    expect(dockedOn({ x: 0, y: 1000, width: 560, height: 41 }, strip, true), "wholly inside the strip, opted in").toBe(true);
    expect(dockedOn({ x: 0, y: 1000, width: 560, height: 41 }, strip, false), "wholly inside the strip, NOT opted in").toBe(false);
    expect(dockedOn({ x: 0, y: 1060, width: 560, height: 41 }, strip, true), "straddles the strip's bottom edge").toBe(false);
    expect(dockedOn({ x: 1500, y: 1000, width: 560, height: 41 }, strip, true), "straddles the strip's right edge").toBe(false);
    expect(dockedOn({ x: 0, y: 920, width: 560, height: 41 }, strip, true), "straddles the strip's top edge").toBe(false);
  });

  it("only the clock-and-goal, set and other designs opt into the inside rule; every other design in the table keeps the two original rules (count reported)", () => {
    const optedIn = ENTRIES.filter((d) => d.lockupInsideSafeArea === true);
    expect(optedIn.length, "anti-vacuity: some design opts in").toBeGreaterThan(0);
    for (const def of ENTRIES) {
      const underBand = UNDER_BAND_DESIGNS.includes(def);
      expect(def.lockupInsideSafeArea === true, `${def.id}: opts in iff it is a clock-and-goal, set or other design`).toBe(underBand);
    }
    expect(ENTRIES.length - optedIn.length, "anti-vacuity: designs held to the original rules").toBeGreaterThan(0);
  });

  it("the clock-and-goal, set and other lockups are INSIDE their safe area and stays 24 px above every slot (the case the inside arm exists for)", () => {
    let checked = 0;
    for (const def of UNDER_BAND_DESIGNS) {
      expect(inside(def.lockupBox, def.sceneCardSafeArea), `${def.sports.join(",")}: inside its safe area`).toBe(true);
      expect(def.lockupBox.y + def.lockupBox.height, `${def.sports.join(",")}: the band ends where the lockup does`).toBe(def.sceneCardSafeArea.y + def.sceneCardSafeArea.height);
      for (const style of STYLES) {
        expect(apart(def.lockupBox, def.sponsorSlots[style], CARD_CLEARANCE_PX), `${def.sports.join(",")}.${style}`).toBe(true);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: designs x looks").toBe(UNDER_BAND_DESIGNS.length * STYLES.length);
  });

  it("the four slot rules: clear of the scorebug box, inside the canvas, 150 px off the floor, non-empty — or docked on the scorebug box (count reported)", () => {
    let checked = 0;
    let docked = 0;
    const bad: string[] = [];
    for (const def of ENTRIES) {
      const box = def.lockupBox;
      checked++;
      const onStrip = dockedOn(box, def.sceneCardSafeArea, def.lockupInsideSafeArea === true);
      if (onStrip) docked++;
      if (!onStrip && !apart(box, def.sceneCardSafeArea, CARD_CLEARANCE_PX)) bad.push(`${def.id}: ${fmt(box)} within ${CARD_CLEARANCE_PX}px of the scorebug box`);
      if (!inside(box, canvas)) bad.push(`${def.id}: ${fmt(box)} leaves the canvas`);
      if (!onStrip && CANVAS_H - (box.y + box.height) < FLOOR_LIFT_PX) bad.push(`${def.id}: ${fmt(box)} sits under the floor lift`);
      if (!(box.width > 0 && box.height > 0)) bad.push(`${def.id}: ${fmt(box)} is empty`);
    }
    console.log(`lockups checked: ${checked}, docked on their scorebug: ${docked}`);
    expect(checked, "anti-vacuity").toBe(ENTRIES.length);
    expect(checked).toBeGreaterThan(0);
    expect(bad).toEqual([]);
  });

  it("clear of every sponsor slot (it stays up while a card airs) and of the watermark (count reported)", () => {
    let checked = 0;
    const bad: string[] = [];
    for (const def of ENTRIES) {
      for (const style of STYLES) {
        checked++;
        if (!apart(def.lockupBox, def.sponsorSlots[style], CARD_CLEARANCE_PX)) bad.push(`${def.id}: lockup ${fmt(def.lockupBox)} meets ${style} ${fmt(def.sponsorSlots[style])}`);
      }
      checked++;
      if (!apart(def.lockupBox, WATERMARK_BOX, CARD_CLEARANCE_PX)) bad.push(`${def.id}: lockup ${fmt(def.lockupBox)} meets the watermark ${fmt(WATERMARK_BOX)}`);
    }
    expect(checked, "anti-vacuity").toBe(ENTRIES.length * (STYLES.length + 1));
    expect(bad).toEqual([]);
  });
});
