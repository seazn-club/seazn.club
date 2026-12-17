import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { ChaseDemo } from "@/components/marketing/product/chase-demo";
import { chaseDemoLabels } from "@/components/marketing/product/chase-demo-labels";
import { Accent, Closing, DEMO_CLUB_HREF, DEMO_TEAMS, DemoBand, DemoClub, PageHero, PhoneRow, ProductPage, Questions, Road, SplitBand, Ticket } from "@/components/marketing/product/parts";
import { CHASE } from "@/lib/marketing/cricket-chase";
import { BALLS_PER_OVER } from "@/lib/marketing/cricket-chase-rules";
import { RallyDemo } from "@/components/marketing/product/rally-demo";
import { rallyDemoLabels } from "@/components/marketing/product/rally-demo-labels";
import type { ProductImageKey } from "@/lib/marketing/product-images";
import { RALLY_RULES, RALLY_SPORTS, type RallySport } from "@/lib/marketing/rally-rules";
import { GoalDemo } from "@/components/marketing/product/goal-demo";
import { goalDemoLabels } from "@/components/marketing/product/goal-demo-labels";
import { ChessDemo } from "@/components/marketing/product/chess-demo";
import { chessDemoLabels } from "@/components/marketing/product/chess-demo-labels";
import { TennisDemo } from "@/components/marketing/product/tennis-demo";
import { tennisDemoLabels } from "@/components/marketing/product/tennis-demo-labels";
import { GOAL_RULES, GOAL_SPORTS, type GoalSport } from "@/lib/marketing/goal-rules";
import { TENNIS_RULES } from "@/lib/marketing/tennis-rules";
import { OPERA_GAME } from "@/lib/marketing/chess-demo-game";
import { CHESS_RULES } from "@/lib/marketing/chess-rules";
import { withChessShareImage } from "@/lib/marketing/chess-share-image";
import { DEMO_SIDES, SPORT_PAGES, isSportPage, sportKeyOf, type DemoSportKey } from "@/lib/marketing/sport-pages";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { marketingMeta } from "@/lib/seo-meta";

const SIGNUP = "/login?tab=signup";

/** The chess demo's players: the board it follows (the same two names as the finished-board picture further down the page)
 *  and the other board of the round, whose two players are only a line each in the standings. All fictional. */
const CHESS_PLAYERS = { white: "Neha Patel", black: "Arjun Nair", others: ["Isha Rao", "Rohan Das"] } as const;

/** Only the listed sports are pages; the [lang] layout supplies the locales. Anything else is a 404 below. */
export function generateStaticParams() {
  return SPORT_PAGES.map((sport) => ({ sport }));
}

export async function generateMetadata({ params }: { params: Promise<{ lang: string; sport: string }> }): Promise<Metadata> {
  const { lang, sport } = await params;
  if (!hasLocale(lang) || !isSportPage(sport)) return {};
  const d = await getDictionary(lang, "marketing");
  const key = sportKeyOf(sport);
  const title = t(d, `sport.${key}.meta.title`);
  const meta = marketingMeta({ lang, path: `/sports/${sport}`, title, description: t(d, `sport.${key}.meta.description`) });
  // Chess alone has its own share card; every other sport keeps the site-wide one (owner, 2026-12-15).
  return key === "chess" ? withChessShareImage(meta, title) : meta;
}

/**
 * A sport's page: the sport-page shape (docs/superpowers/specs/2026-11-16-product-pages-design.md §4). Cricket's demo
 * is the chase and its body is its own (it carries the app's phone screens and the offline section). Every other sport
 * shares one page body and brings a demo from its family: rally (badminton, table tennis, volleyball), goal (football,
 * hockey, ice hockey) or tennis. Each has its own rules from the engine, its own words and its own pictures. Chess is
 * the other body of its own: the sport runs two ways (Online Chess on Seazn, validated on Lichess, and over the board), so the page has a
 * band for each and the ticket's stub points at the online one (spec 2026-12-15-chess-sport-page-design.md §5).
 *
 * The H1 is the short line; the search words (cricket tournament, scoring, tables) sit in the lede and the <title>.
 * Offline scoring is claimed for the phone app only: it was proven there, and the web pad makes no such promise.
 */
