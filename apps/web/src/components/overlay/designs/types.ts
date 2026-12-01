// The per-sport overlay seam (per-sport overlay plan T1; spec 2026-11-29 §1). The core decides everything — transport,
// scene, the one item on air, its phase — and hands a design ONE `OverlayFrame`; a design only draws it, in the boxes it
// declares. Designs import nothing the frame does not carry (R50, `designs/__tests__/import-boundary.test.ts` and the
// ESLint block for this folder): a design that needs more asks the core for a FRAME field, never for an import.
//
// NOT a `"use client"` module: the server gallery page and the server-side resolvers read a design's declared boxes,
// and those are plain data.
import type { ReconnectingFeed } from "../core/phase";
import type { ReactNode } from "react";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayModel, OverlayMsg } from "@/lib/overlay-model";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { StageFaces } from "@/lib/overlay-incoming";
import type { SponsorCard, SponsorStyle } from "@/lib/sponsor-plan";
import type { CanvasBox } from "../canvas-geometry";
import type { Phase } from "../moment-queue";
import type { SceneDecision } from "../overlay-scene";

export type SportKey = string;

/** The items a break can air, in no order of their own — each design states its order (`SportDesign.breakOrder`). */
export const BREAK_ITEM_KINDS = ["over-card", "innings-card", "sponsor"] as const;
export type BreakItemKind = (typeof BREAK_ITEM_KINDS)[number];

/** The ONE item on air, as the core resolved it. A sponsor carries its card, already looked up in the plan: a card the
 *  plan no longer holds never reaches a design (the core draws nothing rather than a blank box). */
export type OnAirItem =
  | { kind: "moment"; moment: OverlayMoment } // any sport's slab: FOUR, SIX, OUT, goal…
  | { kind: "toss"; moment: OverlayMoment }
  | { kind: "batter-card"; moment: OverlayMoment } // T3/T5
  | { kind: "over-card"; moment: OverlayMoment } // moment.endOfOver
  | { kind: "innings-card"; moment: OverlayMoment } // T3/T5
  | { kind: "sponsor"; momentId: string; card: SponsorCard; style: SponsorStyle };

export interface OverlayFrame {
  sportKey: SportKey;
  live: OverlayLiveData;
  model: OverlayModel;
  /** [home, away] — the ONE `big` that just changed (the core's 300 ms score tick). */
  tick: [boolean, boolean];
  /** `sceneFor(...)` (overlay-scene.tsx). `card` is non-null only when the core has a region to lay it out in: a design
   *  draws the match card iff `scene.card !== null`, and never decides that for itself. */
  scene: SceneDecision;
  onAir: OnAirItem | null;
  phase: Phase;
  /** R9 (T3): the match tag — shown with the over and innings cards, and for its first 6 s after the page loads. */
  matchTag: { text: string; visible: boolean };
  /** T4 (R10): the title sponsor whose permanent "presented by" lockup the design draws in its `lockupBox` — the first
   *  ticked title card of the LAST GOOD plan (`titleSponsorOf(faces.plan)`); null when there is none. */
  titleSponsor: SponsorCard | null;
  /** Round 12 (r9-I1): the last good data per loader source. A card whose face is read from the frame reads it from
   *  HERE (`faces.plan`, `faces.cricket`), never from `live`: a face read from `live` vanishes on the read whose source
   *  fell back while the queue still holds its item on air. */
  faces: StageFaces;
  /** Time since the match started, for a sport whose scorebug has no clock of its own; null otherwise. */
  matchElapsed: string | null;
  reducedMotion: boolean;
  msg: OverlayMsg;
  /** Which feed a Reconnecting card names (`reconnectingFeedFor(host)`, Step 8b). */
  reconnectingFeed: ReconnectingFeed;
}

export interface SportDesign {
  id: "default";
  sports: readonly SportKey[];
  Component: (p: { frame: OverlayFrame }) => ReactNode;
  /** The kinds this design draws; the core stages only these (N6, T3). */
  draws: readonly OnAirItem["kind"][];
  /** A permutation of BREAK_ITEM_KINDS (`design-contract.test.tsx`). */
  breakOrder: readonly BreakItemKind[];
  overCard: { holdMs: number; beats: 1 | 2 };
  /** The box scene and match cards keep clear: the core's `cardRegionFor` input. */
  sceneCardSafeArea: CanvasBox;
  /** Where each sponsor look draws; the banner slot also hosts the core's scene carousel. */
  sponsorSlots: Readonly<Record<SponsorStyle, CanvasBox>>;
  /** T4 (R10): where the title sponsor's "presented by" lockup draws. It stays up while a break card airs, so it keeps
   *  clear of every sponsor slot and of the core's watermark (`sponsor-slots.test.ts`). */
  lockupBox: CanvasBox;
}
