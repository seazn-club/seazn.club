export const revalidate = 30;
// Public presentation mode — division (v13/PROMPT-64): a no-login, shareable
// kiosk URL an organiser points a venue screen at. The hall TV channel (`ChannelScreen`, Task 8) with decks built from the PUBLIC
// read models (consent and visibility enforced by the public_* views); a private competition 404s. It keeps its cached 45 s
// refresh, shows no running time and carries no sponsors.
import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getPublicDivision } from "@/server/public-site/data";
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

// Kiosk duplicate of the public division page — never indexed.
// Every field a page's metadata leaves out is INHERITED from the root layout,
// whose title and description are English (`app/layout.tsx`), so this page
// sets both in the org's language (Task 16 review, I2).
export async function generateMetadata({
  params,
}: {
  params: Promise<{ orgSlug: string; competitionSlug: string; divisionSlug: string }>;
}): Promise<Metadata> {
  const robots = { index: false };
  const { orgSlug, competitionSlug, divisionSlug } = await params;
  const data = await getPublicDivision(orgSlug, competitionSlug, divisionSlug);
  if (!data) return { robots };
  const dict = await getDictionary(toLocale(data.org.default_locale), "public");
  return {
    title: t(dict, "kiosk.metaTitle", { name: `${data.competition.name} · ${data.division.name}` }),
    description: t(dict, "division.metaDescription", {
      division: data.division.name,
      competition: data.competition.name,
    }),
    robots,
  };
}

export default async function PresentDivisionPage({
  params,
}: {
  params: Promise<{ orgSlug: string; competitionSlug: string; divisionSlug: string }>;
}) {
  const { orgSlug, competitionSlug, divisionSlug } = await params;
  // One read answers the gate and the screen: null is what `getPublicDivision` says for an unknown or private division.
  const data = await publicChannel({ orgSlug, competitionSlug, divisionSlug });
  if (data === null) {
    // K fix round, F2 + F3 — same rule as the competition board beside this
    // one, one level deeper: the full path goes in, so a renamed org keeps
    // `/{comp}/{div}` and a renamed competition keeps `/{div}`, and the
    // board's own `/present` goes back onto the chrome path that comes out.
    // Null means nothing in the rename history and a 404 is honest.
    const renamed = await sharedRenameTarget(orgSlug, competitionSlug, divisionSlug);
    if (renamed) permanentRedirect(`${renamed}/present`);
    notFound();
  }
  // R10e u1: the screen's own strings (the phone card's too) in the same locale as its slides.
  const words = channelWords(data.locale);
  return (
    <ChannelScreen
      data={data}
      // The public kiosk polls the cached page (no push): the old board's own cadence, 45 s.
      feed={{ kind: "page", realtime: false, liveMs: PUBLIC_REFRESH_MS, idleMs: PUBLIC_REFRESH_MS, safetyMs: SAFETY_READ_MS }}
      words={words}
      tvLabels={tvLabelsFrom(await getDictionary(data.locale, "public"))}
      clockLocale={words.clockLocale}
      chrome={words.kiosk}
      backHref={routes.publicHub(orgSlug, competitionSlug, divisionSlug)}
      matchTime={false}
      // C1 (OWNER RULING 2026-09-15): a phone gets a "made for a TV" card whose
      // Open the live page goes to the hub, filtered to this division.
      liveHref={kioskHubHref(orgSlug, competitionSlug, divisionSlug)}
    />
  );
}
