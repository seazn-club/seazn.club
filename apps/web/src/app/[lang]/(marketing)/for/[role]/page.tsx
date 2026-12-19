import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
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
import { RoleDemo } from "@/components/marketing/product/role-demo";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { FOR_INDEX_PATH, ROLE_CONFIG, ROLE_PAGES, isRolePage, roleKeyOf } from "@/lib/marketing/part4-pages";
import { loadPart4Ticket } from "@/lib/marketing/part4-ticket";
import { marketingMeta } from "@/lib/seo-meta";

const SIGNUP = "/login?tab=signup";

export function generateStaticParams() {
  return ROLE_PAGES.map((role) => ({ role }));
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string; role: string }> }): Promise<Metadata> {
  const { lang, role } = await params;
  if (!hasLocale(lang) || !isRolePage(role)) return {};
  const d = await getDictionary(lang, "marketing");
  const key = roleKeyOf(role);
  return marketingMeta({
    lang,
    path: `${FOR_INDEX_PATH}/${role}`,
    title: t(d, `for.${key}.meta.title` as never),
    description: t(d, `for.${key}.meta.description` as never),
  });
}

export default async function RoleLandingPage({ params }: { params: Promise<{ lang: string; role: string }> }) {
  const { lang, role } = await params;
  if (!hasLocale(lang) || !isRolePage(role)) notFound();

  const d = await getDictionary(lang, "marketing");
  const key = roleKeyOf(role);
  const cfg = ROLE_CONFIG[role];
  const s = (k: string, vars?: Record<string, string | number>) => t(d, `for.${key}.${k}` as never, vars as never);
  const common = (k: string, vars?: Record<string, string | number>) => t(d, `for.shared.${k}` as never, vars as never);
  const shared = (k: string) => t(d, `product.shared.${k}` as never);
  const ticket = await loadPart4Ticket(d, lang, { usesAdvancedFormats: cfg.usesAdvancedFormats });

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage
        breadcrumbs={[
          { name: "Seazn Sports", path: `/${lang}` },
          { name: t(d, "for.index.crumb" as never), path: `/${lang}${FOR_INDEX_PATH}` },
          { name: s("name"), path: `/${lang}${FOR_INDEX_PATH}/${role}` },
        ]}
        mobileApp={role === "venues" ? { description: s("meta.description"), path: `/${lang}${FOR_INDEX_PATH}/${role}` } : undefined}
      >
        <PageHero
          crumb={s("crumb")}
          title={<Accent text={s("h1")} />}
          lede={s("lede")}
          primary={{ label: s("try"), href: "#try" }}
          secondary={{ label: shared("startFree"), href: SIGNUP }}
        >
          <DemoBand id="try" title={s("demo.title")} note={s("demo.note")}>
            <RoleDemo
              lang={lang}
              labels={{
                stepPick: common("demo.stepPick"),
                stepPreview: common("demo.stepPreview"),
                formatLabel: common("demo.formatLabel"),
                cadenceLabel: common("demo.cadenceLabel"),
                spectatorsLabel: common("demo.spectatorsLabel"),
                scenarios: [
                  {
                    id: "primary",
                    chip: s("demo.s1.chip"),
                    format: s("demo.s1.format"),
                    cadence: s("demo.s1.cadence"),
                    outcome: s("demo.s1.outcome"),
                    ctaLabel: s("demo.s1.cta"),
                    handoffHref: cfg.scenarios[0].handoffHref,
                  },
                  {
                    id: "secondary",
                    chip: s("demo.s2.chip"),
                    format: s("demo.s2.format"),
                    cadence: s("demo.s2.cadence"),
                    outcome: s("demo.s2.outcome"),
                    ctaLabel: s("demo.s2.cta"),
                    handoffHref: cfg.scenarios[1].handoffHref,
                  },
                ],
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
              image: cfg.roadImages[idx],
              caption: s(`road.${n}.cap`),
            };
          })}
        />

        <PhoneRow
          title={s("phones.title")}
          lede={s("phones.lede")}
          items={cfg.phoneImages.map((image, idx) => {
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
          text={common("club.text")}
          image={role === "venues" ? "matchdayDeskD" : "hubD"}
          imageAlt={common("club.alt")}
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
