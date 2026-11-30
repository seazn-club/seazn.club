// R4 S7: a sponsor slot's box, as the inline custom properties `.ovl-sponsor-slot` reads, plus the fold duration the
// card's slide shares with the slab's (`moment-timing.ts`). Moved out of the stage body (per-sport overlay T1) because
// two drawers read it: the core's scene carousel and a design's break card — and a design may not import the core (R50).
import type { CSSProperties } from "react";
import type { CanvasBox } from "./canvas-geometry";
import { OVERLAY_MOMENT_FOLD_MS } from "./moment-timing";

export function sponsorSlotVars(box: CanvasBox): CSSProperties {
  const px = (n: number) => `${n}px`;
  return {
    "--ovl-sponsor-x": px(box.x),
    "--ovl-sponsor-y": px(box.y),
    "--ovl-sponsor-w": px(box.width),
    "--ovl-sponsor-h": px(box.height),
    "--ovl-slab-fold": `${OVERLAY_MOMENT_FOLD_MS}ms`,
  } as CSSProperties;
}
