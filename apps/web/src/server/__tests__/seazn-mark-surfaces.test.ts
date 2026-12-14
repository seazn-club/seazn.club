// Plan limits PR 5, E1b: `api.write` and badge removal are STAFF-GRANTED, and the Seazn mark stays on every surface.
//
// There is no Enterprise plan to hold `dashboard.branding` or `api.write` any more. No self-serve plan grants either key (community,
// pro and the Event Pass all refuse them), so the one way to hold one is a staff `org_entitlement_overrides` row for ONE organisation. Three
// things follow, and this file proves each through the real producer, never a hand-built document:
//
//   1. a manage-scoped API key is refused (402, key `api.write`) until staff grant the override, and created once they do;
//   2. badge removal follows the `dashboard.branding` override, and only on the two public surfaces that read it (the /live footer and
//      the news share card; the org gate that feeds them and the hub payload carry the same fact);
//   3. THE REGRESSION: the mark renders on every surface that draws it, for Community, Pro and Community + Event Pass.
//
// THE SURFACE TABLE (plan Step 0, Q5; re-pinned at build). One row per surface that draws the mark, each with a DRIVER that produces the
// surface's real output (a server component rendered to markup, a route handler's `ImageResponse` tree, the PDF's own bytes, the broadcast
// description the YouTube port received) and a MATCHER whose expected text is taken from the dictionaries or the brand, never from the code
// that draws it (TEST-STRATEGY: never derive an expected value from the code under test).
//
//   #  surface                                   gate                    driver
//   1  /live footer (every /live page)           org.branded             `PublicOrgLayout` rendered to markup
//   2  org.branded (the gate itself)             dashboard.branding      `getPublicOrg(slug).org.branded`
//   3  news share card, OG image + story PNG     org.branded             both route handlers, `next/og` captured
//   4  competition hub payload                   org.branded             `loadCompetitionHub(.., { uncached })`
//   5  embed widgets                             none (needs embeds)     `EmbedWidgetPage` rendered to markup
//   6  stream overlay watermark                  none, no org input      `OverlayStage`, every design
//   7  match poster                              none                    `loadMatchPosterModel` + `MatchPoster`
//   8  competition poster PDF                    none                    the route's PDF bytes, text decoded
//   9  every email                               none, no org input      `magicLinkTemplate` through `renderEmail`
//  10  YouTube broadcast description             none                    `prepareYoutubeBroadcast` into the fake port
//  11  every QR code                             none, no org input      `seaznQrSvg` with the logo
//  12  Seazn Games pages                          none, no org at all     `/games` and `/games/[slug]` rendered to markup
//
// Rows 1-4 are the GATED ones: a staff `dashboard.branding` override hides them and nothing else. Rows 5 and 7-8 and 10 take an organisation
// and are asserted for every plan context AND under the override (the positive pair). Rows 6, 9 and 11 take no organisation at all, so no plan
// can reach them; row 12 is not organisation-scoped. Each of those is asserted ONCE, with that reason (a driver run three times over the same
// input would be three counts of one check). Row 5 exists only where the embed door is open (`embeds.enabled`: a Community org has no embed
// to carry a mark), which the test READS from the resolver instead of typing it.
//
// Another sport: the surface drivers are sport-blind except row 6, which sweeps every design the overlay table can hand out; the rig's
// division is a generic league (the mark does not read a sport rule).
//
// Real Postgres required; skipped without DATABASE_URL.
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// `unstable_cache` needs Next's incremental cache; every public read goes through it. Passthrough, as the hub suites do.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));
// next/font/google needs the Next build pipeline; the layout only uses the returned CSS-variable name.
vi.mock("next/font/google", () => ({
  Barlow_Condensed: () => ({ variable: "--ps-font-display", className: "" }),
}));
// Both news routes build an `ImageResponse` from `PostShareCard`; the constructor is captured so the TREE can be rendered to markup.
const captured = vi.hoisted(() => ({ tree: null as unknown }));
vi.mock("next/og", () => ({
  ImageResponse: class {
    constructor(tree: unknown) {
      captured.tree = tree;
    }
  },
}));
// MarketingShell nests async server components (nav, footer) that cannot render through react-dom/server; the mark is the page's own.
vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => createElement("div", null, children),
}));
// The game player is a client island; the mark is in the page chrome around it.
vi.mock("@/app/games/[slug]/game-player", () => ({ GamePlayer: () => null }));
const sentry = vi.hoisted(() => ({ captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: sentry.captureError }));

