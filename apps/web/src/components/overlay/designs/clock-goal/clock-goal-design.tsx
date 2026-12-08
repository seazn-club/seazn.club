// Groups 1-2 G4a — the CLOCK-AND-GOAL design (football, hockey, ice hockey; mock v2 option A, "score strip up"): the bug flush
// left at the top, its clock cell, and the goal / card / penalty / set-piece slabs. One FACTORY (`clockGoalDesign(sport)`), one
// design per sport, because the three differ in exactly two declarations — the direction the clock counts (ice hockey counts
// DOWN) and the break kinds a card airs for (`CLOCK_GOAL_BREAK_CARDS`, G4b) — and share every pixel.
//
// G4a drew the bug, the slabs, the title sponsor's lockup under the bug and the break sponsor's card in its slot. G4b adds the break
// CARDS (`break-card.tsx`), MATCH WON, the shoot-out tracker, the suspension / power-play timers, the match tag and the sponsor looks,
// and switches `designs/index.ts` to this factory: football, hockey and ice hockey draw this design from that row on.
//
// R14 / R25: the core draws the one Seazn mark (its watermark, top-right); this design draws no "SEAZN LIVE" and no match timer.
// The stylesheet (`clock-goal.css`) reaches the page through `core/design-sheets.ts`, never from this module (the designs table
// is imported by Node loaders that cannot parse CSS — `import-boundary.test.ts`). The top component is HOOKLESS: a pure
// function of the frame; `prefers-reduced-motion` reaches it as `frame.reducedMotion` and freezes every animation through one
// class, the same DOM.
import type { ReactNode } from "react";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import { clockDirectionOf } from "@/lib/sport-clock";
import type { CanvasBox } from "../../canvas-geometry";
import { TitleLockup } from "../../sponsor-card";
import type { OverlayFrame, SportDesign } from "../types";
import { ClockGoalBreakCard } from "./break-card";
import { CLOCK_GOAL_BREAK_CARDS } from "./break-cards";
import { ClockGoalBug } from "./bug";
import { ClockGoalMatchTag } from "./match-tag";
import { ClockGoalMoment } from "./moments";
import { ClockGoalResultLine } from "./result-line";
import { ClockGoalScene } from "./scenes";
import { ClockGoalSponsor } from "./sponsor-look";
import { BUG_BODY_H, BUG_RULE_H, BUG_TOP, LOCKUP_H } from "./bug-scale";
import { BREAK_CARD_BOX, SLOT_LEFT, SLOT_TOP, SPONSOR_SLOTS, TITLE_BANNER_MAX_W } from "./sponsor-slots";
import { ClockGoalTimers } from "./timers";
import { ClockGoalTracker } from "./tracker";

/** The bug's pinned placement (plan G4a, 1920 canvas): flush left, top 36, a lime rule and the one row under it, the presented-by lockup
 *  attached beneath it, 720 wide (its 30 px words, D9, need the room). The heights are the SIZE TOKENS' (`bug-scale.ts`: the owner's compact scorebug,
 *  2026-12-04 - a 3 px rule, a 31 px row and a 38 lockup; they were 6 + 90 and a 42 lockup at the mock's 1.5x), so the band's bottom and everything hung from
 *  it moves with the token. */
export { BUG_BODY_H, BUG_RULE_H, BUG_TOP, LOCKUP_H };
const LOCKUP_TOP = BUG_TOP + BUG_RULE_H + BUG_BODY_H;
const LOCKUP_W = 720;

/** The scorebug box scene and match cards keep clear: the bug and its lockup, as a band from the canvas's left edge to the core's
 *  watermark less the card clearance (the match tag sits inside it; the watermark does NOT: `core/__tests__/watermark.test.tsx` holds
 *  every design's scorebug box CARD_CLEARANCE_PX clear of it — 1920 − 48 − 130 = 1742, less 24). Its bottom (`BAND_BOTTOM`, 108 at the
 *  compact token; 156 at the 85 % one, 174 before it) plus the card clearance, is where a break card starts (`SLOT_TOP`, 132; 180, then 198 before the token, plan G4b). Narrowing it from the full width changes no card region: the strip beside
 *  it is under CARD_MIN_W, and the one below is unchanged. */
const SAFE_AREA: CanvasBox = { x: 0, y: BUG_TOP, width: 1718, height: BUG_RULE_H + BUG_BODY_H + LOCKUP_H };
export const LOCKUP_BOX: CanvasBox = { x: 0, y: LOCKUP_TOP, width: LOCKUP_W, height: LOCKUP_H };

/** G10 I-1/I-2: where this design airs an item besides the panel, the lockup and the slots (`stale-marker-bands.test.ts` holds each figure to
 *  `clock-goal.css`): the slab's slot (`.cg-moment-slot`, 6 below the lockup, 1344 × 96), the break card, the title banner at its widest, and
 *  the state column under the bug (result line, timers, tracker: content-sized, bounded here by three of the tallest single item's rows). */
