// The "Get it on Google Play" badge for the Seazn Sports Mobile App (spec 2026-11-25 §4). The art is Google's own, one
// file per locale in public/badges, served as shipped: never cropped, redrawn or run through the image optimiser.
import Image from "next/image";
import { PLAY_STORE_URL } from "@/lib/app-store";
import { getDictionary, t } from "@/lib/i18n";
import { toLocale } from "@/lib/i18n-constants";
import { BADGE_HEIGHT, boxAt, canvasAt } from "@/lib/play-badge-size";

/** The badge art for `lang`; English for any locale the site does not have. */
export function playBadgeSrc(lang: string): string {
  return `/badges/google-play-${toLocale(lang)}.png`;
}

export async function PlayBadge({ lang, size = "md" }: { lang: string; size?: keyof typeof BADGE_HEIGHT }) {
  const locale = toLocale(lang);
  const d = await getDictionary(locale, "marketing");
  const art = canvasAt(locale, BADGE_HEIGHT[size]);
  return (
    <a
      href={PLAY_STORE_URL}
      data-testid="play-badge"
      style={boxAt(BADGE_HEIGHT[size])}
      className="inline-flex max-w-full shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--mk-lime)]"
    >
      <Image
        src={playBadgeSrc(locale)}
        alt={t(d, "app.playBadge.alt")}
        width={art.width}
        height={art.height}
        unoptimized
        // Only seen while the image is missing: the alt text, readable on the night ground.
        className="text-xs text-[var(--mk-cream)]"
      />
    </a>
  );
}
