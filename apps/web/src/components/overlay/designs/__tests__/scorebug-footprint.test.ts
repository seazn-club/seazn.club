// The scorebug FOOTPRINT, across both designs that carry the owner's compact-scorebug ruling (2026-12-04: "reduce to 50% and have a full name up to 12 chars and
// font size is 30px", the beach-volleyball reference, demo "compact"): the set design (tennis, badminton, table tennis, volleyball; two thin rows, no header strip)
// and the clock-and-goal design (football, hockey, ice hockey; one thin row). Each design's own guard (`set-box-scale.test.ts`, `bug-scale.test.ts`) holds its sheet
// to its token; this holds the two to the RULING, and holds everything that hangs off the smaller band to it: the items move up WITH the box, none is left at the
// old position, and none overlaps the band.
//
// Expected values come from the owner's ruling (30 px; about half), the FACE (the smallest row that holds a 30 px line, found by trying rows against the face's
// own ink metrics) and the sizes of the build the ruling replaced (`TODAY`, measured from that build's tokens before this change), never from a design's drawn boxes.
// Cricket (phase 1) and the legacy bug are NOT in the ruling and are not swept: a single-design test is a named exclusion, not an omission.
import { describe, expect, it } from "vitest";
import { CARD_CLEARANCE_PX } from "../../canvas-geometry";
import { DIGIT_GAP_MIN, digitRoom } from "../shared/digit-fit";
import { TEXT_PX } from "../shared/compact";
import { BAND_BOTTOM, BUG_BODY_H, BUG_RULE_H, BUG_TOP, CLOCK_PX, DIGIT_PX as BUG_DIGIT_PX, LOCKUP_H as BUG_LOCKUP_H, NAME_PX as BUG_NAME_PX, SIDE_H as BUG_SIDE_H } from "../clock-goal/bug-scale";
import { SLOT_TOP, SPONSOR_SLOTS } from "../clock-goal/sponsor-slots";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal/clock-goal-design";
import { BOX_DIV_H, BOX_ROW_H, BOX_RULE_H, DIGIT_PX as BOX_DIGIT_PX, LOCKUP_H as BOX_LOCKUP_H, NAME_PX as BOX_NAME_PX } from "../set/box-scale";
import { SET_CORNER, STACK_H, setDesign, slabSlotOf, tossBoxOf } from "../set/set-design";
import type { SetSport } from "../set/box";
import type { CanvasBox } from "../../canvas-geometry";

const CLOCK_GOAL_SPORTS: readonly ClockGoalSport[] = ["football", "hockey", "icehockey"];
const SET_SPORTS = Object.keys(SET_CORNER) as SetSport[];
const OVERLAPS = (a: CanvasBox, b: CanvasBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** The signed mocks: a slab and the toss card rise six off the box's free edge (the owner's ruling moves the box, not this gap). */
const SLAB_OFFSET = 6;
/** The two weights the page sets digits in (the set design's live points are 800). */
const WEIGHTS = [700, 800] as const;
/** The sizes of the build the owner's ruling REPLACED (the 85 % scorebug with names 40 and digits 56-72), read off its tokens before this change: the set box
 *  (rule + header + two rows) and its stack (box + lockup), the clock-and-goal bug (rule + body) and its band (bug + lockup). The comparison is the ruling's own
 *  "reduce to 50%"; the numbers are fixed history, not a derivation. */
const TODAY = { setBox: 175, setStack: 213, bug: 82, bugBand: 120 } as const;

describe("the footprint is the owner's: every text 30 px, the smallest rows that hold it, about half of what it was", () => {
  it("EVERY scorebug text is the one 30 px in both designs: names, digits, the header and the clock (names = digits, no ratio any more)", () => {
    const rows: [what: string, px: number][] = [
      ["set name", BOX_NAME_PX],
      ["set digits", BOX_DIGIT_PX],
      ["clock-and-goal name", BUG_NAME_PX],
      ["clock-and-goal score", BUG_DIGIT_PX],
      ["clock-and-goal clock", CLOCK_PX],
    ];
    for (const [what, px] of rows) expect(px, what).toBe(30);
    expect(TEXT_PX, "the owner's ruling").toBe(30);
    expect(rows.length, "anti-vacuity: both designs swept").toBe(5);
    expect(BOX_NAME_PX / BOX_DIGIT_PX, "names and digits the SAME size (supersedes the photo's two-to-one)").toBe(1);
    expect(BUG_NAME_PX / BUG_DIGIT_PX).toBe(1);
  });

  it("the rows are the SMALLEST the face allows: 31 holds a 30 px digit with 4 px of ink above and below in 700 and 800, 30 does not (found by trying, not by formula)", () => {
    let tried = 0;
    for (const [what, row] of [["set row", BOX_ROW_H], ["clock-and-goal row", BUG_SIDE_H]] as const) {
      for (const weight of WEIGHTS) {
        const at = digitRoom(row, 30, weight);
        expect(Math.min(at.above, at.below), `${what} ${row}: weight ${weight} keeps ${DIGIT_GAP_MIN} px each side`).toBeGreaterThanOrEqual(DIGIT_GAP_MIN - 1e-6);
        tried++;
      }
      const tighter = WEIGHTS.map((weight) => digitRoom(row - 1, 30, weight));
      expect(tighter.some((r) => Math.min(r.above, r.below) < DIGIT_GAP_MIN - 1e-6), `${what}: one pixel less (${row - 1}) loses the room in some weight`).toBe(true);
      tried++;
    }
    expect(tried, "anti-vacuity").toBe(6);
    expect(BOX_ROW_H).toBe(BUG_SIDE_H);
  });

  it("the footprint is about half of what it was (honest ratios: the lockup strip is floor-bound, so the whole stack / band is a little over half)", () => {
    const setBox = BOX_RULE_H + 2 * BOX_ROW_H + BOX_DIV_H;
    const bug = BUG_RULE_H + BUG_BODY_H;
    expect(setBox, "set box: rule + two rows + the divider").toBe(67);
    expect(bug, "bug: rule + one row").toBe(34);
    // The boxes are the owner's "50%": well inside it.
    expect(setBox / TODAY.setBox, `set box ${setBox} of ${TODAY.setBox}`).toBeLessThanOrEqual(0.5);
    expect(bug / TODAY.bug, `bug ${bug} of ${TODAY.bug}`).toBeLessThanOrEqual(0.5);
    // With the lockup strip (30 px line + 4 each side: it cannot shrink) the share is a little over half - stated, not hidden.
    const setStack = setBox + BOX_LOCKUP_H;
    const band = BAND_BOTTOM - BUG_TOP;
    expect(setStack, "the stack token").toBe(STACK_H);
    expect(setStack / TODAY.setStack, `set stack ${setStack} of ${TODAY.setStack}`).toBeLessThanOrEqual(0.55);
    expect(band, "the clock-and-goal band: bug + lockup").toBe(bug + BUG_LOCKUP_H);
    expect(band / TODAY.bugBand, `band ${band} of ${TODAY.bugBand}`).toBeLessThanOrEqual(0.65);
    expect(BOX_LOCKUP_H).toBe(BUG_LOCKUP_H);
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
      expect(band.height, `${sport}: the stack is the box and its lockup`).toBe(BOX_RULE_H + 2 * BOX_ROW_H + BOX_DIV_H + BOX_LOCKUP_H);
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
