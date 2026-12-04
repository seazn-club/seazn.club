// The scorebug FOOTPRINT, across both designs that carry the owner's 85 % ruling (2026-12-04, demo variant C): the set design (tennis, badminton,
// table tennis, volleyball) and the clock-and-goal design (football, hockey, ice hockey). Each design's own guard (`set-box-scale.test.ts`,
// `bug-scale.test.ts`) holds its sheet to its token; this holds the two to the RULING, and holds everything that hangs off the smaller band to
// it: the items move up WITH the box, none is left at the old position, and none overlaps the band.
//
// Expected values come from each token and the earlier sizes it scales (`BOX_BASE_PX`, `BUG_BASE_PX`), never from a design's drawn boxes.
// Cricket (phase 1) and the legacy bug are NOT in the ruling and are not swept: a single-design test is a named exclusion, not an omission.
import { describe, expect, it } from "vitest";
import { CARD_CLEARANCE_PX } from "../../canvas-geometry";
import { DIGIT_TO_NAME_MIN } from "../shared/__tests__/_digit-ink";
import { BAND_BOTTOM, BUG_BASE_PX, BUG_BODY_H, BUG_RULE_H, BUG_SCALE, BUG_TOP, DIGIT_PX as BUG_DIGIT_PX, LOCKUP_H as BUG_LOCKUP_H, NAME_PX as BUG_NAME_PX, SIDE_H as BUG_SIDE_H } from "../clock-goal/bug-scale";
import { SLOT_TOP, SPONSOR_SLOTS } from "../clock-goal/sponsor-slots";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal/clock-goal-design";
import { BOX_BASE_PX, BOX_HEAD_H, BOX_ROW_H, BOX_RULE_H, BOX_SCALE, DIGIT_PX as BOX_DIGIT_PX, LOCKUP_H as BOX_LOCKUP_H, NAME_PX as BOX_NAME_PX } from "../set/box-scale";
import { SET_CORNER, STACK_H, setDesign, slabSlotOf, tossBoxOf } from "../set/set-design";
import type { SetSport } from "../set/box";
import type { CanvasBox } from "../../canvas-geometry";

const CLOCK_GOAL_SPORTS: readonly ClockGoalSport[] = ["football", "hockey", "icehockey"];
const SET_SPORTS = Object.keys(SET_CORNER) as SetSport[];
const OVERLAPS = (a: CanvasBox, b: CanvasBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** The signed mocks: a slab and the toss card rise six off the box's free edge (the owner's ruling moves the box, not this gap). */
const SLAB_OFFSET = 6;
/** A whole-pixel box edge: the footprint may differ from the exact scale by the rounding of each part, no more. */
const ROUNDING = 0.02;

describe("the footprint is the owner's, and the numbers did not shrink with the box", () => {
  it("the set box is the token's share of its earlier height (rounding only), and the clock-and-goal bug likewise", () => {
    const setBase = BOX_BASE_PX.rule + BOX_BASE_PX.head + 2 * BOX_BASE_PX.row;
    const setNow = BOX_RULE_H + BOX_HEAD_H + 2 * BOX_ROW_H;
    expect(Math.abs(setNow / setBase - BOX_SCALE), `set box ${setNow} of ${setBase}`).toBeLessThanOrEqual(ROUNDING);
    const bugBase = BUG_BASE_PX.rule + BUG_BASE_PX.body;
    const bugNow = BUG_RULE_H + BUG_BODY_H;
    expect(Math.abs(bugNow / bugBase - BUG_SCALE), `bug ${bugNow} of ${bugBase}`).toBeLessThanOrEqual(ROUNDING);
    // The strips that hold a 30 px line may be taller than the scale gives (the floor), never shorter.
    expect(BOX_LOCKUP_H).toBeGreaterThanOrEqual(Math.round(BOX_BASE_PX.lockup * BOX_SCALE));
    expect(BUG_LOCKUP_H).toBeGreaterThanOrEqual(Math.round(BUG_BASE_PX.lockup * BUG_SCALE));
  });

  it("the numbers read big against the names in BOTH designs (the owner's photo ruling): names at the 30 px floor's smallest base, the live digit about twice a name (a name about half its height) and bigger than before", () => {
    const rows: [what: string, name: number, digit: number, earlierDigit: number][] = [
      ["set live points / sets won", BOX_NAME_PX, BOX_DIGIT_PX.live, BOX_BASE_PX.digitLive],
      ["clock-and-goal score", BUG_NAME_PX, BUG_DIGIT_PX, BUG_BASE_PX.digit],
    ];
    for (const [what, name, digit, earlier] of rows) {
      expect(name, `${what}: the name's base (x 0.75 = the 30 px floor)`).toBe(40);
      expect(digit / name, `${what}: ${digit} px against a ${name} px name`).toBeGreaterThanOrEqual(DIGIT_TO_NAME_MIN);
      expect(digit, `${what}: bigger than the earlier ${earlier}`).toBeGreaterThan(earlier);
    }
    expect(BOX_DIGIT_PX.set, "the set's finished-set figure is bigger than before too").toBeGreaterThan(BOX_BASE_PX.digitSet);
    expect(rows.length, "anti-vacuity: both designs swept").toBe(2);
    // ...and in a smaller box, not a bigger one: the rows did not grow to make room.
    expect(BOX_ROW_H, "set row is the 85 % row").toBe(Math.round(BOX_BASE_PX.row * BOX_SCALE));
    expect(BUG_SIDE_H, "bug side row is the 85 % row").toBe(Math.round(BUG_BASE_PX.side * BUG_SCALE));
  });
});

