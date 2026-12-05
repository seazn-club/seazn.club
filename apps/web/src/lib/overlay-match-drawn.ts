// STUB (red commit): the producer returns null; replaced in the next commit once the H1 rows are watched failing.
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";
import type { DecisionFacts } from "@/lib/overlay-match-won";

export function matchDrawnMoment(_a: { live: DecisionFacts; baselineSeq: number; departed: boolean; msg: OverlayMsg }): OverlayMoment | null {
  return null;
}
