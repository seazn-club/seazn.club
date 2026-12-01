// The moment a gallery CARD cell pins (per-sport overlay T8). PURE and client-safe: the gallery grid (a client component)
// and the snapshot test both ask it, so the cell and the test raise the card the same way.
//
// Each card is raised by the producer the stage itself calls (`stageIncoming`, lib/overlay-incoming.ts) — never a moment
// typed here — over the sample's snapshot and a mount baseline of "nothing seen yet", so the card is the first one a page
// opened on that state would air. A producer that raises nothing returns null and the caller refuses by name: a blank
// cell would read as a design defect.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { BATTER_CARD_BASELINE_NONE, batterCardMoment, inningsCardMoment } from "@/lib/overlay-cricket-cards";
import { CLOSED_OVER_BASELINE_NONE, endOfOverMoment } from "@/lib/overlay-end-of-over";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { tossMoment } from "@/lib/overlay-openers";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { CardSample } from "./gallery-matrix";

export interface CardMomentInput {
  msg: OverlayMsg;
  /** [home, away] — the names the toss card's winner is read from (the stage passes `model.sides[i].name`). */
  sideNames: readonly [string, string];
  /** The design's over-card beat (`SportDesign.overCard`): the first beat is the card. */
  overCard: { holdMs: number; beats: 1 | 2 };
}

export function galleryCardMoment(sample: CardSample, snapshot: OverlayLiveData, i: CardMomentInput): OverlayMoment | null {
  switch (sample.kind) {
    case "over-card":
      return (
        endOfOverMoment({ closed: snapshot.lastClosedOver, since: CLOSED_OVER_BASELINE_NONE, msg: i.msg, ...i.overCard })?.[0] ?? null
      );
    case "batter-card":
      return batterCardMoment({ live: snapshot.cricketLive, baseline: BATTER_CARD_BASELINE_NONE, msg: i.msg });
    case "innings-card":
      return inningsCardMoment({ brk: snapshot.cricketInningsBreak, baselineSeq: 0, atMount: null, msg: i.msg });
    case "toss":
      return tossMoment({ toss: snapshot.cricketToss, sideNames: i.sideNames, scoringStarted: snapshot.scoringStarted === true, msg: i.msg });
  }
}
