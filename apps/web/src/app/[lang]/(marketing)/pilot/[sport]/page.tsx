import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { PilotClips, PilotHeroClip } from "@/components/marketing/pilot/pilot-clips";
import { PilotBand, PilotDeal, PilotHero, PilotSteps } from "@/components/marketing/pilot/pilot-parts";
import { PilotKitLink } from "@/components/marketing/pilot/pilot-kit-link";
import { PilotSignupLink } from "@/components/marketing/pilot/pilot-signup-link";
import { ProductPage, Questions } from "@/components/marketing/product/parts";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import {
  PILOT_CHESS_OFFER,
  PILOT_OFFER,
  PILOT_SIGNUP_HREF,
  livePilotSlugs,
  pilotBySlug,
  pilotCreditsUntil,
  pilotKey,
  pilotMediaSrc,
  pilotShareImagePath,
  pilotStreamingUntil,
  type PilotMedia,
} from "@/lib/pilot";
import { revshareEnabled } from "@/lib/revshare-shared";
import { marketingMeta, withShareImage } from "@/lib/seo-meta";
import { BRAND_NAME } from "@/lib/site-config";

/** Only the live sports are pages; the [lang] layout supplies the locales. Anything else is a 404 below. */
export function generateStaticParams() {
  return livePilotSlugs().map((sport) => ({ sport }));
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string; sport: string }> }): Promise<Metadata> {
  const { lang, sport: slug } = await params;
  const sport = pilotBySlug(slug);
  if (!hasLocale(lang) || !sport) return {};
  const d = await getDictionary(lang, "marketing");
  const title = t(d, `pilot.${sport.key}.meta.title`);
  const meta = marketingMeta({
    lang,
    path: `/pilot/${sport.slug}`,
    title,
    description: t(d, `pilot.${sport.key}.meta.description`),
    keywords: t(d, `pilot.${sport.key}.meta.keywords`),
  });
  // The title is also the picture's alt: it says what the picture does (the sport's pilot, "your next event, on us", the brand).
  return withShareImage(meta, pilotShareImagePath(lang, sport.slug), title);
}

/**
 * A sport's pilot page (docs/superpowers/specs/2026-12-21-pilot-badminton-landing-design.md, layout A): the page the owner links in his emails
 * to organisers, with one action, Sign up free. Everything but the sport's words and clips is shared, so another sport is data and copy.
 * A shared line gives way to the sport's own where the sport has one (pilotKey), as online chess does for every line that says "event".
 *
 * The offer's figures come from PILOT_OFFER and PILOT_CHESS_OFFER, never from a dictionary. Offline scoring is claimed for the phone app only.
 *
 * The shell keeps its default server-side session read, as every page under [lang] does. Without it this page would be prerendered, and a
 * prerendered page has no CSP nonce: the proxy's nonce policy would then block its scripts, and no clip would play.
 */
