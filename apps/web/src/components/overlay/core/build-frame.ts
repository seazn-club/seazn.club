// The core's ONE hand-off to a design (per-sport overlay plan T1): everything the stage body computed, folded into the
// `OverlayFrame` a design draws from. PURE — no React, no clock, no fetch — so what a design is handed is a function of
// these inputs alone.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayModel, OverlayMsg } from "@/lib/overlay-model";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { SponsorPlan } from "@/lib/sponsor-plan";
import { momentIdOf, type Phase } from "../moment-queue";
import type { SceneDecision } from "../overlay-scene";
import type { OnAirItem, OverlayFrame } from "../designs/types";
import type { OverlayHost } from "../live/overlay-live-transport";
import { reconnectingFeedFor } from "./phase";

export interface FrameInputs {
  sportKey: string;
  /** The host the page runs on: which feed a Reconnecting card names (Step 8b). */
  host: OverlayHost;
  live: OverlayLiveData;
  model: OverlayModel;
  tick: [boolean, boolean];
  /** `sceneFor(...)`, before the region check. */
  decision: SceneDecision;
  /** The core's call: a card is named AND there is a region beside the design's box to lay it out in. */
  showMatchCard: boolean;
  /** The queue's current item (or the gallery's pinned one) and its phase. */
  moment: OverlayMoment | null;
  phase: Phase;
  /** The plan a sponsor moment's card is looked up in. */
  sponsorPlan: SponsorPlan;
  matchElapsed: string | null;
  reducedMotion: boolean;
  msg: OverlayMsg;
}

/**
 * The item on air, by the moment's graphic. A sponsor moment draws its card — the plan's, by id; a card missing from
 * the plan (an out-fold after the plan dropped it) or a sponsor moment without its look draws NOTHING rather than a
 * blank box. An end-of-over graphic without its payload falls back to the slab, as the stage always drew it.
 */
export function onAirOf(moment: OverlayMoment | null, plan: SponsorPlan): OnAirItem | null {
  if (moment === null) return null;
  if (moment.graphic === "toss") return { kind: "toss", moment };
  if (moment.graphic === "sponsor") {
    const look = moment.sponsor;
    if (look === undefined) return null;
    const card = plan?.cards.find((c) => c.id === look.cardId);
    return card === undefined ? null : { kind: "sponsor", momentId: momentIdOf(moment), card, style: look.style };
  }
  if (moment.graphic === "endOfOver" && moment.endOfOver) return { kind: "over-card", moment };
  return { kind: "moment", moment };
}

export function buildFrame(i: FrameInputs): OverlayFrame {
  return {
    sportKey: i.sportKey,
    live: i.live,
    model: i.model,
    tick: i.tick,
    // A design draws the match card iff `scene.card` is set, so the region check is folded in HERE, once.
    scene: i.showMatchCard ? i.decision : { ...i.decision, card: null },
    onAir: onAirOf(i.moment, i.sponsorPlan),
    phase: i.phase,
    // T4 fills both (plan :2267).
    matchTag: { text: "", visible: false },
    titleSponsor: null,
    matchElapsed: i.matchElapsed,
    reducedMotion: i.reducedMotion,
    msg: i.msg,
    reconnectingFeed: reconnectingFeedFor(i.host),
  };
}
