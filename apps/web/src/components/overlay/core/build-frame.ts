// The core's ONE hand-off to a design (per-sport overlay plan T1): everything the stage body computed, folded into the
// `OverlayFrame` a design draws from. PURE — no React, no clock, no fetch — so what a design is handed is a function of
// these inputs alone.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayModel, OverlayMsg } from "@/lib/overlay-model";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { StageFaces } from "@/lib/overlay-incoming";
import { titleSponsorOf } from "@/lib/sponsor-plan";
import type { Phase } from "../moment-queue";
import type { SceneDecision } from "../overlay-scene";
import type { OverlayFrame } from "../designs/types";
import type { OverlayHost } from "../live/overlay-live-transport";
import { reconnectingFeedFor } from "./phase";
import { onAirOf } from "./on-air";
import { matchTagText, matchTagVisible } from "./match-tag";

export { onAirOf };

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
  /** Round 12 (r9-I1): the last good data per source (`nextFaces`). A sponsor's card is looked up in `faces.plan`, never
   *  in the current read's plan, so a card kept across a plan fallback is still drawn. */
  faces: StageFaces;
  /** The match tag's label (R9): the slate's competition / stage. */
  slateMeta: { competition?: string; stage?: string } | null;
  /** The page's age, for the tag's on-load showing (`MATCH_TAG_ON_LOAD_MS`). */
  sinceMountMs: number;
  matchElapsed: string | null;
  /** The core's ONE clock tick (`useOverlayClockReading`): the reading and the label in the design's direction. */
  clock: OverlayFrame["clock"];
  reducedMotion: boolean;
  msg: OverlayMsg;
}

export function buildFrame(i: FrameInputs): OverlayFrame {
  const onAir = onAirOf(i.moment, i.faces.plan);
  return {
    sportKey: i.sportKey,
    live: i.live,
    model: i.model,
    tick: i.tick,
    // A design draws the match card iff `scene.card` is set, so the region check is folded in HERE, once.
    scene: i.showMatchCard ? i.decision : { ...i.decision, card: null },
    onAir,
    phase: i.phase,
    matchTag: {
      text: matchTagText(i.slateMeta, [i.model.sides[0].short, i.model.sides[1].short]),
      visible: matchTagVisible({ onAir, sinceMountMs: i.sinceMountMs }),
    },
    // T4 (R10; round 12, r9-I1): the title lockup reads the LAST GOOD plan, so a read whose plan fell back keeps it up.
    titleSponsor: titleSponsorOf(i.faces.plan),
    faces: i.faces,
    matchElapsed: i.matchElapsed,
    clock: i.clock,
    reducedMotion: i.reducedMotion,
    msg: i.msg,
    reconnectingFeed: reconnectingFeedFor(i.host),
  };
}
