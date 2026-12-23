// The one answer for an address nobody has, a link that is off, and a player whose profile may not be shown. It takes no props and
// reads no address, so it cannot differ between them.
import type { Metadata } from "next";
import { HtmlLang } from "@/components/i18n/html-lang";
import { ProfileStage } from "@/components/player-profile/profile-page";
import { getDictionary, t } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";

export async function generateMetadata(): Promise<Metadata> {
  const ui = await getDictionary(await resolveLocale(), "ui");
  return {
    title: t(ui, "playerProfile.notFound.title"),
    description: t(ui, "playerProfile.notFound.body"),
    robots: { index: false, follow: false },
  };
}

export default async function PlayerProfileNotFound() {
  const locale = await resolveLocale();
  const ui = await getDictionary(locale, "ui");
  return (
    <>
      <HtmlLang lang={locale} />
      <ProfileStage signIn={null}>
        <section data-testid="player-profile-not-found" className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-2 text-center">
          <h1 className="app-display text-3xl font-bold leading-tight">{t(ui, "playerProfile.notFound.title")}</h1>
          <p className="text-sm text-[#c9c0e6]">{t(ui, "playerProfile.notFound.body")}</p>
        </section>
      </ProfileStage>
    </>
  );
}
