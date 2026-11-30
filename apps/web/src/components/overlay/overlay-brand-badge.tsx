// The corner brand badge (owner, 2026-11-17): "Powered by" + the Seazn Club logo, bottom-right on every design and
// every scene. Its match timer moved into the bug header (R25, per-sport overlay T1 Step 9a).
//
// Presentational. The box is the canvas geometry's (`BRAND_BADGE_BOX`), never a number typed here.
import type { OverlayMsg } from "@/lib/overlay-model";
import { BRAND_BADGE_BOX } from "./canvas-geometry";

/** The product's name: a proper noun, the same in every locale, and the logo's text alternative. */
const BRAND_NAME = "Seazn Club";

export function OverlayBrandBadge(props: { msg: OverlayMsg }): React.ReactElement {
  return (
    <div
      data-testid="ovl-badge"
      className="ovl-badge"
      style={{
        left: `${BRAND_BADGE_BOX.x}px`,
        top: `${BRAND_BADGE_BOX.y}px`,
        width: `${BRAND_BADGE_BOX.width}px`,
        height: `${BRAND_BADGE_BOX.height}px`,
      }}
    >
      <span className="ovl-badge-plate">
        <span className="ovl-badge-by">{props.msg("overlay.poweredBy")}</span>
        {/* A plain <img>: the overlay is a 1920×1080 canvas scaled as a whole, so `next/image`'s responsive sizes have
            nothing to choose between, and the logo must paint on the first frame of a broadcast. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="ovl-badge-logo" src="/brand/seazn-logo-night-tight.png" alt={BRAND_NAME} width={130} height={30} />
      </span>
    </div>
  );
}
