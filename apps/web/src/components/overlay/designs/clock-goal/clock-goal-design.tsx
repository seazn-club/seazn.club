// Groups 1-2 G4a — the CLOCK-AND-GOAL design (football, hockey, ice hockey; mock v2 option A, "score strip up"): the bug flush
// left at the top, its clock cell, and the goal / card / penalty / set-piece slabs. One FACTORY (`clockGoalDesign(sport)`), one
// design per sport, because the three differ in exactly two declarations — the direction the clock counts (ice hockey counts
// DOWN) and the break kinds a card airs for (`CLOCK_GOAL_BREAK_CARDS`, G4b) — and share every pixel.
//
// G4a draws what it declares and nothing more: the bug, the slabs, the title sponsor's lockup under the bug and the break
// sponsor's card in its slot. The break cards, the shoot-out tracker, the timers and the match tag are G4b's, which also
// switches `designs/index.ts` to this factory — until then these designs are in no table and no sport airs them.
//
// R14 / R25: the core draws the one Seazn mark (its watermark, top-right); this design draws no "SEAZN LIVE" and no match timer.
// The stylesheet (`clock-goal.css`) reaches the page through `core/design-sheets.ts`, never from this module (the designs table
// is imported by Node loaders that cannot parse CSS — `import-boundary.test.ts`). The top component is HOOKLESS: a pure
// function of the frame; `prefers-reduced-motion` reaches it as `frame.reducedMotion` and freezes every animation through one
// class, the same DOM.
import type { ReactNode } from "react";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import type { CanvasBox } from "../../canvas-geometry";
import { SponsorCardView, TitleLockup } from "../../sponsor-card";
import { sponsorSlotVars } from "../../sponsor-slot-vars";
import type { OverlayFrame, SportDesign } from "../types";
import { ClockGoalBug } from "./bug";
import { ClockGoalMoment } from "./moments";

const CANVAS_W = 1920;

/** The bug's pinned placement (plan G4a, 1920 canvas; mock v2 `.bug` 60 px × 1.5): flush left, top 36, 90 tall under a 6 px
 *  lime rule; the presented-by lockup attached beneath it, 42 tall and 720 wide (its 30 px words, D9, need the room). */
export const BUG_TOP = 36;
export const BUG_BODY_H = 90;
export const BUG_RULE_H = 6;
export const LOCKUP_H = 42;
const LOCKUP_TOP = BUG_TOP + BUG_RULE_H + BUG_BODY_H;
const LOCKUP_W = 720;

/** The box scene and match cards keep clear: the bug and its lockup, as a full-width band (the match tag and the core's
 *  watermark sit inside it). Its bottom, 174, plus the card clearance, is where a break card starts: 198 (plan G4b). */
const SAFE_AREA: CanvasBox = { x: 0, y: BUG_TOP, width: CANVAS_W, height: BUG_RULE_H + BUG_BODY_H + LOCKUP_H };
export const LOCKUP_BOX: CanvasBox = { x: 0, y: LOCKUP_TOP, width: LOCKUP_W, height: LOCKUP_H };

/** G4b pins these (plan): every break card left 48, top 198 — the banner 1200 wide (mock `.bcard.A` 800 × 1.5), the lower third
 *  648 × 101 and the partner chip 516 × 77 (cricket's sizes). Declared here so the contract and the slot invariants cover the
 *  design from its first commit. */
const SLOT_LEFT = 48;
const SLOT_TOP = 198;
const SPONSOR_SLOTS: SportDesign["sponsorSlots"] = {
  banner: { x: SLOT_LEFT, y: SLOT_TOP, width: 1200, height: 142 },
  lower_third: { x: SLOT_LEFT, y: SLOT_TOP, width: 648, height: 101 },
  chip: { x: SLOT_LEFT, y: SLOT_TOP, width: 516, height: 77 },
};

function ClockGoalDesign({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, titleSponsor, msg } = frame;
  return (
    <div data-testid="ovl-design-clock-goal" data-sport={frame.sportKey} className={`cg${frame.reducedMotion ? " cg-frozen" : ""}`}>
      <ClockGoalBug frame={frame} />
      <ClockGoalMoment frame={frame} />
      {/* R10 / §6.5: the title sponsor's "presented by" lockup is ALWAYS on, attached under the bug. Draws only — not an airing. */}
      {titleSponsor !== null ? (
        <div
          data-testid="ovl-lockup-slot"
          className="ovl-lockup-slot cg-lockup-slot"
          style={{ left: LOCKUP_BOX.x, top: LOCKUP_BOX.y, width: LOCKUP_BOX.width, height: LOCKUP_BOX.height }}
        >
          <TitleLockup card={titleSponsor} msg={msg} />
        </div>
      ) : null}
      {/* A break's sponsor, in the declared slot for its look (R4 S7); the slot clips so the card slides out from under its edge. */}
      {onAir?.kind === "sponsor" ? (
        <div data-testid="ovl-sponsor-slot" data-slot={onAir.style} className="ovl-sponsor-slot" style={sponsorSlotVars(SPONSOR_SLOTS[onAir.style])}>
          <SponsorCardView card={onAir.card} style={onAir.style} phase={phase} />
        </div>
      ) : null}
    </div>
  );
}

/** The clock-and-goal sports and the break kinds each airs a card for are G4b's (`CLOCK_GOAL_BREAK_CARDS`); G4a declares no card. */
export type ClockGoalSport = "football" | "hockey" | "icehockey";

const BY_SPORT = new Map<ClockGoalSport, SportDesign>();

/**
 * The design for one clock-and-goal sport. Memoised per sport, so `DESIGN_BY_SPORT` (G4b) and the contract sweep hold ONE
 * object per sport — the same identity every call, never a copy that drifts.
 */
export function clockGoalDesign(sport: ClockGoalSport): SportDesign {
  const cached = BY_SPORT.get(sport);
  if (cached !== undefined) return cached;
  const design: SportDesign = {
    id: "default",
    sports: [sport],
    Component: ClockGoalDesign,
    // G4a: the slabs and the sponsor. `break-card` (and its `breakCards`) arrive with G4b's cards.
    draws: ["moment", "sponsor"],
    // A sponsor never airs while a break card of the same break is queued (R11); neither sport has an over or innings card.
    breakOrder: ["break-card", "sponsor", "over-card", "innings-card"],
    breakCards: [],
    // Ice hockey counts DOWN (R15, P6); football and hockey count up. No engine module declares a direction.
    clock: sport === "icehockey" ? "down" : "up",
    // MATCH WON is staged by G4b (C14); declared there with the card that draws it.
    outcomeMoments: [],
    // None of the three sports has an end-of-over card; the field is required, its hold unused (no `over-card` in `draws`).
    overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 },
    sceneCardSafeArea: SAFE_AREA,
    sponsorSlots: SPONSOR_SLOTS,
    lockupBox: LOCKUP_BOX,
    // The lockup hangs under the bug and is the bottom of the band the design reserves (`SAFE_AREA`), so it lies inside it.
    lockupInsideSafeArea: true,
  };
  BY_SPORT.set(sport, design);
  return design;
}
