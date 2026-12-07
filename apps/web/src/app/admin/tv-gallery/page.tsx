// `/admin/tv-gallery` (hall TV court screens, Task 11): the staff look at every TV design, one at a time. `?sport=` and `?state=`
// choose it, each held to its list (anything else is the default: generic, live); the sport list is the design table's own
// (`server/tv/gallery.ts`). Staff-only: the page asks itself, because a Next layout does not gate its segments.
import type { Metadata } from "next";
import { tvLabelsFrom } from "@/components/tv/core/tv-labels";
import { requireStaff } from "@/lib/admin";
import { getDictionary } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { parseTvGallery, tvGalleryFrame, tvGallerySports } from "@/server/tv/gallery";
import { TvGallery } from "./tv-gallery";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

const one = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);

export default async function AdminTvGalleryPage({
  searchParams,
}: {
  searchParams: Promise<{ sport?: string | string[]; state?: string | string[] }>;
}) {
  await requireStaff();
  const query = await searchParams;
  const { sport, state } = parseTvGallery({ sport: one(query.sport), state: one(query.state) });
  const locale = await resolveLocale();
  const [publicDict, uiDict] = await Promise.all([getDictionary(locale, "public"), getDictionary(locale, "ui")]);
  const frame = tvGalleryFrame({ sport, state, labels: tvLabelsFrom(publicDict), locale });
  return <TvGallery sports={tvGallerySports()} sport={sport} state={state} frame={frame} ui={uiDict as Record<string, string>} />;
}
