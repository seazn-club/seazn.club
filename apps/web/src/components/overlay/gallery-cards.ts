// The moment a gallery CARD cell pins (per-sport overlay T8). PURE and client-safe: the gallery grid (a client component)
// and the snapshot test both ask it, so the cell and the test raise the card the same way.
//
// Each card is raised by the producer `stageIncoming` (lib/overlay-incoming.ts) calls — never a moment typed here — but the
// cells do NOT go through `stageIncoming`: they call the producers directly, with a "nothing seen yet" baseline
// (`CLOSED_OVER_BASELINE_NONE`, `BATTER_CARD_BASELINE_NONE`, `baselineSeq` 0, `atMount` null), and the pinned moment goes
// straight to the design (`OverlayStage`'s `pinnedMoment`). So a cell is the card a page that was ALREADY OPEN when the
// event happened airs. A page that mounted INTO this state would air no over, batter or innings card: its mount baselines
// (`momentBaseline`, `closedOverBaseline`, `batterBaseline`, `inningsBreaksAtMount`) are exactly what drops them. Only the
// toss is unbaselined (it shows on a page mounted before the first ball). `stageIncoming`'s other gates — the design's
// `draws`, no toss under a match card, the delay — are not applied here either; the matrix applies `draws` itself. A
// producer that raises nothing returns null and the caller refuses by name: a blank cell would read as a design defect.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { breakCardMoment } from "@/lib/overlay-break-card";
import { BATTER_CARD_BASELINE_NONE, batterCardMoment, inningsCardMoment } from "@/lib/overlay-cricket-cards";
import { CLOSED_OVER_BASELINE_NONE, endOfOverMoment } from "@/lib/overlay-end-of-over";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { tossMoment } from "@/lib/overlay-openers";
import { overlayTossOf } from "@/lib/overlay-toss";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { CardSample } from "./gallery-matrix";

export interface CardMomentInput {
  msg: OverlayMsg;
  /** [home, away] — the names the toss card's winner is read from (the stage passes `model.sides[i].name`). */
  sideNames: readonly [string, string];
  /** The design's over-card beat (`SportDesign.overCard`): the first beat is the card. */
  overCard: { holdMs: number; beats: 1 | 2 };
  /** The design's carded break kinds (`SportDesign.breakCards`): the break card's producer raises only these. */
  breakCards: readonly string[];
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
    case "break-card": {
      // A sample that names its break kind (groups 1-2 G7) is the card of THAT kind at the match's LAST whistle — the scenario's own ledger ends
      // on it; one that names none keeps the first carded break the window holds (a cell is one card).
      if (sample.breakKind !== undefined) {
        return breakCardMoment({ recent: snapshot.recent, baselineSeq: 0, breakCards: i.breakCards.filter((k) => k === sample.breakKind), msg: i.msg }).at(-1) ?? null;
      }
      return breakCardMoment({ recent: snapshot.recent, baselineSeq: 0, breakCards: i.breakCards, msg: i.msg })[0] ?? null;
    }
    case "toss":
      return tossMoment({ toss: overlayTossOf(snapshot), sideNames: i.sideNames, scoringStarted: snapshot.scoringStarted === true, msg: i.msg });
  }
}
