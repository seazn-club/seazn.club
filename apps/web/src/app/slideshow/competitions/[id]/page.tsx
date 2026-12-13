export const dynamic = "force-dynamic";
// Competition-wide noticeboard (the signed-in screen): the hall TV channel (every division's tables, up next, brackets and results in
// turn, a match on court between them) for the organiser's own competition. Hall TV slideshow, Task 8: `ChannelScreen` replaces the old
// board. The read is `signedInChannel` (the caller's organisation, every division that is not archived, English words, round codes,
// the sponsor strip, a paid organisation's brand colour); this page only adds the screen's addresses and its refresh.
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

export default async function CompetitionSlideshowPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { auth, org } = await requireResourcePageAuth("competition", id);
  // Scoped to THIS competition: `id` is the competition id, and `realtime` is one of the keys an Event Pass lifts out of the community
  // matrix. Resolved org-wide it never saw the pass, so the board a community org paid to make live stayed static (Phase 2 pass-scoping).
  const [competition, data, realtime] = await Promise.all([
    getCompetition(auth, id),
    signedInChannel(auth, { competitionId: id }),
    hasFeature(auth.orgId, "realtime", id),
  ]);
  // R10e u1: the organiser board keeps the English it always showed (which locale it should speak is not settled by that round).
  const words = channelWords(DEFAULT_LOCALE);
  const competitionHref = routes.competition(org.slug, competition.slug);
  return (
    <ChannelScreen
      data={data}
      // Push where the organisation has it, with a slow safety read behind it; otherwise 5 s while a match is in play, 10 s idle.
      feed={{ kind: "page", realtime, liveMs: PAGE_LIVE_MS, idleMs: PAGE_IDLE_MS, safetyMs: SAFETY_READ_MS }}
      words={words}
      tvLabels={tvLabelsFrom(await getDictionary(DEFAULT_LOCALE, "public"))}
      clockLocale={words.clockLocale}
      chrome={words.kiosk}
      // C1: a phone gets the same "made for a TV" card as the public kiosk. Its Open the live page goes where the back link goes:
      // this competition's console page, which the viewer can always open.
      backHref={competitionHref}
      liveHref={competitionHref}
      // The organiser's own screen counts the match's time on the server's own clock.
      matchTime
    />
  );
}