const MOMENT_SLOT: CanvasBox = { x: 0, y: LOCKUP_TOP + LOCKUP_H + 6, width: 1344, height: 96 };
const AIR_BANDS: readonly CanvasBox[] = [
  MOMENT_SLOT,
  BREAK_CARD_BOX,
  { x: SLOT_LEFT, y: SLOT_TOP, width: TITLE_BANNER_MAX_W, height: SPONSOR_SLOTS.banner.height },
  { x: 0, y: MOMENT_SLOT.y + MOMENT_SLOT.height + 12, width: LOCKUP_W, height: 3 * SPONSOR_SLOTS.lower_third.height },
];

function ClockGoalDesign({ frame }: { frame: OverlayFrame }): ReactNode {
  const { titleSponsor, msg, scene } = frame;
  return (
    <div data-testid="ovl-design-clock-goal" data-sport={frame.sportKey} className={`cg${frame.reducedMotion ? " cg-frozen" : ""}`}>
      {/* The scene's match card (Starting soon, Result, Stream ended; Reconnecting on the compositor), G6: the signed cards, alone on their own plate in
          the core's card region beside the bug's band. The core names a card only when it has a region to lay it out in. */}
      <ClockGoalScene frame={frame} />
      {/* The top row: the bug, and the match tag beside it (G4b) — in flow, so the tag starts where the bug's own width ends. */}
      <div className="cg-top">
        <ClockGoalBug frame={frame} />
        <ClockGoalMatchTag frame={frame} />
      </div>
      <ClockGoalMoment frame={frame} />
      {/* The break card (G4b), left 48 / top 132 (`SLOT_TOP`): the one item a break airs before its sponsor (R11). */}
      <ClockGoalBreakCard frame={frame} />
      {/* Under the lockup and the slab's slot: a credited result's sentence (a forfeit, a withdrawal), the timers (hockey, ice hockey) and the shoot-out tracker — state, not items. They
          start at top 222, inside the band a break card or a sponsor card fills from 132 and inside the region a scene's match card
          lays out in (96, 180 — `OverlayMatchCard`), so they step aside while any of the three is on air (the card is the item; the
          state is back the moment it leaves) and show under a slab, whose slot ends at 210 (G4b review I-E, owner 2026-12-03). */}
      {frame.onAir?.kind === "break-card" || frame.onAir?.kind === "sponsor" || scene.card !== null ? null : (
        <div className="cg-under">
          <ClockGoalResultLine frame={frame} />
          <ClockGoalTimers frame={frame} />
          <ClockGoalTracker frame={frame} />
        </div>
      )}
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
      {/* A break's sponsor after its card: the title banner at a major break, else T4's card in its declared slot (`sponsor-look.tsx`). */}
      <ClockGoalSponsor frame={frame} />
    </div>
  );
}

/** The clock-and-goal sports; the break kinds each airs a card for are `CLOCK_GOAL_BREAK_CARDS`'. */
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
    // The slabs (and MATCH WON, which arrives as a `moment`), the break card and the break's sponsor. No `toss`: none of the three
    // has a toss arm in `overlayTossOf` (P11).
    draws: ["moment", "break-card", "sponsor"],
    // A sponsor never airs while a break card of the same break is queued (R11); neither sport has an over or innings card.
    breakOrder: ["break-card", "sponsor", "over-card", "innings-card"],
    // The engine's own declared kinds this design airs a card for — every one but `after_goal` (a goal is a slab, not a break card).
    breakCards: CLOCK_GOAL_BREAK_CARDS[sport]!,
    // Ice hockey counts DOWN (R15, P6); football and hockey count up. No engine module declares a direction.
    clock: clockDirectionOf(sport),
    // MATCH WON (C14): the core stages it for this design; `match-won.tsx` draws it.
    outcomeMoments: ["matchWon"],
    // None of the three sports has an end-of-over card; the field is required, its hold unused (no `over-card` in `draws`).
    overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 },
    sceneCardSafeArea: SAFE_AREA,
    sponsorSlots: SPONSOR_SLOTS,
    airBands: AIR_BANDS,
    lockupBox: LOCKUP_BOX,
    // The lockup hangs under the bug and is the bottom of the band the design reserves (`SAFE_AREA`), so it lies inside it.
    lockupInsideSafeArea: true,
  };
  BY_SPORT.set(sport, design);
  return design;
}

/** One design per sport as a NAMED CONSTANT: `designs/index.ts` spells each table row `<sport>: CONSTANT,` (the smoke suite reads the row as
 *  text, `scripts/smoke/suites/streamOverlay.ts`), never a call. The factory memoises, so each is the same object `clockGoalDesign` returns. */
export const CLOCK_GOAL_FOOTBALL: SportDesign = clockGoalDesign("football");
export const CLOCK_GOAL_HOCKEY: SportDesign = clockGoalDesign("hockey");
export const CLOCK_GOAL_ICEHOCKEY: SportDesign = clockGoalDesign("icehockey");
