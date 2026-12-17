// The product's mark on a hall TV screen (owner 2026-12-07, "have a similar logo from overlay"): the stream overlay's Seazn Sports
// logo (`@/lib/seazn-logo`: the night file and the watermark's opacity), its text alternative the screen's brand word. Every TV
// screen is dark (every sport's board colour), so the night file reads on all of them. Its size and soft shadow are each sheet's
// own (`.tv-mark` in the board's, `.tv-wall-mark` in the wall's), in that screen's units. Hookless, like every design part.
import type { ReactElement } from "react";
import { LOGO_WATERMARK_OPACITY, SEAZN_LOGO_NIGHT } from "@/lib/seazn-logo";

export function SeaznMark({ alt, className }: { alt: string; className: "tv-mark" | "tv-wall-mark" }): ReactElement {
  return (
    // A plain <img>: a TV frame is a canvas scaled as a whole, so `next/image`'s responsive sizes have nothing to choose between.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={className}
      data-testid={className}
      src={SEAZN_LOGO_NIGHT.src}
      alt={alt}
      width={SEAZN_LOGO_NIGHT.width}
      height={SEAZN_LOGO_NIGHT.height}
      style={{ opacity: LOGO_WATERMARK_OPACITY }}
    />
  );
}
