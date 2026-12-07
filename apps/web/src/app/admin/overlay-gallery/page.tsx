import { requireStaff } from "@/lib/admin";
import { getDictionary } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { msgFor } from "@/lib/messages-i18n";
import type { MessageKey } from "@/lib/messages";
import { overlayStartLabel } from "@/lib/overlay-model";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { designFor } from "@/components/overlay/designs";
import { galleryCells } from "@/components/overlay/gallery-matrix";
import {
  GALLERY_SIDES,
  GALLERY_SLATE_META,
  galleryCardSnapshots,
  galleryResultVariants,
  galleryStateSnapshots,
  gallerySnapshots,
} from "@/server/overlay/gallery-snapshots";
import { OverlayGallery, type GalleryFrame } from "./overlay-gallery";
import {
  resolveGallerySports,
  parseGalleryStress,
  parseStressClock,
  parseStressElapsed,
  stressFootballClock,
  stressMatchStart,
  stressSides,
  stressTemplates,
} from "./gallery-stress";

export const dynamic = "force-dynamic";

/** Spec 2026-10-15 §4.5: the three frames a broadcast is watched at, as rendered preview widths. */
const FRAMES: Readonly<Record<GalleryFrame, number>> = { full: 960, "844": 844, "390": 390 };

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

/** The request's sample data, anchored at the request's own instant (a live clock reads the event times). A plain
 *  function, not the component body: the wall clock is read once per request, outside render. */
function galleryData() {
  const now = Date.now();
  return {
    now,
    snapshots: gallerySnapshots(now),
    cardSnapshots: galleryCardSnapshots(now),
    stateSnapshots: galleryStateSnapshots(now),
    variants: galleryResultVariants(now),
    startIso: new Date(now + 90 * 60_000).toISOString(),
  };
}

/**
 * The staff overlay gallery (R2007; spec 2026-10-15 §4.8) — a sport's (every sport's, with `?sport=all`) design × scene × state, plus every moment
 * sample and every Result-card variant, each drawn through the SAME preview render the organiser's picker uses
 * (`OverlayPreview`). Staff-only — the page asks itself, because a Next layout does not gate its segments — and
 * desktop-only (the `/admin` exemption, owner 2026-09-28).
 *
 * The cells are `galleryCells(designFor, …)`, the gallery's ONE cell source: a design added to the table appears here,
 * and in every e2e sweep over this page, with no edit to this file.
 */
export default async function AdminOverlayGalleryPage({
  searchParams,
}: {
  searchParams: Promise<{
    sport?: string | string[];
    frame?: string | string[];
    // The stress mode (`gallery-stress.ts`; owner ruling 1, 2026-10-19): gallery check 4c's real-producer sweep.
    decided?: string | string[];
    name?: string | string[];
    away?: string | string[];
    code?: string | string[];
    clock?: string | string[];
    elapsed?: string | string[];
  }>;
}) {
  await requireStaff();
  const query = await searchParams;
  // One sport (a header chip's link), a comma list (gallery check 4c's sweeps: only the sports they read), `all` (every sport), or
  // none known: the default sport (owner, 2026-12-07 — the whole page is a heavy load, so it is opt-in).
  const sports = resolveGallerySports(one(query.sport), OVERLAY_SPORT_KEYS);
  const sport = sports !== null && sports.length === 1 ? sports[0]! : null;
  const requestedFrame = one(query.frame);
  const frame: GalleryFrame =
    requestedFrame !== undefined && Object.hasOwn(FRAMES, requestedFrame) ? (requestedFrame as GalleryFrame) : "full";

  const locale = await resolveLocale();
  const uiDict = (await getDictionary(locale, "ui")) as Record<string, string>;
  const publicDict = (await getDictionary(locale, "public")) as Record<string, string>;

  const stress = parseGalleryStress(
    { decided: one(query.decided), name: one(query.name), away: one(query.away), code: one(query.code) },
    uiDict,
  );
  const templates = decidedOutcomeTemplates((k, v) => msgFor(locale, k, v));

  const { now, snapshots: sampled, cardSnapshots, stateSnapshots, variants, startIso } = galleryData();
  // S2-5 ruling 110: `?clock=` holds football's live sample at a match-time reading (`gallery-stress.ts`).
  // R25 (T1 Step 9a): `?elapsed=` starts every sample that long ago, so the bug header's match timer has a reading.
  const snapshots = stressMatchStart(stressFootballClock(sampled, parseStressClock(one(query.clock)), now), parseStressElapsed(one(query.elapsed)), now);
  const variantSnapshots: Record<string, OverlayLiveData> = Object.fromEntries(
    variants.map(({ variant, snapshot }) => [`${variant.status}:${variant.sportKey}`, snapshot]),
  );
  const cells = galleryCells(
    designFor,
    variants.map((v) => v.variant),
  ).filter((cell) => sports === null || sports.includes(cell.sportKey));

  return (
    <OverlayGallery
      cells={cells}
      snapshots={snapshots}
      cardSnapshots={cardSnapshots}
      stateSnapshots={stateSnapshots}
      variantSnapshots={variantSnapshots}
      sides={stressSides([{ ...GALLERY_SIDES[0] }, { ...GALLERY_SIDES[1] }], stress)}
      slateMeta={{ ...GALLERY_SLATE_META }}
      // A start 90 minutes out, in the reader's locale: what the warming card shows a club before kick-off.
      startLabel={overlayStartLabel(startIso, locale, "UTC")}
      publicDict={publicDict}
      uiDict={uiDict}
      decidedTemplates={stress.decided === null ? templates : stressTemplates(templates, msgFor(locale, stress.decided as MessageKey))}
      sport={sport}
      frame={frame}
      frameWidth={FRAMES[frame]}
    />
  );
}
