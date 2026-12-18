import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { Accent, Closing, PageHero, ProductPage } from "@/components/marketing/product/parts";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { BRAND_NAME } from "@/lib/site-config";
import { marketingMeta } from "@/lib/seo-meta";
import { TOOL_PAGES, toolKeyOf } from "@/lib/marketing/tool-pages";
import "@/components/marketing/tools/tools.css";

const PATH = "/tools";
const SIGNUP = "/login?tab=signup";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang, "marketing");
  return marketingMeta({
    lang,
    path: PATH,
    title: t(d, "tool.index.meta.title"),
    description: t(d, "tool.index.meta.description"),
    keywords: t(d, "tool.index.meta.keywords"),
  });
}

export default async function ToolsIndexPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  const d = await getDictionary(lang, "marketing");
  const shared = (key: string) => t(d, `product.shared.${key}`);

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage
        breadcrumbs={[
          { name: BRAND_NAME, path: `/${lang}` },
          { name: t(d, "tool.index.crumb"), path: `/${lang}${PATH}` },
        ]}
      >
        <PageHero
          crumb={t(d, "tool.index.crumb")}
          title={<Accent text={t(d, "tool.index.h1")} />}
          lede={t(d, "tool.index.lede")}
          primary={{ label: t(d, "tool.index.openTool"), href: `/${lang}/tools/${TOOL_PAGES[0]}` }}
          secondary={{ label: shared("startFree"), href: SIGNUP }}
        >
          <div className="mkp-demo" data-section="demo">
            <div className="mkp-wrap">
              <div className="mkt-cards">
                {TOOL_PAGES.map((slug) => {
                  const key = toolKeyOf(slug);
                  return (
                    <article key={slug} className="mkt-card" data-testid={`tool-index-card-${slug}`}>
                      <h2>{t(d, `tool.${key}.meta.title`)}</h2>
                      <p>{t(d, `tool.${key}.cardDesc`)}</p>
                      <Link
                        className="mkp-btn mkp-btn-l"
                        href={`/${lang}/tools/${slug}`}
                        aria-label={`${t(d, "tool.index.openTool")} — ${t(d, `tool.${key}.meta.title`)}`}
                      >
                        {t(d, "tool.index.openTool")}
                      </Link>
                    </article>
                  );
                })}
              </div>
            </div>
          </div>
        </PageHero>
        <Closing
          line={t(d, "tool.index.closing")}
          sub={shared("closingSub")}
          cta={{ label: shared("startFree"), href: SIGNUP }}
          pricing={{ label: shared("seePricing"), href: "/pricing" }}
        />
      </ProductPage>
    </MarketingShell>
  );
}