import enPublic from "@/dictionaries/en/public.json";
import enUi from "@/dictionaries/en/ui.json";
import { sql } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { getDictionary, t } from "@/lib/i18n";
import { featureReason } from "@/lib/feature-copy";
import { magicLinkTemplate } from "@/lib/email-templates/magic-link";
import { SEAZN_QR_LOGO_PATH, seaznQrSvg } from "@/lib/seazn-qr";
import { siteOrigin } from "@/lib/site-origin";
import { PaymentRequiredError } from "@/lib/errors";
import { getPublicOrg } from "@/server/public-site/data";
import { loadCompetitionHub } from "@/server/public-site/competition-hub";
import { loadMatchPosterModel } from "@/server/og/match-poster-data";
import { MatchPoster } from "@/server/og/match-poster";
import { createApiKey } from "@/server/usecases/api-keys";
import { createPost } from "@/server/usecases/org-posts";
import { divisionRig } from "@/server/usecases/__tests__/_rig";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { connect } from "@/server/youtube/__tests__/_connect-rig";
import { FakeYouTube } from "@/server/youtube/fake";
import { prepareYoutubeBroadcast } from "@/server/youtube/prepare";
import { OverlayStage, type OverlayStageProps } from "@/components/overlay/overlay-stage";
import { DESIGN_BY_SPORT } from "@/components/overlay/designs";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import PublicOrgLayout from "@/app/(public)/live/[orgSlug]/layout";
import NewsOg from "@/app/(public)/live/[orgSlug]/news/[postSlug]/opengraph-image";
import { GET as storyPng } from "@/app/(public)/live/[orgSlug]/news/[postSlug]/story.png/route";
import EmbedWidgetPage from "@/app/embed/divisions/[id]/[widget]/page";
import { GET as posterPdf } from "@/app/(public)/live/[orgSlug]/[competitionSlug]/poster.pdf/route";
import GamesPage from "@/app/games/page";
import GamePage from "@/app/games/[slug]/page";
import { GAMES } from "@/games/registry";

const HAS_DB = !!process.env.DATABASE_URL;

/** The surface table's size (plan Step 0, Q5). A sweep that reports fewer surfaces than the table has dropped one. */
const TABLE_ROWS = 12;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

// A sealed refresh token (YOUTUBE_TOKEN_KEK) and a pooled key (RELAY_KEK) are needed by the YouTube connect rig, as in prepare.test.ts.
const KEKS = ["YOUTUBE_TOKEN_KEK", "RELAY_KEK"] as const;
const savedKeks = Object.fromEntries(KEKS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  for (const k of KEKS) process.env[k] = randomBytes(32).toString("hex");
});
afterAll(() => {
  for (const k of KEKS) {
    if (savedKeks[k] === undefined) delete process.env[k];
    else process.env[k] = savedKeks[k];
  }
});

// ---- the worlds -----------------------------------------------------------------------------------------------------------------------

/** One organisation with a public competition, a started division with fixtures, a published post and a connected YouTube channel. */
interface World {
  label: string;
  orgId: string;
  orgSlug: string;
  orgName: string;
  userId: string;
  compId: string;
  compSlug: string;
  compName: string;
  divisionId: string;
  divisionSlug: string;
  fixtureId: string;
  postSlug: string;
  postTitle: string;
  targetId: string;
  /** A staff `dashboard.branding` override is on this organisation. */
  overridden: boolean;
}

const uniq = () => randomUUID().slice(0, 8);