describe("what hangs off the smaller band moved with it (counted)", () => {
  it("clock-and-goal (football, hockey, ice hockey): the safe area is the token's band, and every item starts below it where the design says", () => {
    let checked = 0;
    for (const sport of CLOCK_GOAL_SPORTS) {
      const design = clockGoalDesign(sport);
      const band = design.sceneCardSafeArea;
      expect(band.y, `${sport}: the band starts at the bug's top`).toBe(BUG_TOP);
      expect(band.y + band.height, `${sport}: and ends at the token's bottom (the bug and its lockup)`).toBe(BAND_BOTTOM);
      expect(design.lockupBox.y + design.lockupBox.height, `${sport}: the lockup is the band's bottom`).toBe(BAND_BOTTOM);
      for (const [style, slot] of Object.entries(design.sponsorSlots)) {
        expect(slot.y, `${sport}: ${style} slot, one house clearance under the band`).toBe(BAND_BOTTOM + CARD_CLEARANCE_PX);
        checked++;
      }
      expect(SLOT_TOP).toBe(BAND_BOTTOM + CARD_CLEARANCE_PX);
      expect(SPONSOR_SLOTS.banner.y).toBe(SLOT_TOP);
      for (const [i, air] of design.airBands.entries()) {
        expect(OVERLAPS(air, band), `${sport}: air band ${i} ${JSON.stringify(air)} stays clear of the bug's band ${JSON.stringify(band)}`).toBe(false);
        expect(air.y, `${sport}: air band ${i} starts below the band`).toBeGreaterThanOrEqual(band.y + band.height);
        checked++;
      }
    }
    expect(checked, "3 sports x (3 sponsor slots + 4 air bands)").toBe(3 * (3 + clockGoalDesign("football").airBands.length));
  });

  it("set (tennis, badminton, table tennis, volleyball): the safe area is the token's stack, and every item keeps its gap off it on the free side", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const corner = SET_CORNER[sport];
      const design = setDesign(sport);
      const band = design.sceneCardSafeArea;
      expect(band.height, `${sport}: the stack is the box and its lockup`).toBe(BOX_RULE_H + BOX_HEAD_H + 2 * BOX_ROW_H + BOX_LOCKUP_H);
      expect(band.height).toBe(STACK_H);
      // The free side: a top box's items hang below the stack, a bottom box's rise above it.
      const gapTo = (box: CanvasBox): number => (corner === "top" ? box.y - (band.y + band.height) : band.y - (box.y + box.height));
      expect(gapTo(slabSlotOf(corner)), `${sport}: the slab slot`).toBe(SLAB_OFFSET);
      expect(gapTo(tossBoxOf(corner)), `${sport}: the toss card`).toBe(SLAB_OFFSET);
      for (const [style, slot] of Object.entries(design.sponsorSlots)) {
        expect(gapTo(slot), `${sport}: ${style} slot, one house clearance off the stack`).toBe(CARD_CLEARANCE_PX);
        checked++;
      }
      for (const [i, air] of design.airBands.entries()) {
        // The match tag of a BOTTOM box sits in the picture's top-left, far from the stack: every other band keeps clear of it.
        expect(OVERLAPS(air, band), `${sport}: air band ${i} ${JSON.stringify(air)} stays clear of the stack ${JSON.stringify(band)}`).toBe(false);
        checked++;
      }
      checked += 2;
    }
    expect(checked, "4 sports x (3 sponsor slots + the bands + slab + toss)").toBeGreaterThan(SET_SPORTS.length * 6);
  });
});
