// G10 F2 (capture finding 2, owner 2026-12-03 "all 3 in this PR"): the stale marker.
//
// The finding: on the phone's overlay the Reconnecting scene drew the large centred match card ("<team> VS <team>" … "Live
// score reconnecting…") over the middle of the picture while the VIDEO was still live — in a broadcast layer that covers the
// play. R63 already names the case (phone / browser hosts: video live, SCORE stale): the viewer's picture is fine, only the
// number is old. So on those hosts the core draws no card; the design keeps drawing the last known score, and the core adds this
// one small line beside it — the SAME words the card carried ("Live score reconnecting…", `overlay.scene.reconnecting.scoreLine`,
// four locales, no new copy). The compositor (camera / stream lost, `reconnectingFeed` "camera") is unchanged: its solid plate
// has no play to cover, and its card says "Live stream reconnecting…".
//
// PURE: the decision (`staleScoreDecision`, `core/phase.ts`) and the box (`staleMarkerBoxFor`, `canvas-geometry.ts`) are
// functions of their inputs; this only draws them. Z-order is the watermark's neighbour — above the scene backdrop, never a hit
// target — and it is drawn AFTER the design, so a panel's own layers never hide it.
import type { CanvasBox } from "../canvas-geometry";
import type { SportDesign } from "../designs/types";
import { WATERMARK_BOX } from "./watermark";

/** Every box the marker keeps clear of for `design`: the panel, the lockup, the three sponsor slots (the scene carousel draws in the
 *  banner's), the design's own `airBands` (slab / toss / card slots) and the core's watermark. */
export function staleMarkerBandsOf(design: SportDesign): readonly CanvasBox[] {
  return [design.sceneCardSafeArea, design.lockupBox, ...Object.values(design.sponsorSlots), ...design.airBands, WATERMARK_BOX];
}

export function OverlayStaleMarker(props: { box: CanvasBox; text: string }): React.ReactElement {
  const { box, text } = props;
  return (
    <div
      data-testid="ovl-stale"
      data-stale="score"
      role="status"
      className="ovl-stale"
      style={{ left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` }}
    >
      <span className="ovl-stale-dot" aria-hidden="true" />
      <span className="ovl-stale-line">{text}</span>
    </div>
  );
}