async function setBrandingOverride(orgId: string, value: boolean | null): Promise<void> {
  if (value === null) await sql`delete from org_entitlement_overrides where org_id = ${orgId} and feature_key = 'dashboard.branding'`;
  else
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
      values (${orgId}, 'dashboard.branding', ${value}, 'test: staff grant of badge removal')
      on conflict (org_id, feature_key) do update set bool_value = ${value}, int_value = null`;
  await invalidateOrgEntitlements(orgId);
}

async function seedWorld(label: string, o: { plan: "community" | "pro"; pass?: boolean; override?: boolean }): Promise<World> {
  const { auth } = await seedOrg(o.plan);
  const rig = await divisionRig(auth, { entrants: 2 });
  const [ids] = await sql<
    { org_slug: string; org_name: string; comp_id: string; comp_slug: string; comp_name: string; div_slug: string; locale: string }[]
  >`
    select o.slug as org_slug, o.name as org_name, c.id as comp_id, c.slug as comp_slug, c.name as comp_name, d.slug as div_slug,
           o.default_locale as locale
      from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id
     where d.id = ${rig.divisionId}`;
  // The mark's expected words are the English dictionary's: every world is an English org, and that is a premise, not an assumption.
  expect(ids!.locale, `${label}: the org's locale`).toBe("en");
  if (o.pass) await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${ids!.comp_id}, ${auth.orgId}, 'event_pass')`;
  if (o.override) await setBrandingOverride(auth.orgId, true);
  await invalidateOrgEntitlements(auth.orgId);

  const postTitle = `Mark probe ${uniq()}`;
  const post = await createPost(auth, auth.orgId, { title: postTitle, kind: "announcement" });
  await sql`update org_posts set status = 'published', published_at = now() where id = ${post.id}`;

  const channel = await connect({ auth, orgId: auth.orgId, userId: auth.userId! });
  return {
    label,
    orgId: auth.orgId,
    orgSlug: ids!.org_slug,
    orgName: ids!.org_name,
    userId: auth.userId!,
    compId: ids!.comp_id,
    compSlug: ids!.comp_slug,
    compName: ids!.comp_name,
    divisionId: rig.divisionId,
    divisionSlug: ids!.div_slug,
    fixtureId: rig.fixtureIds[0]!,
    postSlug: post.slug,
    postTitle,
    targetId: channel.targetId,
    overridden: o.override === true,
  };
}

// ---- drivers: the real output of each surface -----------------------------------------------------------------------------------------

const textOf = (html: string) => html.replace(/<[^>]+>/g, "");

/** What a driver hands back. `rendered` is the proof the output is THIS organisation's (a name in it), so a matcher cannot pass on empty
 *  output; `shown` is the matcher's verdict on the mark; `evidence` is what the failure message quotes. */
interface Drove {
  rendered: boolean;
  shown: boolean;
  evidence: string;
}

/** The `PostShareCard` tree a news route built, as markup. */
function captureNews(): string {
  if (!captured.tree) throw new Error("the news route never constructed an ImageResponse");
  return renderToStaticMarkup(captured.tree as ReactElement);
}

/** pdfkit draws with the 14 standard unembedded fonts, so each content stream inflates and its hex Tj/TJ operands decode as windows-1252
 *  (the poster route's own suite documents why this is sound). One entry per drawn line. */
function pdfLines(pdf: Buffer): string[] {
  const raw = pdf.toString("latin1");
  const decoder = new TextDecoder("windows-1252");
  const hexRun = (segment: string) => {
    let out = "";
    for (const hm of segment.matchAll(/<([0-9A-Fa-f]+)>/g)) out += decoder.decode(Buffer.from(hm[1]!, "hex"));
    return out;
  };
  const lines: string[] = [];
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let content: string;
    try {
      content = zlib.inflateSync(Buffer.from(m[1]!, "latin1")).toString("latin1");
    } catch {
      continue; // an image XObject, not a text stream
    }
    for (const am of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
      const line = hexRun(am[1]!);
      if (line) lines.push(line);
    }
    for (const tm of content.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)) lines.push(decoder.decode(Buffer.from(tm[1]!, "hex")));
  }
  return lines;
}

const drive = {
  /** 1 — the /live footer, through the real layout over the real org read. */
  async footer(w: World): Promise<Drove> {
    const tree = (await PublicOrgLayout({ children: createElement("p", null, "(page)"), params: Promise.resolve({ orgSlug: w.orgSlug }) })) as ReactElement;
    const text = textOf(renderToStaticMarkup(tree));
    const wordmark = t(await getDictionary("en", "public"), "layout.poweredBy", { brand: "Seazn Club" });
    const attribution = `${t(await getDictionary("en", "public"), "layout.attribution")} →`;
    return { rendered: text.includes(w.orgName), shown: text.includes(wordmark) && text.includes(attribution), evidence: text.slice(-160) };
  },

  /** 2 — the gate itself: `branded` is TRUE when the mark is removed. */
  async gate(w: World): Promise<Drove> {
    const data = await getPublicOrg(w.orgSlug);
    return { rendered: data?.org.name === w.orgName, shown: data?.org.branded === false, evidence: `branded=${String(data?.org.branded)}` };
  },

  /** 3 — both routes that draw the card: the OG image and the downloadable story. */
  async news(w: World): Promise<Drove> {
    const params = Promise.resolve({ orgSlug: w.orgSlug, postSlug: w.postSlug });
    const badge = t(await getDictionary("en", "public"), "news.card.liveOn", { brand: "seazn.club" });
    captured.tree = null;
    await NewsOg({ params });
    const og = captureNews();
    captured.tree = null;
    await storyPng(new Request("https://seazn.club/x"), { params });
    const story = captureNews();
    return {
      rendered: og.includes(w.postTitle) && story.includes(w.postTitle),
      shown: og.includes(badge) && story.includes(badge),
      evidence: `og=${og.includes(badge)} story=${story.includes(badge)}`,
    };
  },

  /** 4 — the hub document's own flag. */
  async hub(w: World): Promise<Drove> {
    const doc = await loadCompetitionHub(w.orgSlug, w.compSlug, new Date(), { uncached: true });
    return { rendered: doc?.competitionId === w.compId, shown: doc?.branded === false, evidence: `branded=${String(doc?.branded)}` };
  },

  /** 5 — the embed page, or "closed" where the embed door is shut (a 404). */
  async embed(w: World): Promise<Drove | "closed"> {
    let tree: ReactElement;
    try {
      tree = (await EmbedWidgetPage({ params: Promise.resolve({ id: w.divisionId, widget: "standings" }) })) as ReactElement;
    } catch (err) {
      if (String((err as { digest?: unknown }).digest ?? err).includes("404")) return "closed";
      throw err;
    }
    const html = renderToStaticMarkup(tree);
    const label = t(await getDictionary("en", "public"), "layout.attribution");
    return { rendered: html.length > 0, shown: textOf(html).includes(`${label} →`) && html.includes("utm_source=embed"), evidence: html.slice(-200) };
  },

  /** 7 — the match poster, through its loader and its renderer. */
  async poster(w: World): Promise<Drove> {
    const model = await loadMatchPosterModel(w.orgSlug, w.compSlug, w.divisionSlug, w.fixtureId);
    if (!model) return { rendered: false, shown: false, evidence: "no poster model" };
    const text = textOf(renderToStaticMarkup(createElement(MatchPoster, { model, size: "og" })));
    const mark = t(await getDictionary("en", "public"), "layout.poweredBy", { brand: "seazn" });
    return { rendered: text.includes(w.compName), shown: text.includes(mark), evidence: text.slice(-160) };
  },

  /** 8 — the competition poster PDF: the footer is a line of its own, "seazn.club". */
  async pdf(w: World): Promise<Drove> {
    const res = await posterPdf(new Request(`https://seazn.club/live/${w.orgSlug}/${w.compSlug}/poster.pdf`), {
      params: Promise.resolve({ orgSlug: w.orgSlug, competitionSlug: w.compSlug }),
    });
    const lines = pdfLines(Buffer.from(await res.arrayBuffer()));
    // The poster sets the competition's title in capitals, so that is the proof the PDF is this org's own.
    return { rendered: lines.some((l) => l.includes(w.compName.toUpperCase())), shown: lines.includes("seazn.club"), evidence: lines.slice(-4).join(" | ") };
  },

  /** 10 — the description the YouTube port was handed for a match of this org. */
  async youtube(w: World, fake: FakeYouTube): Promise<Drove> {
    const prepared = await prepareYoutubeBroadcast(
      { orgId: w.orgId, fixtureId: w.fixtureId, targetId: w.targetId, now: new Date(), startCause: "organiser" },
      fake,
    );
    if (!prepared) throw new Error("prepare answered null for an API destination");
    const [row] = await sql<{ yt_broadcast_id: string }[]>`select yt_broadcast_id from youtube_broadcasts where id = ${prepared.broadcastId}`;
    const description = fake.inspectBroadcast(row!.yt_broadcast_id)!.description;
    const footer = `${enUi["streaming.youtube.broadcast.scoredLive"]} · ${siteOrigin()}`;
    return { rendered: description.length > 0, shown: description.endsWith(footer), evidence: description.slice(-120) };
  },
};

