import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { PilotClips, PilotHeroClip } from "@/components/marketing/pilot/pilot-clips";
import { PilotBand, PilotDeal, PilotHero, PilotSteps } from "@/components/marketing/pilot/pilot-parts";
import { PilotKitLink } from "@/components/marketing/pilot/pilot-kit-link";
import { PilotSignupLink } from "@/components/marketing/pilot/pilot-signup-link";
import { ProductPage, Questions } from "@/components/marketing/product/parts";
import { contactHref } from "@/lib/contact";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { PILOT_OFFER, livePilotSlugs, pilotBySlug, pilotMediaSrc, pilotShareImagePath, type PilotMedia } from "@/lib/pilot";
import { revshareEnabled } from "@/lib/revshare-shared";
import { marketingMeta, withShareImage } from "@/lib/seo-meta";
import { BRAND_NAME } from "@/lib/site-config";

/** The questions whose answer is the sport's own. `entries` is asked the same way everywhere and answered in the sport's words. */
const SPORT_QUESTIONS = ["scoring", "phones"];
const SPORT_ANSWERS = [...SPORT_QUESTIONS, "entries"];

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

/** The offer's last streaming day, written out. English is en-GB: "31 December 2027". UTC, so the day is the same on any server. */
function streamingUntil(lang: string): string {
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang, { dateStyle: "long", timeZone: "UTC" }).format(new Date(PILOT_OFFER.streamingUntil));
}

/**
 * A sport's pilot page (docs/superpowers/specs/2026-12-21-pilot-badminton-landing-design.md, layout A): the page the owner links in his emails
 * to organisers, with one action, Sign up free. Everything but the sport's words and clips is shared, so another sport is data and copy.
 *
 * The offer's two figures come from PILOT_OFFER, never from a dictionary. Offline scoring is claimed for the phone app only.
 *
 * The shell keeps its default server-side session read, as every page under [lang] does. Without it this page would be prerendered, and a
 * prerendered page has no CSP nonce: the proxy's nonce policy would then block its scripts, and no clip would play.
 */
export default async function PilotPage({ params }: { params: Promise<{ lang: string; sport: string }> }) {
  const { lang, sport: slug } = await params;
  const sport = pilotBySlug(slug);
  if (!hasLocale(lang) || !sport) notFound();
  const d = await getDictionary(lang, "marketing");
  const vars = { months: PILOT_OFFER.proMonths, until: streamingUntil(lang), count: sport.clips.length };
  const shared = (key: string) => t(d, `pilot.shared.${key}`, vars);
  const own = (key: string) => t(d, `pilot.${sport.key}.${key}`, vars);

  const labels = { play: shared("clip.play"), pause: shared("clip.pause") };
  const media = (m: PilotMedia) => {
    const { video, poster } = pilotMediaSrc(sport.key, m);
    if (!video) throw new Error(`pilot page ${sport.key}: ${m.file} is a still, and the hero and the player show clips only`);
    return { video, poster, width: m.width, height: m.height };
  };
  const ask = (["story", "approve", "answers", "noreview"] as const).map((k) => ({ line: shared(`deal.ask.${k}.line`), note: shared(`deal.ask.${k}.note`) }));

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage breadcrumbs={[{ name: BRAND_NAME, path: `/${lang}` }, { name: own("eyebrow"), path: `/${lang}/pilot/${sport.slug}` }]}>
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
            <>
              {shared("note.before")} <Link href={contactHref("other")}>{shared("note.link")}</Link> {shared("note.after")}
            </>
          }
          facts={[
            { big: shared("fact.pro.big"), small: shared("fact.pro.small") },
            { big: shared("fact.phone.big"), small: own("fact.phone.small") },
            { big: shared("fact.stream.big"), small: shared("fact.stream.small") },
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
                { line: shared("deal.get.stream.line"), note: shared("deal.get.stream.note") },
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
          items={sport.faq.map((id) => ({
            q: SPORT_QUESTIONS.includes(id) ? own(`faq.${id}.q`) : shared(`faq.${id}.q`),
            a: SPORT_ANSWERS.includes(id) ? own(`faq.${id}.a`) : shared(`faq.${id}.a`),
          }))}
        />

        <PilotBand tone="night" title={shared("closing.title")} sub={shared("closing.sub")}>
          <div className="mkp-btns">
            <PilotSignupLink sport={sport.key} placement="closing" className="mkp-btn mkp-btn-l">
              {shared("cta")}
            </PilotSignupLink>
          </div>
          {/* The kit is a 404 where the affiliate programme is not live (staging, local), so nothing there links to it. */}
          {revshareEnabled() ? (
            <p className="plt-kit">
              {shared("kit.before")}{" "}
              <PilotKitLink lang={lang} sport={sport.key}>
                {shared("kit.link")}
              </PilotKitLink>
            </p>
          ) : null}
        </PilotBand>
      </ProductPage>
    </MarketingShell>
  );
}
