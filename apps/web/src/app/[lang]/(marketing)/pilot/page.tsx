import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { Accent, ProductPage } from "@/components/marketing/product/parts";
import "@/components/marketing/pilot/pilot.css";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { PILOT_OFFER, PILOT_SIGNUP_HREF, livePilotSlugs, pilotBySlug, pilotKey, pilotMediaSrc, pilotStreamingUntil } from "@/lib/pilot";
import { marketingMeta } from "@/lib/seo-meta";
import { BRAND_NAME } from "@/lib/site-config";

const PATH = "/pilot";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang, "marketing");
  return marketingMeta({ lang, path: PATH, title: t(d, "pilot.index.meta.title"), description: t(d, "pilot.index.meta.description") });
}

/**
 * The pilot's front door: the offer in one line, then a card for every live sport's own page. A card says nothing of its own (the sport's
 * name, as the nav has it unless the pilot names it, and the picture its clip opens on), so a sport that goes live in lib/pilot.ts appears here with no change.
 */
export default async function PilotIndexPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang, "marketing");
  const s = (key: string) => t(d, `pilot.index.${key}`, { months: PILOT_OFFER.proMonths, until: pilotStreamingUntil(lang) });

  return (
    <MarketingShell variant="night-scroll" lang={lang} signupHref={PILOT_SIGNUP_HREF}>
      <ProductPage breadcrumbs={[{ name: BRAND_NAME, path: `/${lang}` }, { name: s("eyebrow"), path: `/${lang}${PATH}` }]}>
        <section className="mkp-hero plt-hero">
          {/* NavScrollFlip (nav-scroll.tsx) keeps the nav in its night colours while this is on screen. */}
          <div id="mk-hero-sentinel" aria-hidden />
          <div className="mkp-wrap">
            <p className="plt-eyebrow">{s("eyebrow")}</p>
            <h1 className="mkp-d mk-display">
              <Accent text={s("h1")} />
            </h1>
            <p className="mkp-lede">{s("lede")}</p>
            <h2 className="mkp-d mk-display plt-pick">{s("grid.title")}</h2>
            <div className="mkp-phones plt-sports">
              {livePilotSlugs().map((slug) => {
                const { key, hero } = pilotBySlug(slug)!;
                return (
                  <a key={slug} href={`/${lang}${PATH}/${slug}`} className="mkp-sportcard" data-testid={`pilot-sport-${slug}`}>
                    <figure>
                      <div className="mkp-shot mkp-ph">
                        {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized captures, as in product/parts.tsx */}
                        <img src={pilotMediaSrc(key, hero).poster} width={hero.width} height={hero.height} alt="" loading="lazy" decoding="async" />
                      </div>
                      <figcaption>
                        <b>{t(d, pilotKey(d, key, "name", `nav.sport.${key}`))}</b>
                      </figcaption>
                    </figure>
                  </a>
                );
              })}
            </div>
          </div>
        </section>
      </ProductPage>
    </MarketingShell>
  );
}
