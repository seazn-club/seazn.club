import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { Accent, Closing, PageHero, ProductPage, Questions, Shot } from "@/components/marketing/product/parts";
import { ALTERNATIVES, alternativePath } from "@/lib/alternatives";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import {
  COMPARE_SPREADSHEETS_PATH,
  FOR_INDEX_PATH,
  ROLE_CONFIG,
  ROLE_PAGES,
} from "@/lib/marketing/part4-pages";
import { marketingMeta } from "@/lib/seo-meta";

const SIGNUP = "/login?tab=signup";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang, "marketing");
  return marketingMeta({
    lang,
    path: FOR_INDEX_PATH,
    title: t(d, "for.index.meta.title"),
    description: t(d, "for.index.meta.description"),
  });
}

/**
 * Hub linking the six eligible organiser role pages (/for/[role]) and the
 * Spreadsheets & WhatsApp comparison page (/compare/spreadsheets), then the
 * "alternative to <tool>" pages (lib/alternatives.ts).
 */
export default async function ForOrganisersIndexPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang, "marketing");
  const s = (key: string) => t(d, `for.index.${key}` as never);
  const shared = (key: string) => t(d, `product.shared.${key}` as never);

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage breadcrumbs={[{ name: "Seazn Sports", path: `/${lang}` }, { name: s("crumb"), path: `/${lang}${FOR_INDEX_PATH}` }]}>
        <PageHero
          crumb={s("crumb")}
          title={<Accent text={s("h1")} />}
          lede={s("lede")}
          primary={{ label: s("pick"), href: "#roles" }}
          secondary={{ label: shared("startFree"), href: SIGNUP }}
        />

        <section className="mkp-sec mkp-night" id="roles" data-section="roles">
          <div className="mkp-wrap">
            <h2 className="mkp-d">{s("grid.title")}</h2>
            <p className="mkp-lede">{s("grid.lede")}</p>
            <div className="mkp-phones mkp-sportgrid">
              {ROLE_PAGES.map((slug, i) => {
                const cfg = ROLE_CONFIG[slug];
                const name = t(d, `for.${cfg.dictKey}.name` as never);
                const headline = t(d, `for.${cfg.dictKey}.h1` as never).replace(/\*/g, "");
                return (
                  <Link key={slug} href={`/${lang}/for/${slug}`} className="mkp-sportcard" data-testid={`role-card-${slug}`}>
                    <figure>
                      <Shot image={cfg.cardImage} alt={`${name} — ${headline}`} eager={i === 0} />
                      <figcaption>
                        <b>{name}</b>
                        {headline}
                      </figcaption>
                    </figure>
                  </Link>
                );
              })}
              <Link href={`/${lang}${COMPARE_SPREADSHEETS_PATH}`} className="mkp-sportcard" data-testid="role-card-compare">
                <figure>
                  <Shot
                    image="hubM"
                    alt={`${t(d, "compare.spreadsheets.name" as never)} — ${t(d, "compare.spreadsheets.h1" as never).replace(/\*/g, "")}`}
                  />
                  <figcaption>
                    <b>{t(d, "compare.spreadsheets.name" as never)}</b>
                    {t(d, "compare.spreadsheets.h1" as never).replace(/\*/g, "")}
                  </figcaption>
                </figure>
              </Link>
              {Object.values(ALTERNATIVES).map(({ tool, cardImage }) => {
                const name = t(d, `alternative.${tool}.eyebrow` as never);
                const headline = t(d, `alternative.${tool}.h1` as never).replace(/\*/g, "");
                return (
                  <Link key={tool} href={`/${lang}${alternativePath(tool)}`} className="mkp-sportcard" data-testid={`role-card-${tool}`}>
                    <figure>
                      <Shot image={cardImage} alt={`${name} — ${headline}`} />
                      <figcaption>
                        <b>{name}</b>
                        {headline}
                      </figcaption>
                    </figure>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        <Questions title={shared("questions")} items={(["1", "2", "3"] as const).map((n) => ({ q: s(`faq.${n}.q`), a: s(`faq.${n}.a`) }))} />

        <Closing
          line={s("closing")}
          sub={shared("closingSub")}
          cta={{ label: shared("startFree"), href: SIGNUP }}
          pricing={{ label: shared("seePricing"), href: "/pricing" }}
        />
      </ProductPage>
    </MarketingShell>
  );
}