// ---- the sweeps -----------------------------------------------------------------------------------------------------------------------

/** The gated rows: a staff override hides them. The mark is SHOWN iff no override is on. */
const GATED = [
  { row: 1, name: "/live footer", run: drive.footer },
  { row: 2, name: "org.branded gate", run: drive.gate },
  { row: 3, name: "news share card (OG + story)", run: drive.news },
  { row: 4, name: "competition hub payload", run: drive.hub },
] as const;

/** Rows that take an organisation and are always on. */
const ALWAYS_ON = [
  { row: 7, name: "match poster", run: drive.poster },
  { row: 8, name: "competition poster PDF", run: drive.pdf },
] as const;

describe.skipIf(!HAS_DB)("the Seazn mark stays on every surface; badge removal and api.write are staff-granted (plan limits PR 5, E1b)", () => {
  let worlds: { community: World; pro: World; pass: World; overridden: World };

  beforeAll(async () => {
    worlds = {
      community: await seedWorld("Community", { plan: "community" }),
      pro: await seedWorld("Pro", { plan: "pro" }),
      pass: await seedWorld("Community + Event Pass", { plan: "community", pass: true }),
      overridden: await seedWorld("Pro + staff dashboard.branding", { plan: "pro", override: true }),
    };
  }, 300_000);

  /** Run every organisation-scoped row for one world; `expectGatedShown` is the rulebook answer for rows 1-4. */
  async function sweepWorld(w: World, expectGatedShown: boolean, tally: { surfaces: Set<number>; cases: number; closed: number }): Promise<void> {
    const where = (row: number, name: string) => `${w.label} · row ${row} ${name}`;
    for (const s of GATED) {
      const r = await s.run(w);
      expect(r.rendered, `${where(s.row, s.name)}: the driver produced this org's own output`).toBe(true);
      // Soft: a regression reports EVERY surface it hid, not only the first one the loop reaches.
      expect.soft(r.shown, `${where(s.row, s.name)}: ${r.evidence}`).toBe(expectGatedShown);
      tally.surfaces.add(s.row);
      tally.cases++;
    }
    for (const s of ALWAYS_ON) {
      const r = await s.run(w);
      expect(r.rendered, `${where(s.row, s.name)}: the driver produced this org's own output`).toBe(true);
      expect.soft(r.shown, `${where(s.row, s.name)}: ${r.evidence}`).toBe(true);
      tally.surfaces.add(s.row);
      tally.cases++;
    }
    const fake = new FakeYouTube();
    const yt = await drive.youtube(w, fake);
    expect(yt.rendered, `${where(10, "YouTube description")}: a description was sent`).toBe(true);
    expect(yt.shown, `${where(10, "YouTube description")}: ${yt.evidence}`).toBe(true);
    tally.surfaces.add(10);
    tally.cases++;

    // Row 5: only where the embed door is open. Whether it is open is the resolver's answer, read here; both arms are asserted.
    const open = await hasFeature(w.orgId, "embeds.enabled", w.compId);
    const embed = await drive.embed(w);
    if (embed === "closed") {
      expect(open, `${where(5, "embed")}: the page 404s only where the resolver says embeds are off`).toBe(false);
      tally.closed++;
    } else {
      expect(open, `${where(5, "embed")}: the page renders only where the resolver says embeds are on`).toBe(true);
      expect(embed.shown, `${where(5, "embed")}: ${embed.evidence}`).toBe(true);
      tally.surfaces.add(5);
      tally.cases++;
    }
  }

  it("every org-scoped surface draws the mark for Community, Pro and Community + Event Pass, and the platform surfaces draw it once (surfaces=N cases=M)", async () => {
    const tally = { surfaces: new Set<number>(), cases: 0, closed: 0 };
    for (const w of [worlds.community, worlds.pro, worlds.pass]) await sweepWorld(w, true, tally);

    // The platform rows. Each takes no organisation (6, 9, 11) or is not organisation-scoped (12): asserted once, with that reason.
    // 6 — the stream overlay: the core draws one watermark on every design the table can hand out (a sport per design).
    const sportPerDesign = [...new Map([...Object.entries(DESIGN_BY_SPORT)].map(([sport, d]) => [d, sport])).entries()];
    expect(sportPerDesign.length, "anti-vacuity: the overlay has designs").toBeGreaterThan(0);
    const live: OverlayLiveData = { status: "in_play", summary: null, outcome: null, lastSeq: 3, venueTz: "Europe/London", matchStartedAtMs: Date.now() };
    for (const [design, sportKey] of sportPerDesign) {
      const props: OverlayStageProps = {
        fixtureId: "f1",
        initial: live,
        realtime: false,
        sportKey,
        sides: [{ id: "home", name: "Dev Patel" }, { id: "away", name: "Arjun Mehta" }],
        startLabel: "Sat 14:30 BST",
        dict: enPublic as unknown as Record<string, string>,
        decidedTemplates: decidedOutcomeTemplates((k) => k),
      };
      const html = renderToStaticMarkup(createElement(OverlayStage, props));
      expect(html, `row 6 ${design.id}/${sportKey}: the overlay rendered`).toContain('data-testid="ovl-root"');
      expect(html, `row 6 ${design.id}/${sportKey}: the watermark`).toContain('data-testid="ovl-watermark"');
      expect(html, `row 6 ${design.id}/${sportKey}: it reads the product's name`).toContain(`alt="${enPublic["overlay.watermark.alt"]}"`);
      tally.cases++;
    }
    tally.surfaces.add(6);

    // 9 — every email: the masthead wordmark and the footer line, from the one composer.
    const mail = magicLinkTemplate("https://seazn.club/x", await getDictionary("en", "emails")).html;
    expect(mail, "row 9: the masthead wordmark").toMatch(/Seazn(?:&nbsp;|\s)<span[^>]*>Club<\/span>/);
    expect(mail, "row 9: the footer line").toMatch(/&copy;\s*\d{4}\s*Seazn Club/);
    tally.surfaces.add(9);
    tally.cases++;

    // 11 — every QR: the symbol carries the app icon, and the file it points at is the real PNG.
    const svg = seaznQrSvg("https://seazn.club/live/x", { logoHref: SEAZN_QR_LOGO_PATH });
    const href = /<image href="([^"]+)"/.exec(svg)?.[1];
    expect(href, "row 11: the QR draws an <image>").toBeDefined();
    const file = join(process.cwd(), "public", href!);
    expect(existsSync(file), `row 11: ${href} is a real file under public/`).toBe(true);
    expect(readFileSync(file).subarray(0, 8).toString("hex"), "row 11: and a PNG").toBe("89504e470d0a1a0a");
    tally.surfaces.add(11);
    tally.cases++;

    // 12 — Seazn Games: not organisation-scoped (no org exists on these pages), so asserted once. The listing and a game's own page.
    const live1 = GAMES.find((g) => g.status === "live");
    expect(live1, "row 12: a live game exists to draw").toBeDefined();
    const wordmark = "Powered by Seazn Club";
    const listing = renderToStaticMarkup((await Promise.resolve(GamesPage())) as ReactElement);
    expect(textOf(listing), "row 12: the /games listing").toContain(wordmark);
    expect(listing, "row 12: and it links home").toContain(`href="${siteOrigin()}/"`);
    const game = renderToStaticMarkup((await GamePage({ params: Promise.resolve({ slug: live1!.slug }) })) as ReactElement);
    expect(textOf(game), "row 12: a game's page").toContain(wordmark);
    tally.surfaces.add(12);
    tally.cases += 2;

    // Anti-vacuity: the counts are printed, and a table that lost a surface or a sweep that checked nothing is a FAILURE.
    console.info(`seazn-mark-surfaces: surfaces=${tally.surfaces.size} cases=${tally.cases} (embed closed for ${tally.closed} world)`);
    expect(tally.surfaces.size, "every row of the surface table was driven").toBeGreaterThanOrEqual(TABLE_ROWS);
    expect(tally.cases).toBeGreaterThan(0);
    // The embed's two arms are BOTH witnessed: closed for Community, open for Pro and the pass world.
    expect(tally.closed, "the embed door is shut for Community and open for the others").toBe(1);
  }, 300_000);

  it("the positive pair: a staff dashboard.branding override hides rows 1-4 and still shows every other org-scoped row (5, 7, 8, 10)", async () => {
    const tally = { surfaces: new Set<number>(), cases: 0, closed: 0 };
    await sweepWorld(worlds.overridden, false, tally);
    // Every gated row was driven and found HIDDEN (an override that hid nothing would pass the sweep above too), and the always-on rows ran.
    expect([...tally.surfaces].sort((a, b) => a - b), "rows 1-4 hidden, 5 and 7-8 and 10 still shown").toEqual([1, 2, 3, 4, 5, 7, 8, 10]);
    console.info(`seazn-mark-surfaces (override pair): surfaces=${tally.surfaces.size} cases=${tally.cases}`);
    expect(tally.cases).toBe(8);
  }, 300_000);

  it("badge removal follows the dashboard.branding override, through a grant, a second read, a withdrawal and a delete", async () => {
    const w = worlds.community;
    const footerShown = async () => (await drive.footer(w)).shown;
    const gateRemoved = async () => (await getPublicOrg(w.orgSlug))!.org.branded;
    const steps: [string, () => Promise<void>, boolean][] = [
      ["no override (Community)", async () => setBrandingOverride(w.orgId, null), true],
      ["staff grant", async () => setBrandingOverride(w.orgId, true), false],
      ["a second read answers the same", async () => undefined, false],
      ["staff withdraw (false, not deleted)", async () => setBrandingOverride(w.orgId, false), true],
      ["staff grant again", async () => setBrandingOverride(w.orgId, true), false],
      ["the override row deleted", async () => setBrandingOverride(w.orgId, null), true],
    ];
    let checked = 0;
    try {
      for (const [name, act, shown] of steps) {
        await act();
        expect(await footerShown(), `${name}: the footer's mark`).toBe(shown);
        expect(await gateRemoved(), `${name}: org.branded is the inverse`).toBe(!shown);
        expect(await hasFeature(w.orgId, "dashboard.branding"), `${name}: the resolver agrees`).toBe(!shown);
        checked++;
      }
    } finally {
      await setBrandingOverride(w.orgId, null);
    }
    expect(checked).toBe(steps.length);
    expect(checked).toBeGreaterThan(0);
    // The same on Pro: nothing about the plan grants it, so the override is the only thing that moves it.
    const pro = worlds.pro;
    expect((await drive.footer(pro)).shown, "Pro, no override").toBe(true);
    await setBrandingOverride(pro.orgId, true);
    try {
      expect((await drive.footer(pro)).shown, "Pro, override on").toBe(false);
    } finally {
      await setBrandingOverride(pro.orgId, null);
    }
    expect((await drive.footer(pro)).shown, "Pro, override gone").toBe(true);
  }, 300_000);

  it("a manage-scoped key is 402 without an api.write override and created with one", async () => {
    // Pro holds `api.access` (read keys) and not `api.write`: the 402 names the key, and a staff row is the only way past it.
    const { auth } = await seedOrg("pro");
    const refused = async (scopes: string[]) => {
      try {
        await createApiKey(auth, { name: "probe", scopes: scopes as never });
      } catch (err) {
        return err;
      }
      return null;
    };
    expect(await hasFeature(auth.orgId, "api.access"), "premise: Pro holds api.access").toBe(true);
    expect(await hasFeature(auth.orgId, "api.write"), "premise: and not api.write").toBe(false);

    // A read key needs no override (the positive pair: the 402 below is about the scope, not about the plan).
    const read = await createApiKey(auth, { name: "reader", scopes: ["read"] });
    expect(read.scopes).toEqual(["read"]);

    let checked = 0;
    for (const scopes of [["manage"], ["score"], ["read", "manage"]]) {
      const err = await refused(scopes);
      expect(err, `${scopes.join("+")}: refused without the override`).toBeInstanceOf(PaymentRequiredError);
      expect((err as PaymentRequiredError).status).toBe(402);
      expect((err as PaymentRequiredError).featureKey, "the refusal names the key").toBe("api.write");
      checked++;
    }
    // What a customer is told for that key is the staff-granted sentence: a conversation, never a price.
    expect(featureReason("api.write")).toMatch(/Contact us/);

    const grant = async (value: boolean | null) => {
      if (value === null) await sql`delete from org_entitlement_overrides where org_id = ${auth.orgId} and feature_key = 'api.write'`;
      else
        await sql`
          insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
          values (${auth.orgId}, 'api.write', ${value}, 'test: staff grant')
          on conflict (org_id, feature_key) do update set bool_value = ${value}`;
      await invalidateOrgEntitlements(auth.orgId);
    };
    await grant(true);
    const manage = await createApiKey(auth, { name: "writer", scopes: ["manage"] });
    expect(manage.scopes, "created with the override").toEqual(["manage"]);
    expect(manage.secret.length).toBeGreaterThan(0);
    checked++;
    // After a withdrawal the refusal is back (the sequence, not just the grant).
    await grant(false);
    expect(await refused(["manage"]), "withdrawn: refused again").toBeInstanceOf(PaymentRequiredError);
    await grant(null);
    expect(await refused(["manage"]), "deleted: refused still").toBeInstanceOf(PaymentRequiredError);
    checked += 2;
    expect(checked).toBe(6);
  }, 120_000);
});
