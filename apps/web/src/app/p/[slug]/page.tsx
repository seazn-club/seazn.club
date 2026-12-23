// A player's public profile, /p/<address> (spec 2026-12-22 player home and public profile, Part 3). Nothing here is kept between
// requests: turning the link off, or a club's name switch, shows on the next load.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import { HtmlLang } from "@/components/i18n/html-lang";
import { PlayerProfileView, profileImageHref, ProfileStage } from "@/components/player-profile/profile-page";
import { getCurrentUser } from "@/lib/auth";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { routes } from "@/lib/routes";
import { OG_SIZE } from "@/server/og/card";
import { readPublicPlayerProfile } from "@/server/usecases/player-profile";

export const dynamic = "force-dynamic";

/** Read once for the head and the body of ONE request (React's `cache` lives no longer than that). */
const readProfile = cache(readPublicPlayerProfile);

type Props = { params: Promise<{ slug: string }> };

/** A link the player hands out: never for a search engine, but a chat may draw its preview. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const locale = await resolveLocale();
  const profile = await readProfile(slug, locale);
  // Next heads a 404 from ./not-found.tsx, not from here.
  if (profile === null) return {};
  const ui = await getDictionary(locale, "ui");
  const title = t(ui, "playerProfile.meta.title", { name: profile.name });
  const description = t(ui, "playerProfile.meta.description");
  const images = [{ url: profileImageHref(slug, locale), ...OG_SIZE, alt: title }];
  return {
    title: { absolute: title },
    description,
    robots: { index: false, follow: false },
    openGraph: { type: "profile", siteName: "Seazn Sports", title, description, url: routes.playerProfile(slug), images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default async function PlayerProfilePage({ params }: Props) {
  const { slug } = await params;
  const locale = await resolveLocale();
  const profile = await readProfile(slug, locale);
  if (profile === null) notFound();
  const [ui, pub, viewer] = await Promise.all([getDictionary(locale, "ui"), getDictionary(locale, "public"), getCurrentUser()]);
  return (
    <>
      <HtmlLang lang={locale} />
      <ProfileStage signIn={viewer === null ? t(ui, "quickMatch.save.signIn") : null}>
        <PlayerProfileView profile={profile} ui={ui} pub={pub} locale={locale} />
      </ProfileStage>
    </>
  );
}
