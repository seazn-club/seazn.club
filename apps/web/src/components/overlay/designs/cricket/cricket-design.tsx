// Per-sport overlay T6a — CRICKET_DESIGN, "Broadcast strip" (spec §6.3; mock v4 option A): the strip, the FOUR / SIX /
// WICKET moments and the always-on title lockup. T6b slice 1 adds the over, batter, innings and toss cards and the match
// tag; slice 2 the four scene cards (Starting soon, Result, Stream ended, Reconnecting); slice 3 the sponsor looks (one per
// tier: the title banner, the gold banner, the lower third, the chip); and the switch maps cricket to this design in
// `designs/index.ts` (Sequencing 8, the first switch off the TEMPORARY legacy bug, R65).
//
// R14 / R25: the core draws the one Seazn mark (its watermark); this design draws no "SEAZN LIVE", no badge and no match
// timer, so `frame.matchElapsed` is not read here.
//
// The stylesheet (`cricket.css`) reaches the page through `core/design-sheets.ts` (the overlay core imports it), never from
// this module: the designs table is imported by Node loaders that cannot parse CSS (`import-boundary.test.ts`).
//
// The top component is HOOKLESS (T1 review m1): it is a pure function of the frame, and `Fit` is the one child that holds
// state. `prefers-reduced-motion` reaches it as `frame.reducedMotion` and freezes every animation through one class —
// the same DOM, never removed content.
import type { CSSProperties, ReactNode } from "react";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import { CARD_CLEARANCE_PX, type CanvasBox } from "../../canvas-geometry";
import { TitleLockup } from "../../sponsor-card";
import type { OverlayFrame, SportDesign } from "../types";
import { CricketBatterCard } from "./batter-card";
import { Fit } from "./fit";
import { CricketInningsCard } from "./innings-card";
import { CricketMatchTag } from "./match-tag";
import { CricketMoment } from "./moments";
import { CricketOverCard } from "./over-card";
import { CricketScene } from "./scenes";
import { CricketSponsor } from "./sponsor-looks";
import { CricketStrip } from "./strip";
import { CricketTossCard } from "./toss-card";

const CANVAS_W = 1920;
const CANVAS_H = 1080;
/** Spec §6.3: full width, flush on the floor, 144 px — the box every scene and match card keeps clear. The plate rises
 *  above it in the centre only (mock v4: 38.4 px), under no sponsor slot's clearance (T6b's placements end 192 up). */
const STRIP_H = 144;
const STRIP: CanvasBox = { x: 0, y: CANVAS_H - STRIP_H, width: CANVAS_W, height: STRIP_H };

/** How far the strip's centre plate rises above the strip (mock v4: 38.4 px; `cricket.css` `.cx-plate` is 146.4 tall on a
 *  108 px content floor — `cricket-scenes.test.tsx` reads the CSS and proves the two agree). */
export const PLATE_RAISE_PX = 38.4;
/** The plate's top edge, and the floor a scene card keeps above it: the plate less the card clearance (T6a review §2 row 6:
 *  873.6). The core's own card region ends at the strip's top less the same clearance (912), which would let a tall card
 *  touch the plate; the scene trims itself to this floor (`.cx-scene` height, `--cx-scene-floor`) instead of widening the
 *  declared `sceneCardSafeArea`, whose slot-clearance invariant (`sponsor-slots.test.ts`) is the core's. */
export const PLATE_TOP_PX = STRIP.y - PLATE_RAISE_PX;
export const SCENE_FLOOR_PX = PLATE_TOP_PX - CARD_CLEARANCE_PX;
/** The match tag's bottom edge (`cricket.css` `.cx-tag`: top 36 + padding 6 + one 33.6 line + padding 6 = 81.6) — lower than the
 *  core's card-region top (72), so a scene's box starts here when the region would let its plate under the tag (T6b review nit). */
export const TAG_BOTTOM_PX = 81.6;
/** R77: the gap a scene plate keeps below the match tag at EVERY size — the house card clearance, so the plate's lime lip never
 *  abuts the tag (after T6b it cleared it by 0 to 1.4 px beside the carousel, where a tall plate fills its box). `cricket.css`
 *  `.cx-sn` takes it as a top margin and gives that much back from its max-height, so a plate that fills its box still leaves it. */
export const SCENE_TAG_GAP_PX = CARD_CLEARANCE_PX;

/** T6b's pinned placements (plan, Batch 3): every break card left 48, bottom 192 — the gold banner 1008 wide (mock v4 `#s`:
 *  141.6 tall), the silver lower third 648 × 101, the partner chip 516 × 77. */