export default async function PilotPage({ params }: { params: Promise<{ lang: string; sport: string }> }) {
  const { lang, sport: slug } = await params;
  const sport = pilotBySlug(slug);
  if (!hasLocale(lang) || !sport) notFound();
  const d = await getDictionary(lang, "marketing");
  const vars = {
    months: PILOT_OFFER.proMonths,
    until: pilotStreamingUntil(lang),
    creditsUntil: pilotCreditsUntil(lang),
    players: PILOT_CHESS_OFFER.maxPlayers,
    count: sport.clips.length,
  };
  const perk = sport.perk ?? "stream";
  const shared = (key: string) => t(d, pilotKey(d, sport.key, key), vars);
  const own = (key: string) => t(d, `pilot.${sport.key}.${key}`, vars);

  const labels = { play: shared("clip.play"), pause: shared("clip.pause") };
  const media = (m: PilotMedia) => {
    const { video, poster } = pilotMediaSrc(sport.key, m);
    if (!video) throw new Error(`pilot page ${sport.key}: ${m.file} is a still, and the hero and the player show clips only`);
    return { video, poster, width: m.width, height: m.height };
  };
  const ask = (["story", "approve", "answers", "noreview"] as const).map((k) => ({ line: shared(`deal.ask.${k}.line`), note: shared(`deal.ask.${k}.note`) }));

  return (
    <MarketingShell variant="night-scroll" lang={lang} signupHref={`${PILOT_SIGNUP_HREF}-${sport.key}`}>
      <ProductPage
        breadcrumbs={[
          { name: BRAND_NAME, path: `/${lang}` },
          { name: t(d, "pilot.index.eyebrow"), path: `/${lang}/pilot` },
          { name: own("eyebrow"), path: `/${lang}/pilot/${sport.slug}` },
        ]}
      >
        <PilotHero
          eyebrow={own("eyebrow")}
          title={own("h1")}
          lede={own("lede")}
          cta={
            <PilotSignupLink sport={sport.key} placement="hero" className="mkp-btn mkp-btn-l">
              {shared("cta")}
            </PilotSignupLink>
          }
          watch={{ href: "#clips", label: shared("watch") }}
          note={
            // The kit is a 404 where the affiliate programme is not live (staging, local), so nothing there links to it.
            revshareEnabled() ? (
              <>
                {shared("kit.before")}{" "}
                <PilotKitLink lang={lang} sport={sport.key}>
                  {shared("kit.link")}
                </PilotKitLink>
              </>
            ) : null
          }
          facts={[
            { big: shared("fact.pro.big"), small: shared("fact.pro.small") },
            { big: shared("fact.phone.big"), small: own("fact.phone.small") },
            { big: shared(`fact.${perk}.big`), small: shared(`fact.${perk}.small`) },
          ]}
        >
          <PilotHeroClip {...media(sport.hero)} alt={own("hero.alt")} caption={own("hero.caption")} labels={labels} />
        </PilotHero>

        <PilotBand id="clips" tone="cream" title={shared("clips.title")} sub={shared("clips.sub")}>
          <PilotClips
            clips={sport.clips.map((c) => ({
              id: c.id,
              ...media(c.media),
              frame: c.media.frame,
              title: own(`clip.${c.id}.title`),
              blurb: own(`clip.${c.id}.blurb`),
              caption: own(`clip.${c.id}.caption`),
              alt: own(`clip.${c.id}.alt`),
            }))}
            labels={{ ...labels, list: shared("clip.list") }}
          />
        </PilotBand>

        <PilotBand title={shared("deal.title")} sub={shared("deal.sub")}>
          <PilotDeal
            get={{
              title: shared("deal.get.title"),
              items: [
                { line: shared("deal.get.pro.line"), note: shared("deal.get.pro.note") },
                { line: shared(`deal.get.${perk}.line`), note: shared(`deal.get.${perk}.note`) },
                { line: shared("deal.get.setup.line"), note: own("deal.get.setup.note") },
                { line: shared("deal.get.test.line"), note: shared("deal.get.test.note") },
                { line: shared("deal.get.oncall.line"), note: own("deal.get.oncall.note") },
              ],
            }}
            ask={{ title: shared("deal.ask.title"), items: ask }}
          />
        </PilotBand>

        <PilotBand tone="wash" title={own("steps.title")}>
          <PilotSteps steps={(["1", "2", "3"] as const).map((n) => ({ title: shared(`step.${n}.title`), body: shared(`step.${n}.body`) }))} />
        </PilotBand>

        <Questions
          title={shared("faq.title")}
          items={sport.faq.map((id) => ({ q: shared(`faq.${id}.q`), a: shared(`faq.${id}.a`) }))}
        />

        <PilotBand tone="night" title={shared("closing.title")} sub={shared("closing.sub")}>
          <div className="mkp-btns">
            <PilotSignupLink sport={sport.key} placement="closing" className="mkp-btn mkp-btn-l">
              {shared("cta")}
            </PilotSignupLink>
          </div>
        </PilotBand>
      </ProductPage>
    </MarketingShell>
  );
}
