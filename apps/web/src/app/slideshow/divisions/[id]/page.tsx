export const dynamic = "force-dynamic";
// Per-division noticeboard (the signed-in screen): the hall TV channel for ONE division. Hall TV slideshow, Task 8: `ChannelScreen`
// replaces the old board. The read is `signedInChannel` with the division as its target (an archived division is still shown at its
// own address); this page only adds the screen's addresses and its refresh.
import { ChannelScreen } from "@/components/tv/channel/channel-screen";
import { PAGE_IDLE_MS, PAGE_LIVE_MS, SAFETY_READ_MS } from "@/components/tv/channel/channel-clock";
import { tvLabelsFrom } from "@/components/tv/core/tv-labels";
import { hasFeature } from "@/lib/entitlements";
import { getDictionary } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n-constants";
import { routes } from "@/lib/routes";
import { requireResourcePageAuth } from "@/server/page-auth";
import { channelWords } from "@/server/slideshow-labels";
import { signedInChannel } from "@/server/tv/channel/view";
import { getCompetition } from "@/server/usecases/competitions";
import { getDivision } from "@/server/usecases/divisions";

export default async function DivisionSlideshowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { auth, org } = await requireResourcePageAuth("division", id);
  const division = await getDivision(auth, id);
  // Scoped to the owning competition. `realtime` is an Event Pass key, and resolving it org-wide made the pass invisible: the board
  // stayed static on the very competition it was bought for (Phase 2 pass-scoping sweep).
  const [competition, data, realtime] = await Promise.all([
    getCompetition(auth, division.competition_id),
    signedInChannel(auth, { competitionId: division.competition_id, divisionId: id }),
    hasFeature(auth.orgId, "realtime", division.competition_id),
  ]);
  const words = channelWords(DEFAULT_LOCALE);
  // The division's console page, which the viewer can always open (a private competition's public hub would 404).
  const divisionHref = routes.division(org.slug, competition.slug, division.slug);
  return (
    <ChannelScreen
      data={data}
      feed={{ kind: "page", realtime, liveMs: PAGE_LIVE_MS, idleMs: PAGE_IDLE_MS, safetyMs: SAFETY_READ_MS }}
      words={words}
      tvLabels={tvLabelsFrom(await getDictionary(DEFAULT_LOCALE, "public"))}
      clockLocale={words.clockLocale}
      chrome={words.kiosk}
      backHref={divisionHref}
      liveHref={divisionHref}
      matchTime
    />
  );
}
