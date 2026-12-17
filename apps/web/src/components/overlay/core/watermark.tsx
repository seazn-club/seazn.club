// R14 (owner 2026-11-29, "agree"): the ONE Seazn mark on the picture — a faint Seazn Sports logo, top-right, drawn by
// the core on every design and every scene. It replaced the bottom-right "Powered by" badge. R24 (owner 2026-11-29):
// at 65 % opacity. The file and `LOGO_WATERMARK_OPACITY` live in `@/lib/seazn-logo`, shared with the hall TV screens.
//
// No link (a broadcast cannot be clicked) and no panel: the logo alone, with a soft shadow so it reads over bright
// video. It sits below every card (`.ovl-watermark`, z-index 1, drawn before the design): a scene card that carries
// its own Seazn logo covers it.
import { LOGO_WATERMARK_OPACITY, SEAZN_LOGO_NIGHT } from "@/lib/seazn-logo";
import type { CanvasBox } from "../canvas-geometry";

export { LOGO_WATERMARK_OPACITY };

/** The logo's box (`public/brand/seazn-logo-night-tight.png` is 694 × 156): the old badge's 30 px high, 130 wide. 130 is the width the
 *  designs' clearances are declared against (the "1920 − 48 − 130 − 24" in each), so the box is kept; the file is a little wider than
 *  that (4.45 : 1 against 4.33 : 1), so it is drawn `object-fit: contain` — undistorted, 29.2 px high — and not stretched to fill it. */
const LOGO_HEIGHT = 30;
const LOGO_WIDTH = 130;

/**
 * R14's placement, top-right: its right edge 48 px in from the canvas's, its top 36 px down (the pinned "core
 * watermark top-right 48/36"). 36 + 30 = 66 keeps it wholly inside the canvas's top inset (`CARD_INSET.top`, 72), which
 * no card region reaches; every design keeps clear of it (`watermark.test.tsx` holds both to the declarations).
 */
export const WATERMARK_BOX: CanvasBox = { x: 1920 - 48 - LOGO_WIDTH, y: 36, width: LOGO_WIDTH, height: LOGO_HEIGHT };

/** R62 (owner 2026-11-30): every word the overlay draws comes from the dictionary — the logo's text alternative
 *  (`overlay.watermark.alt`, the product's name in every locale) is handed in, never typed here. */
export function OverlayWatermark(props: { alt: string }): React.ReactElement {
  return (
    // A plain <img>: the overlay is a 1920×1080 canvas scaled as a whole, so `next/image`'s responsive sizes have
    // nothing to choose between, and the logo must paint on the first frame of a broadcast.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      data-testid="ovl-watermark"
      className="ovl-watermark"
      src={SEAZN_LOGO_NIGHT.src}
      alt={props.alt}
      width={WATERMARK_BOX.width}
      height={WATERMARK_BOX.height}
      style={{
        left: `${WATERMARK_BOX.x}px`,
        top: `${WATERMARK_BOX.y}px`,
        width: `${WATERMARK_BOX.width}px`,
        height: `${WATERMARK_BOX.height}px`,
        objectFit: "contain",
        opacity: LOGO_WATERMARK_OPACITY,
      }}
    />
  );
}
