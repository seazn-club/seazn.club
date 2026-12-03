// The legacy bug (per-sport overlay plan T1): the corner bug every sport drew before per-sport designs, now one design
// among the table's rows. It draws exactly what the stage drew around its theme (cb03490fcc overlay-stage.tsx:447-528):
// the match card, the bug in its `ovl-template` wrapper, the toss card, the break's sponsor card and the moment slot,
// in that order, as ONE fragment — `.ovl-scene ~ .ovl-moment-slot` needs the slot to stay a sibling of the core's
// backdrop, so this design adds no box of its own.
//
// NOT a `"use client"` module: the server gallery page reads this design's boxes. The component runs only inside the
// core's client island.
import type { CSSProperties, ReactNode } from "react";
import { END_OF_OVER_HOLD_MS } from "@/lib/overlay-end-of-over";
import type { CanvasBox } from "../../canvas-geometry";
import { OverlayBug } from "../../overlay-bug";
import { OverlayEndOfOverCard } from "../../overlay-end-of-over";
import { OverlayMomentSlab } from "../../overlay-moment";
import { OverlayMatchCard } from "../../overlay-slate";
import { OverlayTossCard } from "../../overlay-toss-card";
import { OVERLAY_SPORT_KEYS } from "../../overlay-tokens";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { SponsorCardView, TitleLockup } from "../../sponsor-card";
import { sponsorSlotVars } from "../../sponsor-slot-vars";
import { BREAK_ITEM_KINDS, type OverlayFrame, type SportDesign } from "../types";

const ID = "default" as const;

// `.ovl-bug` sits at `--ovl-bug-left` 60 / `--ovl-bug-top` 54, `--ovl-bug-w` 560 wide (globals.css, `.ovl-canvas`).
// Its tallest state is header + two side rows + footer — every non-cricket sport; cricket's bug is header + innings
// strip + ONE hero row + footer, which is shorter:
//   height = 60 (`--ovl-bug-header-h`) + 2 × 90 (`--ovl-bug-row-h`) + 56 (`--ovl-bug-footer-h`) = 296
const SCENE_CARD_SAFE_AREA = { x: 60, y: 54, width: 560, height: 296 };
// All on the bug's own left edge (60).
//   lower third: at the foot of the canvas, its bottom exactly 150 px off the floor (1080 − 150 = 930).
//   banner:      the bug's width, stacked under it (350 + 24 = 374) — and so outside the card region beside the
//                bug (x ≥ 644), which a scene's match card keeps whole.
//   chip (T4, the partner tier's look): the bug's width, at the lower third's floor (930), 96 tall — the compact row.
const SPONSOR_SLOTS = {
  lower_third: { x: 60, y: 810, width: 1000, height: 120 },
  banner: { x: 60, y: 374, width: 560, height: 480 },
  chip: { x: 60, y: 834, width: 560, height: 96 },
};
// T4 (R10): the title sponsor's lockup, bottom-right — 48 off the right edge (the watermark's margin), its bottom at the
// floor lift (930). Every free box this design has to its left is a sponsor slot, so it sits INSIDE the card region
// beside the bug: it yields while a match card is up (a scene), and is back the moment the card leaves. TEMPORARY (R65):
// the per-sport designs own an always-on lockup.
const LOCKUP_BOX = { x: 1920 - 48 - 560, y: 930 - 64, width: 560, height: 64 };

// G10 I-1/I-2: where this design airs an item besides the panel, the lockup and the slots — the stale marker keeps clear of both.
//   moment slot: `.ovl-moment-slot--bug` — from the bug's right edge (60 + 560) to the canvas's, from the first side row (the bug's top 54 + its
//                60 px header) down 216 px.
//   toss card:   `.ovl-toss-card` — centred on the canvas, centre at 42 % of its height, 1100 wide at most; its height is its content's (padding
//                28 + a 42 px headline of up to three lines + the sides), bounded here by 240.
// `stale-marker-bands.test.ts` holds the figures to the stylesheet.
const BUG_HEADER_H = 60;
const CANVAS_W = 1920;
const CANVAS_H = 1080;
const TOSS_MAX_W = 1100;
const TOSS_CENTRE_Y = 0.42 * CANVAS_H;
const TOSS_BOUND_H = 240;
const AIR_BANDS: readonly CanvasBox[] = [
  {
    x: SCENE_CARD_SAFE_AREA.x + SCENE_CARD_SAFE_AREA.width,
    y: SCENE_CARD_SAFE_AREA.y + BUG_HEADER_H,
    width: CANVAS_W - (SCENE_CARD_SAFE_AREA.x + SCENE_CARD_SAFE_AREA.width),
    height: 216,
  },
  { x: (CANVAS_W - TOSS_MAX_W) / 2, y: TOSS_CENTRE_Y - TOSS_BOUND_H / 2, width: TOSS_MAX_W, height: TOSS_BOUND_H },
];

