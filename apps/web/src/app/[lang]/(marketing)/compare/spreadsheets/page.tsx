import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { CompareDemo, type CompareSituationId } from "@/components/marketing/product/compare-demo";
import {
  Accent,
  Closing,
  DEMO_CLUB_HREF,
  DemoBand,
  DemoClub,
  PageHero,
  PhoneRow,
  ProductPage,
  Questions,
  Road,
  Ticket,
} from "@/components/marketing/product/parts";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import {
  COMPARE_PHONE_IMAGES,
  COMPARE_ROAD_IMAGES,
  COMPARE_SPREADSHEETS_PATH,
} from "@/lib/marketing/part4-pages";
import { loadPart4Ticket } from "@/lib/marketing/part4-ticket";
import { marketingMeta } from "@/lib/seo-meta";

const SIGNUP = "/login?tab=signup";
const SITUATION_IDS: readonly CompareSituationId[] = ["draw", "scoring", "withdrawals", "parents"];

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang, "marketing");
  return marketingMeta({
    lang,
    path: COMPARE_SPREADSHEETS_PATH,
    title: t(d, "compare.spreadsheets.meta.title" as never),
    description: t(d, "compare.spreadsheets.meta.description" as never),
  });
}

export default async function CompareSpreadsheetsPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();

  const d = await getDictionary(lang, "marketing");
  const s = (k: string, vars?: Record<string, string | number>) => t(d, `compare.spreadsheets.${k}` as never, vars as never);
  const shared = (k: string) => t(d, `product.shared.${k}` as never);
  const ticket = await loadPart4Ticket(d, lang);

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage
        breadcrumbs={[
          { name: "Seazn Sports", path: `/${lang}` },
          { name: s("name"), path: `/${lang}${COMPARE_SPREADSHEETS_PATH}` },
        ]}
      >
        <PageHero
          crumb={s("crumb")}
          title={<Accent text={s("h1")} />}
          lede={s("lede")}
          primary={{ label: s("try"), href: "#try" }}
          secondary={{ label: shared("startFree"), href: SIGNUP }}
        >
          <DemoBand id="try" title={s("demo.title")} note={s("demo.note")}>
            <CompareDemo
              lang={lang}
              labels={{
                stepPick: s("demo.stepPick"),
                stepContrast: s("demo.stepContrast"),
                beforeHeading: s("demo.beforeHeading"),
                afterHeading: s("demo.afterHeading"),
                ctaLabel: s("demo.cta"),
                situations: SITUATION_IDS.map((id) => ({
                  id,
                  tab: s(`demo.${id}.tab`),
                  spreadsheetIssue: s(`demo.${id}.before`),
                  seaznFix: s(`demo.${id}.after`),
                })),
              }}
            />
          </DemoBand>
        </PageHero>

        <Road
          title={s("road.title")}
          lede={s("road.lede")}
          steps={([0, 1, 2] as const).map((idx) => {
            const n = String(idx + 1);
            return {
              heading: s(`road.${n}.h`),
              who: s(`road.${n}.who`),
              body: s(`road.${n}.p`),
              image: COMPARE_ROAD_IMAGES[idx],
              caption: s(`road.${n}.cap`),
            };
          })}
        />

        <PhoneRow
          title={s("phones.title")}
          lede={s("phones.lede")}
          items={COMPARE_PHONE_IMAGES.map((image, idx) => {
            const n = String(idx + 1);
            return {
              image,
              heading: s(`phones.${n}.h`),
              body: s(`phones.${n}.p`),
            };
          })}
        />

        <Ticket
          title={s("ticket.title")}
          body={s("ticket.body")}
          kicker={ticket.kicker}
          heading={ticket.heading}
          rows={ticket.rows}
          stub={ticket.stub}
        />

        <DemoClub
          title={shared("clubTitle")}
          text={t(d, "for.shared.club.text" as never)}
          image="hubD"
          imageAlt={t(d, "for.shared.club.alt" as never)}
          href={DEMO_CLUB_HREF}
          linkLabel="Seazn Demo Club"
        />

        <Questions
          title={shared("questions")}
          items={(["1", "2", "3", "4"] as const).map((n) => ({ q: s(`faq.${n}.q`), a: s(`faq.${n}.a`) }))}
        />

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
