import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { TrackOnMount } from "@/components/analytics-track-mount";
import { AlternativeFits, AlternativeNotes, AlternativeScreen, AlternativeTable } from "@/components/marketing/alternative/alternative-parts";
import { AlternativeSignupLink } from "@/components/marketing/alternative/alternative-signup-link";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { PilotBand } from "@/components/marketing/pilot/pilot-parts";
import { Accent, ProductPage, Questions } from "@/components/marketing/product/parts";
import { ALTERNATIVES, alternativeBySlug, alternativePath, alternativeShareImagePath, alternativeSignupHref } from "@/lib/alternatives";
import { EVENTS } from "@/lib/analytics-events";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { loadDivisionLimits } from "@/lib/marketing/division-limits";
import { SPORT_PAGES, sportKeyOf } from "@/lib/marketing/sport-pages";
import { marketingMeta, withShareImage } from "@/lib/seo-meta";
import { BRAND_NAME } from "@/lib/site-config";

type Params = Promise<{ lang: string; rival: string }>;

/** Only the tools we have copy for are pages; the [lang] layout supplies the locales. Anything else is a 404 below. */
export function generateStaticParams() {
  return Object.values(ALTERNATIVES).map(({ tool }) => ({ rival: tool }));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang, rival: slug } = await params;
  const alt = alternativeBySlug(slug);
  if (!hasLocale(lang) || !alt) return {};
  const d = await getDictionary(lang, "marketing");
  const meta = (key: string) => t(d, `alternative.${alt.tool}.meta.${key}`);
  const title = meta("title");
  // The title is also the picture's alt: it names the other tool and our brand, as the picture does.
  return withShareImage(
    marketingMeta({ lang, path: alternativePath(alt.tool), title, description: meta("description"), keywords: meta("keywords") }),
    alternativeShareImagePath(lang, alt.tool),
    title,
  );
}

/**
 * "An alternative to <tool>": an honest side by side for an organiser who knows the other product. Both sides are stated plainly, the points
 * the other product wins have a section of their own, and there is no price for either. What may be said about the other product is ruled in
 * lib/alternatives.ts. How big a division can be on each plan is read from the plan table on each request, as on the /for pages.
 */
export default async function AlternativePage({ params }: { params: Params }) {
  const { lang, rival: slug } = await params;
  const alt = alternativeBySlug(slug);
  if (!hasLocale(lang) || !alt) notFound();
  const d = await getDictionary(lang, "marketing");
  const limits = await loadDivisionLimits();
  const s = (key: string) => {
    if (limits === null || key !== alt.size.line) return t(d, `alternative.${alt.tool}.${key}`);
    const { free, pro, pass } = limits;
    const sentence = `alternative.${alt.size.withLimits}`;
    return pass === null ? t(d, `${sentence}.noPass`, { free, pro }) : t(d, `${sentence}.pass`, { free, pro, pass });
  };
  // What is only about us, and so the same on every one of these pages.
  const shared = (key: string) => t(d, `alternative.shared.${key}`);
  const cta = t(d, "pilot.shared.cta");

  return (
    <MarketingShell variant="night-scroll" lang={lang} signupHref={alternativeSignupHref(alt.tool)}>
      <TrackOnMount event={EVENTS.ALTERNATIVE_VIEWED} properties={{ tool: alt.tool }} />
      <ProductPage
        breadcrumbs={[
          { name: BRAND_NAME, path: `/${lang}` },
          { name: s("eyebrow"), path: `/${lang}${alternativePath(alt.tool)}` },
        ]}
      >
        <section className="mkp-hero plt-hero" data-section="hero">
          {/* NavScrollFlip (nav-scroll.tsx) keeps the nav in its night colours while this is on screen. */}
          <div id="mk-hero-sentinel" aria-hidden />
          <div className="mkp-wrap">
            <p className="plt-eyebrow">{s("eyebrow")}</p>
            <h1 className="mkp-d mk-display">
              <Accent text={s("h1")} />
            </h1>
            <p className="mkp-lede">{s("lede")}</p>
            <div className="mkp-btns">
              <AlternativeSignupLink tool={alt.tool} placement="hero" className="mkp-btn mkp-btn-l">
                {cta}
              </AlternativeSignupLink>
            </div>
          </div>
        </section>

        <PilotBand tone="cream" title={s("fits.title")}>
          <AlternativeFits
            us={{ title: shared("fits.us.title"), items: [s("fits.us.1"), s("fits.us.2"), s("fits.us.3")] }}
            them={{ title: s("fits.them.title"), items: [s("fits.them.1"), s("fits.them.2"), s("fits.them.3")] }}
          />
        </PilotBand>

        <PilotBand id="compare" title={s("table.title")} sub={s("table.sub")}>
          <AlternativeTable
            caption={s("table.title")}
            need={shared("table.need")}
            names={{ us: BRAND_NAME, them: alt.name }}
            rows={alt.rows.map((id) => ({ id, label: s(`row.${id}.label`), us: s(`row.${id}.us`), them: s(`row.${id}.them`) }))}
          />
        </PilotBand>

        <section className="mkp-sec mkp-night" data-section="screens">
          <div className="mkp-wrap">
            <h2 className="mkp-d mk-display">{s("screens.title")}</h2>
            <p className="mkp-lede">{s("screens.sub")}</p>
            {alt.screens.map((screen) => (
              <AlternativeScreen
                key={screen.id}
                id={screen.id}
                title={shared(`screen.${screen.id}.title`)}
                points={Array.from({ length: screen.points }, (_, i) => shared(`screen.${screen.id}.point.${i + 1}`))}
                shots={screen.shots.map((shot) => ({ ...shot, alt: shared(`shot.${shot.id}.alt`), caption: shared(`shot.${shot.id}.caption`) }))}
              />
            ))}
            <h3 className="mkp-d alt-hard-title">{shared("hard.title")}</h3>
            <AlternativeNotes tone="night" items={alt.hard.map((id) => ({ id, title: shared(`hard.${id}.title`), body: shared(`hard.${id}.body`) }))} />
            <div className="alt-sports">
              <p>{shared("sports.title")}</p>
              {SPORT_PAGES.map((sport) => (
                <Link key={sport} href={`/${lang}/sports/${sport}`}>
                  {t(d, `nav.sport.${sportKeyOf(sport)}`)}
                </Link>
              ))}
            </div>
          </div>
        </section>

        <PilotBand tone="wash" title={s("stronger.title")} sub={s("stronger.sub")}>
          <AlternativeNotes tone="plain" items={alt.stronger.map((id) => ({ id, title: s(`stronger.${id}.title`), body: s(`stronger.${id}.body`) }))} />
        </PilotBand>

        <Questions title={s("faq.title")} items={alt.faq.map((id) => ({ q: s(`faq.${id}.q`), a: s(`faq.${id}.a`) }))} />

        <PilotBand tone="night" title={shared("closing.title")} sub={shared("closing.sub")}>
          <div className="mkp-btns">
            <AlternativeSignupLink tool={alt.tool} placement="closing" className="mkp-btn mkp-btn-l">
              {cta}
            </AlternativeSignupLink>
          </div>
        </PilotBand>

        <section className="alt-small">
          <div className="mkp-wrap">
            <p>{s("smallprint")}</p>
          </div>
        </section>
      </ProductPage>
    </MarketingShell>
  );
}
