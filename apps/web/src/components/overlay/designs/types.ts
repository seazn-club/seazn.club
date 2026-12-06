// The per-sport overlay seam (per-sport overlay plan T1; spec 2026-11-29 §1). The core decides everything — transport,
// scene, the one item on air, its phase — and hands a design ONE `OverlayFrame`; a design only draws it, in the boxes it
// declares. Designs import nothing the frame does not carry (R50, `designs/__tests__/import-boundary.test.ts` and the
// ESLint block for this folder): a design that needs more asks the core for a FRAME field, never for an import.
//
// NOT a `"use client"` module: the server gallery page and the server-side resolvers read a design's declared boxes,
// and those are plain data.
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
export const BREAK_ITEM_KINDS = ["over-card", "innings-card", "break-card", "sponsor"] as const;
export type BreakItemKind = (typeof BREAK_ITEM_KINDS)[number];

/** The ONE item on air, as the core resolved it. A sponsor carries its card, already looked up in the plan: a card the
 *  plan no longer holds never reaches a design (the core draws nothing rather than a blank box). */
export type OnAirItem =
  | { kind: "moment"; moment: OverlayMoment } // any sport's slab: FOUR, SIX, OUT, goal…
  | { kind: "toss"; moment: OverlayMoment }
  | { kind: "batter-card"; moment: OverlayMoment } // T3/T5
  | { kind: "over-card"; moment: OverlayMoment } // moment.endOfOver
  | { kind: "innings-card"; moment: OverlayMoment } // T3/T5
  | { kind: "break-card"; moment: OverlayMoment } // groups 1-2 (G1): a period, half-time, set or game break's card — `moment.breakCard`
  | { kind: "sponsor"; momentId: string; card: SponsorCard; style: SponsorStyle };

/** Which way a design's clock cell counts (groups 1-2 G1, P6): `up` is elapsed time in the period — football, hockey and
 *  every sport the cell has always read — `down` is the time REMAINING in it (ice hockey). No engine module declares one. */
export type ClockDirection = "up" | "down";

/** Where the match clock stands: the period it is in and the seconds into it, UNBOUNDED (a clock left running reads past the
 *  period's length — the label caps, the reading never does). The ONE ticking arithmetic every label derives from
 *  (`use-overlay-clock.ts`'s `clockReadingAt`). */
export type ClockReading = { period: string; elapsed: number };

/** The outcome producers a design lets the core stage (C14): MATCH WON (groups 1-2, G3) and DRAW (group 3, H1). */
export type OutcomeMoment = "matchWon" | "matchDrawn";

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
  /** The match clock (groups 1-2 G1): the reading the core's ONE timer took, and its label in this design's direction
   *  (`SportDesign.clock`) — `null` where there is no clock (before the first one is started, a status with none) or, for a
   *  countdown, no declared period length to count down from. The legacy bug and cricket read `model` instead. */
  clock: { label: string | null; reading: ClockReading | null };
  reducedMotion: boolean;
  msg: OverlayMsg;
}

export interface SportDesign {
  id: "default";
  sports: readonly SportKey[];
  Component: (p: { frame: OverlayFrame }) => ReactNode;
  /** The kinds this design draws; the core stages only these (N6, T3). */
  draws: readonly OnAirItem["kind"][];
  /** A permutation of BREAK_ITEM_KINDS (`design-contract.test.tsx`). */
  breakOrder: readonly BreakItemKind[];
  /** The engine break kinds this design airs a card for (groups 1-2 G1, §11.4): a subset of the sport's declared
   *  `naturalBreaks` (`break-mapping.test.ts` holds it to the engine). Every kind the engine declares and this leaves out
   *  is a named exception (`NO_CARD_BREAKS`), so a new engine kind fails there until a design decides. */
  breakCards: readonly string[];
  /** How the core spells `frame.clock.label`: `up` = elapsed, `down` = remaining in the period. */
  clock: ClockDirection;
  /** The outcome producers the core stages for this design (C14): the legacy bug and cricket declare none, so MATCH WON
   *  airs on neither; a group 1/2 design declares `["matchWon"]`. A design lists `"matchDrawn"` only once it draws the DRAW slab
   *  (group 3's switches, H6-H8): the producer is staged for no design that does not list it. */
  outcomeMoments: readonly OutcomeMoment[];
  overCard: { holdMs: number; beats: 1 | 2 };
  /** The box scene and match cards keep clear: the core's `cardRegionFor` input. */
  sceneCardSafeArea: CanvasBox;
  /** Where each sponsor look draws; the banner slot also hosts the core's scene carousel. */
  sponsorSlots: Readonly<Record<SponsorStyle, CanvasBox>>;
  /** T4 (R10): where the title sponsor's "presented by" lockup draws. It stays up while a break card airs, so it keeps
   *  clear of every sponsor slot and of the core's watermark (`sponsor-slots.test.ts`). */
  lockupBox: CanvasBox;
  /** Opt-in (default false): the lockup lies wholly INSIDE `sceneCardSafeArea` instead of floating clear of it or docking on its
   *  top edge. The clock-and-goal design's lockup hangs under its bug and is part of the band the design reserves, so only it says
   *  true; `sponsor-slots.test.ts` gives the looser "inside" rule to designs that declare it and to no other. */
  lockupInsideSafeArea?: boolean;
  /** G10 review I-1/I-2: every OTHER box the design airs an item into — the slot a slab slides out of, the toss card, the break /
   *  over / batter / innings cards, the match tag, the state column — besides the panel, the lockup and `sponsorSlots`. The core's
   *  stale marker (`staleMarkerBoxFor`) keeps clear of all of them, so a Reconnecting score never covers an item on air; the
   *  `stale-marker-bands.test.ts` sweep holds each declared box to the stylesheet's own value. */
  airBands: readonly CanvasBox[];
}