const SLOT_LEFT = 48;
const SLOT_BOTTOM = CANVAS_H - 192;
const slot = (width: number, height: number): CanvasBox => ({ x: SLOT_LEFT, y: SLOT_BOTTOM - height, width, height });
const SPONSOR_SLOTS: SportDesign["sponsorSlots"] = {
  banner: slot(1008, 142),
  lower_third: slot(648, 101),
  chip: slot(516, 77),
};

/** The title sponsor's lockup: right 48, bottom 144 — sitting on the strip at its right end (mock v4 `.pres`, 40.8 tall).
 *  Content-sized up to this width, so a short name keeps a short plate. */
const LOCKUP_W = 560;
const LOCKUP_H = 41;
const LOCKUP_BOX: CanvasBox = { x: CANVAS_W - 48 - LOCKUP_W, y: CANVAS_H - STRIP_H - LOCKUP_H, width: LOCKUP_W, height: LOCKUP_H };

/** G10 I-1/I-2: where this design airs an item besides the panel, the lockup and the slots (`stale-marker-bands.test.ts` holds each figure to
 *  `cricket.css`): the match tag (left 48, top 36, to its bottom edge `TAG_BOTTOM_PX`, 1320 wide at most) and the event layer — the FOUR / SIX /
 *  WICKET word, the dismissal card and the over, batter, innings and toss cards (left 48, bottom 192) all air inside `.cx-event`, which fills
 *  the canvas's width from 630 px tall down to the strip's top. */
const EVENT_H = 630;
const TAG_MAX_W = 1320;
const AIR_BANDS: readonly CanvasBox[] = [
  { x: 48, y: 36, width: TAG_MAX_W, height: TAG_BOTTOM_PX - 36 },
  { x: 0, y: STRIP.y - EVENT_H, width: CANVAS_W, height: EVENT_H },
];

function CricketDesign({ frame }: { frame: OverlayFrame }): ReactNode {
  return (
    <div
      data-testid="cricket-design"
      className={`cx${frame.reducedMotion ? " cx-frozen" : ""}`}
      style={{ "--cx-scene-floor": `${SCENE_FLOOR_PX}px`, "--cx-tag-bottom": `${TAG_BOTTOM_PX}px`, "--cx-tag-gap": `${SCENE_TAG_GAP_PX}px` } as CSSProperties}
    >
      <CricketMoment frame={frame} />
      {/* The scene's card (Step 2), alone on its own plate in the core's card region, above the strip's plate. */}
      <CricketScene frame={frame} />
      {/* The cards: each draws ONLY for its own on-air kind, from the cricket face, all pinned left 48 / bottom 192. */}
      <CricketOverCard frame={frame} />
      <CricketBatterCard frame={frame} />
      <CricketInningsCard frame={frame} />
      <CricketTossCard frame={frame} />
      {/* The break's sponsor, in the look its card's tier sets (R10, §6.5): the gold banner, lower third and chip at the same corner,
          the title banner across the frame at a major break. Never beside the over card: the core stages one break item. */}
      <CricketSponsor frame={frame} />
      <CricketMatchTag frame={frame} />
      <CricketStrip frame={frame} />
      {/* R10 + §6.5: the title lockup is ALWAYS on — under a match card, beside a break card, through a moment. Draws only:
          not an airing, no proof-of-play line (spec §9 Q1). */}
      {frame.titleSponsor !== null ? (
        <div
          data-testid="ovl-lockup-slot"
          className="ovl-lockup-slot cx-lockup-slot"
          style={{
            right: CANVAS_W - LOCKUP_BOX.x - LOCKUP_BOX.width,
            bottom: CANVAS_H - LOCKUP_BOX.y - LOCKUP_BOX.height,
            maxWidth: LOCKUP_BOX.width,
          }}
        >
          <Fit className="cx-lockup" target=".ovl-lockup-name">
            <TitleLockup card={frame.titleSponsor} msg={frame.msg} />
          </Fit>
        </div>
      ) : null}
    </div>
  );
}

export const CRICKET_DESIGN: SportDesign = {
  id: "default",
  sports: ["cricket"],
  Component: CricketDesign,
  draws: ["moment", "toss", "batter-card", "over-card", "innings-card", "sponsor"],
  // `break-card` sits ahead of the sponsor, as in BREAK_ITEM_KINDS (R11: a sponsor never airs while a break card of the same
  // break is queued). Cricket's design draws none, so it only completes the permutation.
  breakOrder: ["over-card", "innings-card", "break-card", "sponsor"],
  breakCards: [],
  clock: "up",
  outcomeMoments: [],
  overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 },
  sceneCardSafeArea: STRIP,
  sponsorSlots: SPONSOR_SLOTS,
  airBands: AIR_BANDS,
  lockupBox: LOCKUP_BOX,
};
