// Groups 1-2 G4b — where the clock-and-goal design draws what a break raises (1920 canvas), in one place so the contract, the slot
// invariants (`sponsor-slots.test.ts`) and the stylesheet's own boxes read the same numbers.
//
// Every break item shares ONE corner: left 48, top 132 - the bug's band (36 to 108: the rule, the one row and the lockup under it, the SIZE
// TOKENS' heights in `bug-scale.ts`; it was 36 to 156 and top 180 at the 85 % footprint, 36 to 174 and top 198 before it, 2026-12-04), plus the house card
// clearance. The break card and the gold banner are 1200 wide (mock `.bcard.A` / `.gold.A` 800 × 1.5). The lower third and the chip are
// T4's shared card (`SponsorCardView`) in a slot it FITS: the plan pinned cricket's 648 × 101 and 516 × 77, but cricket draws its own
// silver and partner looks there, and the shared card's stack is 115.6 tall with a 43-character name 760 wide (`sponsor-card.test.tsx`
// measures it against the shortest lower-third slot of every design that draws it) — so the two slots are the legacy bug's proven
// 1000 × 120 and 560 × 96 at this design's corner. A silver and a partner look in the plan's smaller boxes is the design's follow-up.
// The TITLE sponsor's banner at a major break grows with its content up to 1440 (mock `.ttl` 960 × 1.5; R23 text-fit inside it) — it
// has no `sponsorSlots` entry of its own: it is the banner slot's wider sibling.
import type { CanvasBox } from "../../canvas-geometry";
import type { SportDesign } from "../types";
import { BAND_BOTTOM } from "./bug-scale";

export const SLOT_LEFT = 48;
/** The house card clearance (`CARD_CLEARANCE_PX`) under the bug's band. */
const SLOT_CLEARANCE = 24;
export const SLOT_TOP = BAND_BOTTOM + SLOT_CLEARANCE;

export const SPONSOR_SLOTS: SportDesign["sponsorSlots"] = {
  banner: { x: SLOT_LEFT, y: SLOT_TOP, width: 1200, height: 142 },
  lower_third: { x: SLOT_LEFT, y: SLOT_TOP, width: 1000, height: 120 },
  chip: { x: SLOT_LEFT, y: SLOT_TOP, width: 560, height: 96 },
};

/** The break card's box: the banner slot's left, top and width; its height is its content's (a header over one row of cells). */
export const BREAK_CARD_BOX: CanvasBox = { x: SLOT_LEFT, y: SLOT_TOP, width: 1200, height: 264 };

/** The title banner's widest box (R23: the banner grows to it, then its text shrinks to 75 %, then ellipsis). */
export const TITLE_BANNER_MAX_W = 1440;
