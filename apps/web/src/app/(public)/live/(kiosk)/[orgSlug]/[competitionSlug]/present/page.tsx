export const revalidate = 30;
// Public presentation mode — competition (v13/PROMPT-64): the hall TV channel (tables, up next, results and brackets of every
// division in turn, a match on court between them) on one no-login kiosk URL. Public read models only; private competitions 404.
// Hall TV slideshow, Task 8: the channel's own screen (`ChannelScreen`) replaces the old board; this address keeps its cached
// 45 s refresh, shows no running time and carries no sponsors (the public read has none to give).
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getPublicCompetition } from "@/server/public-site/data";
import { sharedRenameTarget } from "@/server/slug-resolve";
import { channelWords } from "@/server/slideshow-labels";
import { publicChannel } from "@/server/tv/channel/view";
import { ChannelScreen } from "@/components/tv/channel/channel-screen";
import { PUBLIC_REFRESH_MS, SAFETY_READ_MS } from "@/components/tv/channel/channel-clock";
import { tvLabelsFrom } from "@/components/tv/core/tv-labels";
import { kioskHubHref } from "@/components/public-site/kiosk-phone-card-logic";
import { toLocale } from "@/lib/i18n-constants";
import { getDictionary, t } from "@/lib/i18n";
import { routes } from "@/lib/routes";

// Every field a page's metadata leaves out is INHERITED from the root layout,
// whose title and description are English (`app/layout.tsx`), so this page
// sets both in the org's language (Task 16 review, I2).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ orgSlug: string; competitionSlug: string }>;
}): Promise<Metadata> {
  const robots = { index: false };
  const { orgSlug, competitionSlug } = await params;
  const shell = await getPublicCompetition(orgSlug, competitionSlug);
  if (!shell) return { robots };
  const dict = await getDictionary(toLocale(shell.org.default_locale), "public");
  return {
    title: t(dict, "kiosk.metaTitle", { name: shell.competition.name }),
    description: t(dict, "landing.metaDescription", {
      competition: shell.competition.name,
      org: shell.org.name,
    }),
    robots,
  };
}

export default async function PresentCompetitionPage({
  params,
}: {
  params: Promise<{ orgSlug: string; competitionSlug: string }>;
}) {
  const { orgSlug, competitionSlug } = await params;
  // One read answers the gate and the screen: null is what `getPublicCompetition` says for an unknown or private competition.
  const data = await publicChannel({ orgSlug, competitionSlug });
  if (data === null) {
    // K fix round, F2 + F3: a kiosk URL gets printed on a poster and stuck to a
    // wall, so it has to survive a rename that the hub link already survives.
    // The whole path is passed, not just the org slug — `sharedRenameTarget`
    // walks org then competition and answers at the same depth, so a renamed
    // org keeps `/{comp}` instead of collapsing to the org hub (that collapse
    // IS F2, and it happened because the layout above had no other param to
    // give). Its answer is the CHROME path, so the board's own `/present` goes
    // back on. Null means nothing in the rename history and a 404 is honest.
    // A renamed PRIVATE competition now 308s where it used to 404 — this reads
    // the base tables while `public_competitions_v` (V397) filters visibility.
    // Deliberately CONSISTENT with the chrome page, which already answers that
    // way on main; a follow-up is owed covering BOTH surfaces at once.
    const renamed = await sharedRenameTarget(orgSlug, competitionSlug);
    if (renamed) permanentRedirect(`${renamed}/present`);
    notFound();
  }
  // R10e u1: the screen's own strings (the phone card's too) in the org's locale, the one every division deck is built in.
  const words = channelWords(data.locale);
  return (
    <ChannelScreen
      data={data}
      // The public kiosk polls the cached page (no push, no `divisionIds`): the old board's own cadence, 45 s.
      feed={{ kind: "page", realtime: false, liveMs: PUBLIC_REFRESH_MS, idleMs: PUBLIC_REFRESH_MS, safetyMs: SAFETY_READ_MS }}
      words={words}
      tvLabels={tvLabelsFrom(await getDictionary(data.locale, "public"))}
      clockLocale={words.clockLocale}
      chrome={words.kiosk}
      backHref={routes.publicHub(orgSlug, competitionSlug)}
      // The public screen shows no running time or sport clock: the cached page cannot keep one honest.
      matchTime={false}
      // C1 (OWNER RULING 2026-09-15): a phone gets a "made for a TV" card whose
      // Open the live page goes to the competition's hub.
      liveHref={kioskHubHref(orgSlug, competitionSlug)}
    />
  );
}