export default async function SportPage({ params }: { params: Promise<{ lang: string; sport: string }> }) {
  const { lang, sport } = await params;
  if (!hasLocale(lang) || !isSportPage(sport)) notFound();
  const d = await getDictionary(lang, "marketing");
  const key = sportKeyOf(sport);
  const s = (k: string, vars?: Record<string, string | number>) => t(d, `sport.${key}.${k}`, vars);
  const shared = (key: string) => t(d, `product.shared.${key}`);
  const app = shared("appName");
  const appSentence = app.charAt(0).toUpperCase() + app.slice(1);

  if (key === "chess") {
    const img = (name: "HubM" | "HubD" | "RoundM" | "PadM" | "PairingM" | "RoomM" | "BoardM") => `chess${name}` as ProductImageKey;
    return (
      <MarketingShell variant="night-scroll" lang={lang}>
        <ProductPage
          breadcrumbs={[
            { name: "Seazn Sports", path: `/${lang}` },
            { name: t(d, "nav.sports"), path: `/${lang}/sports` },
            { name: t(d, `nav.sport.${key}` as never), path: `/${lang}/sports/${sport}` },
          ]}
        >
          <PageHero
            crumb={s("crumb")}
            title={<Accent text={s("h1")} />}
            lede={s("lede")}
            primary={{ label: s("try"), href: "#try" }}
            secondary={{ label: s("start"), href: SIGNUP }}
          >
            <DemoBand id="try" title={s("demo.title")} note={s("demo.note", { a: CHESS_PLAYERS.white, b: CHESS_PLAYERS.black })}>
              <ChessDemo labels={chessDemoLabels(d)} rules={CHESS_RULES} players={CHESS_PLAYERS} game={OPERA_GAME} />
            </DemoBand>
          </PageHero>

          <div className="mkp-chess-road">
            <Road
              title={s("road.title")}
              lede={s("road.lede")}
              steps={([["1", "HubM"], ["2", "RoundM"], ["3", "PadM"]] as const).map(([n, image]) => ({
                heading: s(`road.${n}.h`),
                who: s(`road.${n}.who`),
                body: s(`road.${n}.p`),
                image: img(image),
                caption: s(`road.${n}.cap`),
              }))}
            />
          </div>

          <SplitBand
            section="online"
            id="online"
            title={s("online.title")}
            lede={s("online.lede")}
            steps={(["1", "2", "3", "4"] as const).map((n) => ({ heading: s(`online.${n}.h`), body: s(`online.${n}.p`) }))}
            figures={[
              { image: img("RoomM"), caption: s("online.fig1") },
              { image: img("BoardM"), caption: s("online.fig2") },
            ]}
          />

          <SplitBand
            section="otb"
            id="otb"
            title={s("otb.title")}
            lede={s("otb.lede")}
            steps={(["1", "2", "3"] as const).map((n) => ({ heading: s(`otb.${n}.h`), body: s(`otb.${n}.p`) }))}
            figures={[
              { image: img("PadM"), caption: s("otb.fig1") },
              { image: img("PairingM"), caption: s("otb.fig2") },
            ]}
          />

          <Ticket
            title={s("ticket.title")}
            body={s("ticket.body")}
            kicker={s("ticket.kicker")}
            heading={s("ticket.heading")}
            rows={(["scoring", "tables", "formats", "extras"] as const).map((k) => ({ label: s(`ticket.${k}`), value: s(`ticket.${k}V`) }))}
            stub={{ top: s("ticket.stubTop"), big: s("ticket.stubBig"), bottom: s("ticket.stubBottom"), href: "#online" }}
          />

          <DemoClub title={shared("clubTitle")} text={s("club.text")} image={img("HubD")} imageAlt={s("club.alt")} href={DEMO_CLUB_HREF} linkLabel="Seazn Demo Club" />

          <Questions title={shared("questions")} items={(["1", "2", "3", "4", "5"] as const).map((n) => ({ q: s(`faq.${n}.q`), a: s(`faq.${n}.a`) }))} />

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

  if (key !== "cricket") {
    const sportKey = key as DemoSportKey;
    const sides = DEMO_SIDES[sportKey];
    const teams = { a: sides.a, b: sides.b };
    const img = (name: "HubM" | "PadM" | "McM" | "McD") => `${sportKey}${name}` as ProductImageKey;
    const demo = (RALLY_SPORTS as readonly string[]).includes(key) ? (
      <RallyDemo labels={rallyDemoLabels(d, key)} teams={teams} others={sides.others} rules={RALLY_RULES[key as RallySport]} />
    ) : (GOAL_SPORTS as readonly string[]).includes(key) ? (
      <GoalDemo labels={goalDemoLabels(d, key, GOAL_RULES[key as GoalSport].card)} teams={teams} others={sides.others} />
    ) : (
      <TennisDemo labels={tennisDemoLabels(d)} teams={teams} others={sides.others} rules={TENNIS_RULES} />
    );
    return (
      <MarketingShell variant="night-scroll" lang={lang}>
        <ProductPage
          breadcrumbs={[
            { name: "Seazn Sports", path: `/${lang}` },
            { name: t(d, "nav.sports"), path: `/${lang}/sports` },
            { name: t(d, `nav.sport.${key}` as never), path: `/${lang}/sports/${sport}` },
          ]}
        >
          <PageHero
            crumb={s("crumb")}
            title={<Accent text={s("h1")} />}
            lede={s("lede")}
            primary={{ label: s("try"), href: "#try" }}
            secondary={{ label: s("start"), href: SIGNUP }}
          >
            <DemoBand id="try" title={s("demo.title")} note={s("demo.note", teams)}>
              {demo}
            </DemoBand>
          </PageHero>

          <Road
            title={s("road.title")}
            lede={s("road.lede")}
            steps={([["1", "HubM"], ["2", "PadM"], ["3", "McM"]] as const).map(([n, image]) => ({
              heading: s(`road.${n}.h`),
              who: s(`road.${n}.who`),
              body: s(`road.${n}.p`),
              image: img(image),
              caption: s(`road.${n}.cap`),
            }))}
          />

          <Ticket
            title={s("ticket.title")}
            body={s("ticket.body")}
            kicker={s("ticket.kicker")}
            heading={s("ticket.heading")}
            rows={(["scoring", "tables", "formats", "extras"] as const).map((k) => ({ label: s(`ticket.${k}`), value: s(`ticket.${k}V`) }))}
            stub={{ top: s("ticket.stubTop"), big: s("ticket.stubBig"), bottom: s("ticket.stubBottom"), href: "/product/streaming" }}
          />

          <DemoClub title={shared("clubTitle")} text={s("club.text")} image={img("McD")} imageAlt={s("club.alt")} href={DEMO_CLUB_HREF} linkLabel="Seazn Demo Club" />

          <Questions title={shared("questions")} items={(["1", "2", "3", "4", "5"] as const).map((n) => ({ q: s(`faq.${n}.q`), a: s(`faq.${n}.a`) }))} />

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

  return (
    <MarketingShell variant="night-scroll" lang={lang}>
      <ProductPage
        breadcrumbs={[
          { name: "Seazn Sports", path: `/${lang}` },
          { name: t(d, "nav.sports"), path: `/${lang}/sports` },
          { name: t(d, `nav.sport.${key}` as never), path: `/${lang}/sports/${sport}` },
        ]}
        mobileApp={{ description: s("meta.description"), path: `/${lang}/sports/${sport}` }}
      >
        <PageHero
          crumb={s("crumb")}
          title={<Accent text={s("h1")} />}
          lede={s("lede")}
          primary={{ label: s("try"), href: "#try" }}
          secondary={{ label: s("start"), href: SIGNUP }}
        >
          <DemoBand id="try" title={s("demo.title")} note={s("demo.note", { team: DEMO_TEAMS.batting, target: CHASE.target })}>
            <ChaseDemo tiles={["pad", "matchCentre", "table", "stream"]} streamControls={false} labels={chaseDemoLabels(d, await getDictionary(lang, "public"))} teams={DEMO_TEAMS} ballsPerOver={BALLS_PER_OVER} />
          </DemoBand>
        </PageHero>

        <Road
          title={s("road.title")}
          lede={s("road.lede")}
          steps={([["1", "hubM"], ["2", "appPad2"], ["3", "mcM"]] as const).map(([n, image]) => ({
            heading: s(`road.${n}.h`),
            who: s(`road.${n}.who`),
            body: s(`road.${n}.p`),
            image,
            caption: s(`road.${n}.cap`),
          }))}
        />

        <PhoneRow
          title={s("phones.title")}
          lede={s("phones.lede")}
          items={([["1", "appPad2"], ["2", "appOut"], ["3", "appWide"], ["4", "appMore"]] as const).map(([n, image]) => ({
            image,
            heading: s(`phones.${n}.h`),
            body: s(`phones.${n}.p`),
          }))}
        />

        <SplitBand
          section="offline"
          title={s("offline.title")}
          lede={s("offline.lede", { app: appSentence })}
          steps={(["1", "2", "3"] as const).map((n) => ({ heading: s(`offline.${n}.h`), body: s(`offline.${n}.p`) }))}
          figures={[
            { image: "appOffline", caption: s("offline.fig1") },
            { image: "appOfflineHistory", caption: s("offline.fig2") },
          ]}
        />

        <Ticket
          title={s("ticket.title")}
          body={s("ticket.body")}
          kicker={s("ticket.kicker")}
          heading={s("ticket.heading")}
          rows={(["scoring", "tables", "rain", "ties"] as const).map((k) => ({ label: s(`ticket.${k}`), value: s(`ticket.${k}V`) }))}
          stub={{ top: s("ticket.stubTop"), big: s("ticket.stubBig"), bottom: s("ticket.stubBottom"), href: "/product/streaming" }}
        />

        <DemoClub title={shared("clubTitle")} text={s("club.text")} image="mcD" imageAlt={s("club.alt")} href={DEMO_CLUB_HREF} linkLabel="Seazn Demo Club" />

        <Questions title={shared("questions")} items={(["1", "2", "3", "4", "5"] as const).map((n) => ({ q: s(`faq.${n}.q`), a: s(`faq.${n}.a`) }))} />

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
