import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import {
  Accent,
  Closing,
  DEMO_CLUB_HREF,
  DemoBand,
  DemoClub,
  PageHero,
  ProductPage,
  Questions,
  Road,
  Ticket,
} from "@/components/marketing/product/parts";
import { AmericanoTool } from "@/components/marketing/tools/americano-tool";
import { BracketTool } from "@/components/marketing/tools/bracket-tool";
import { RoundRobinTool } from "@/components/marketing/tools/round-robin-tool";
import { SwissTool } from "@/components/marketing/tools/swiss-tool";
import {
  americanoToolLabels,
  bracketToolLabels,
  roundRobinToolLabels,
  swissToolLabels,
} from "@/components/marketing/tools/tool-labels";
import { JsonLd, webToolApplicationLd } from "@/components/seo/json-ld";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import type {
  AmericanoDrawResult,
  BracketDrawResult,
  RoundRobinDrawResult,
  SwissDrawResult,
} from "@/lib/marketing/tool-draw-types";
import { TOOL_CONFIG, TOOL_PAGES, isToolPage, toolKeyOf } from "@/lib/marketing/tool-pages";
import { marketingMeta } from "@/lib/seo-meta";
import { BRAND_NAME, siteConfig } from "@/lib/site-config";
import { initialToolDraw } from "@/server/tools-draw";

const SIGNUP = "/login?tab=signup";

export function generateStaticParams() {
  return TOOL_PAGES.map((tool) => ({ tool }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string; tool: string }>;
}): Promise<Metadata> {
  const { lang, tool } = await params;
  if (!hasLocale(lang) || !isToolPage(tool)) return {};
  const d = await getDictionary(lang, "marketing");
  const key = toolKeyOf(tool);
  return marketingMeta({
    lang,
    path: `/tools/${tool}`,
    title: t(d, `tool.${key}.meta.title`),
    description: t(d, `tool.${key}.meta.description`),
    keywords: t(d, `tool.${key}.meta.keywords`),
  });
}

