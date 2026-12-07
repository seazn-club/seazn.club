// How large Google's "Get it on Google Play" art is drawn, for the two places that draw it:
// components/marketing/play-badge.tsx and the /app fallback pages (lib/app-fallback-page.ts).
import type { Locale } from "@/lib/i18n-constants";

// All four files are a 646x250 canvas, but the badge does not fill it alike: the English one sits inside its own
// transparent margin, the other three run to the canvas's sides. `ART_HEIGHT` is the badge's own height in each file,
// so each file is drawn at the width that makes the badge people SEE one size. play-badge.test.tsx measures the files.
const CANVAS = { width: 646, height: 250 };
const ART_HEIGHT: Record<Locale, number> = { en: 168, es: 192, fr: 192, nl: 192 };
/** Height of the visible badge, in CSS pixels. Google's floor on screen is 40. */
export const BADGE_HEIGHT = { sm: 40, md: 48 } as const;

export const canvasAt = (lang: Locale, badgeHeight: number) => {
  const scale = badgeHeight / ART_HEIGHT[lang];
  return { width: Math.round(CANVAS.width * scale), height: Math.round(CANVAS.height * scale) };
};

// The link's own box, one for all four locales: the widest badge (es/fr/nl, whose art spans the canvas) with Google's
// clear space, a quarter of the badge's height, on every side. It keeps its room when the image does not load.
export const boxAt = (badgeHeight: number) => ({
  width: Math.ceil(badgeHeight * (CANVAS.width / ART_HEIGHT.fr + 0.5)),
  height: badgeHeight * 1.5,
});
