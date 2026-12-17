// The Seazn Sports logo as it is drawn over a picture: ONE authority for the file, its own proportions and the watermark's opacity.
// The stream overlay's watermark (`components/overlay/core/watermark.tsx`, R14 + R24, owner 2026-11-29) and the hall TV screens'
// mark (`components/tv/designs/shared/seazn-mark.tsx`, owner 2026-12-07) both read it. It lives here, in neither tree, because a TV
// design may not import the overlay core.

/** The night file (for a dark picture), at its own pixel size. */
export const SEAZN_LOGO_NIGHT = { src: "/brand/seazn-logo-night-tight.png", width: 694, height: 156 } as const;

/** R24: the watermark's opacity. Nothing else reads a literal. */
export const LOGO_WATERMARK_OPACITY = 0.65;