export default async function FormatToolPage({
  params,
}: {
  params: Promise<{ lang: string; tool: string }>;
}) {
  const { lang, tool } = await params;
  if (!hasLocale(lang) || !isToolPage(tool)) notFound();

  const [d, ui] = await Promise.all([getDictionary(lang, "marketing"), getDictionary(lang, "ui")]);
  const key = toolKeyOf(tool);
  const cfg = TOOL_CONFIG[tool];
  const s = (k: string) => t(d, `tool.${key}.${k}`);
  const shared = (k: string) => t(d, `product.shared.${k}`);
  const common = (k: string) => t(d, `tool.common.${k}`);
  const familyTitle = (slug: string) => t(ui, `format.${slug}.title` as never);
  const path = `/${lang}/tools/${tool}`;
  const draw = initialToolDraw(tool);
  const printHost = siteConfig().host;
  const [crumbRoot, ...crumbRest] = s("crumb").split(" / ");
  const crumbLeaf = crumbRest.length > 0 ? crumbRest.join(" / ") : s("crumb");
  const crumb =
    crumbRest.length > 0 ? (
      <>
        <Link
          href={`/${lang}/tools`}
          data-testid="tool-crumb-back"
          className="underline decoration-[#b9b0d8]/60 underline-offset-4 hover:text-[var(--mk-lime)] hover:decoration-[var(--mk-lime)]"
        >
          {crumbRoot}
        </Link>
        {` / ${crumbLeaf}`}
      </>
    ) : (
      s("crumb")
    );

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage
        breadcrumbs={[
          { name: BRAND_NAME, path: `/${lang}` },
          { name: t(d, "tool.index.crumb"), path: `/${lang}/tools` },
          { name: crumbLeaf, path },
        ]}
      >
        <JsonLd
          data={webToolApplicationLd({
            name: s("meta.title"),
            description: s("meta.description"),
            path,
            keywords: s("meta.keywords"),
          })}
        />
        <PageHero
          crumb={crumb}
          title={<Accent text={s("h1")} />}
          lede={s("lede")}
          primary={{ label: s("try"), href: "#try" }}
          secondary={{ label: s("start"), href: SIGNUP }}
        >
          <DemoBand id="try" title={s("demo.title")} note={s("demo.note")}>
            {tool === "bracket-generator" ? (
              <BracketTool
                lang={lang}
                initialDraw={draw as BracketDrawResult}
                labels={bracketToolLabels(d, printHost)}
              />
            ) : tool === "round-robin-generator" ? (
              <RoundRobinTool
                lang={lang}
                initialDraw={draw as RoundRobinDrawResult}
                labels={roundRobinToolLabels(d, printHost)}
              />
            ) : tool === "swiss-pairing" ? (
              <SwissTool
                lang={lang}
                initialDraw={draw as SwissDrawResult}
                labels={swissToolLabels(d, printHost)}
              />
            ) : (
              <AmericanoTool
                lang={lang}
                initialDraw={draw as AmericanoDrawResult}
                labels={americanoToolLabels(d, printHost)}
              />
            )}
            <div className="mkt-print-hide mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-[#d9d2f3]">
              {tool === "swiss-pairing" ? (
                <Link href={`/${lang}/sports/chess`} className="underline hover:text-[var(--mk-lime)]">
                  {s("chessLinkLabel")}
                </Link>
              ) : null}
              <span>{common("helpGuidesLabel")}</span>
              {cfg.helpFamilies.map((fam) => (
                <Link key={fam} href={`/help/formats/${fam}`} className="underline hover:text-[var(--mk-lime)]">
                  {familyTitle(fam)}
                </Link>
              ))}
              <Link href={`/${lang}/live`} className="underline hover:text-[var(--mk-lime)]">
                {common("liveEventsLink")}
              </Link>
              <span>{common("otherToolsLabel")}</span>
              {TOOL_PAGES.filter((other) => other !== tool).map((other) => (
                <Link key={other} href={`/${lang}/tools/${other}`} className="underline hover:text-[var(--mk-lime)]">
                  {t(d, `tool.${toolKeyOf(other)}.meta.title`)}
                </Link>
              ))}
            </div>
          </DemoBand>
        </PageHero>

        <Road
          title={s("road.title")}
          lede={s("road.lede")}
          steps={([
            ["1", "formatWizardM"],
            ["2", tool === "americano-generator" ? "badmintonHubM" : "formatDrawM"],
            ["3", "hubM"],
          ] as const).map(([n, image]) => ({
            heading: s(`road.${n}.h`),
            who: s(`road.${n}.who`),
            body: s(`road.${n}.p`),
            image,
            caption: s(`road.${n}.cap`),
          }))}
        />

        <Ticket
          title={s("ticket.title")}
          body={s("ticket.body")}
          kicker={s("ticket.kicker")}
          heading={s("ticket.heading")}
          rows={(["1", "2", "3"] as const).map((n) => ({
            label: s(`ticket.row${n}.label`),
            value: s(`ticket.row${n}.value`),
          }))}
          stub={{
            top: s("ticket.stubTop"),
            big: s("ticket.stubBig"),
            bottom: s("ticket.stubBottom"),
            href: tool === "swiss-pairing" ? `/${lang}/sports/chess` : "/pricing",
          }}
        />

        <DemoClub
          title={s("club.title")}
          text={s("club.text")}
          image="hubD"
          imageAlt={s("club.alt")}
          href={DEMO_CLUB_HREF}
          linkLabel={DEMO_CLUB_HREF ? shared("demoClubCta") : undefined}
        />

        <Questions
          title={shared("questions")}
          items={(["1", "2", "3", "4"] as const).map((n) => ({
            q: s(`faq.${n}.q`),
            a: s(`faq.${n}.a`),
          }))}
        />

        <Closing
          line={s("closing")}
          sub={shared("closingSub")}
          cta={{ label: s("start"), href: SIGNUP }}
          pricing={{ label: shared("seePricing"), href: "/pricing" }}
        />
      </ProductPage>
    </MarketingShell>
  );
}