function LegacyBug({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, model, msg, scene } = frame;
  return (
    <>
      {/* The match card: a LAYER above the bug when warming or ended, or the scene's card. The core names it only when
          it has a region to lay it out in. */}
      {scene.card !== null ? (
        <OverlayMatchCard
          model={model}
          msg={msg}
          sportKey={frame.sportKey}
          cricketToss={frame.live.cricketToss}
          carromToss={frame.live.carromToss}
          tennisToss={frame.live.tennisToss}
          {...(scene.scene !== null ? { card: scene.card } : {})}
          reconnectingFeed={frame.reconnectingFeed}
        />
      ) : null}
      {/* `display: contents`: no box of its own, so the bug lays out exactly as before. It exists so the gallery e2e can
          find the design's scorebug (its children) and measure it against the declared box. */}
      <div data-testid="ovl-template" data-design={ID} style={{ display: "contents" }}>
        <OverlayBug model={model} tick={frame.tick} msg={msg} elapsed={frame.matchElapsed} />
      </div>
      {/* T4 (R10): the title sponsor's "presented by" lockup. Draws only — not an airing, no line (spec §9 Q1). */}
      {frame.titleSponsor !== null && scene.card === null ? (
        <div
          data-testid="ovl-lockup-slot"
          className="ovl-lockup-slot"
          style={{ left: LOCKUP_BOX.x, top: LOCKUP_BOX.y, width: LOCKUP_BOX.width, height: LOCKUP_BOX.height }}
        >
          <TitleLockup card={frame.titleSponsor} msg={msg} />
        </div>
      ) : null}
      {/* Toss is a CENTER card (A2), not the anchored moment slot. */}
      {onAir?.kind === "toss" ? <OverlayTossCard moment={onAir.moment} phase={phase} /> : null}
      {/* R4 S7: the break's sponsor card, in this design's declared slot for its look. The slot clips, as the slab's
          does, so the card slides out from under its own edge. */}
      {onAir?.kind === "sponsor" ? (
        <div data-testid="ovl-sponsor-slot" data-slot={onAir.style} className="ovl-sponsor-slot" style={sponsorSlotVars(SPONSOR_SLOTS[onAir.style])}>
          <SponsorCardView card={onAir.card} style={onAir.style} phase={phase} />
        </div>
      ) : null}
      {/* The slot CLIPS: the slab slides out from under the scorebug rather than appearing beside it, so the wrapper owns
          the `overflow: hidden` and the slab owns the transform. The fold duration crosses into CSS as a custom property
          from `moment-timing.ts`, so the paint and the state machine cannot disagree about how long a fold takes. */}
      <div
        data-testid="ovl-moment-slot"
        className="ovl-moment-slot ovl-moment-slot--bug"
        style={{ "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
      >
        {onAir?.kind === "over-card" ? (
          <OverlayEndOfOverCard moment={onAir.moment} phase={phase} msg={msg} />
        ) : onAir?.kind === "moment" ? (
          <OverlayMomentSlab moment={onAir.moment} phase={phase} placement="bug" />
        ) : null}
      </div>
    </>
  );
}

export const LEGACY_BUG_DESIGN: SportDesign = {
  id: ID,
  sports: OVERLAY_SPORT_KEYS,
  Component: LegacyBug,
  draws: ["moment", "toss", "over-card", "sponsor"],
  breakOrder: BREAK_ITEM_KINDS,
  // Groups 1-2 (G1): the bug airs no break card, counts its clock up through its model's own label, and stages no outcome
  // moment (C14) — the group designs (G4b/G5b) declare theirs.
  breakCards: [],
  clock: "up",
  outcomeMoments: [],
  overCard: { holdMs: END_OF_OVER_HOLD_MS, beats: 2 },
  sceneCardSafeArea: SCENE_CARD_SAFE_AREA,
  sponsorSlots: SPONSOR_SLOTS,
  lockupBox: LOCKUP_BOX,
  airBands: AIR_BANDS,
};
