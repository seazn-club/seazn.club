// /sports/{sport}, rendered: the sport-page shape (cricket first), and the guard that any other slug is a 404.
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { LOCALES } from "@/lib/i18n-constants";
import { SPORT_PAGES, isSportPage } from "@/lib/marketing/sport-pages";
import { navHrefs } from "@/lib/marketing/product-nav";
import { GOAL_RULES, GOAL_SPORTS } from "@/lib/marketing/goal-rules";
import { RALLY_RULES, type RallySport } from "@/lib/marketing/rally-rules";
import { TENNIS_RULES } from "@/lib/marketing/tennis-rules";
import en from "@/dictionaries/en/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { h1Of, renderPage, sectionOrder, textOf } from "../../product/__tests__/_render";

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));

const DICTS: Record<string, Record<string, string>> = { en, fr, es, nl };
const { default: Page, generateMetadata, generateStaticParams } = await import("../[sport]/page");
const plain = (s: string) => s.replace(/\*/g, "");

describe("/sports/cricket", () => {
  it.each(LOCALES.map((l) => [l]))("%s: h1 is the short line; the search words are in the title and the lede", async (lang) => {
    const html = await renderPage(Page, { lang, sport: "cricket" });
    const d = DICTS[lang]!;
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(d["sport.cricket.h1"]!));
    const meta = await generateMetadata({ params: Promise.resolve({ lang, sport: "cricket" }) });
    expect(JSON.stringify(meta.title)).toContain(d["sport.cricket.meta.title"]!);
    // The search words: the sport and "tournament" are named in both the <title> and the lede the page renders.
    const SEARCH = /(cricket|críquet).*(tournament|tournoi|torneo|toernooi)|(tournament|tournoi|torneo|toernooi).*(cricket|críquet)/i;
    expect(d["sport.cricket.meta.title"]!).toMatch(SEARCH);
    expect(d["sport.cricket.lede"]!).toMatch(SEARCH);
    const text = textOf(html);
    expect(text).toContain(d["sport.cricket.lede"]!);
    expect(text).not.toMatch(/(sport|product)\.[a-z]+\.[a-zA-Z0-9.]+\b(?<!\.png)/);
    expect(text).not.toMatch(/\{[a-z]+\}/);
  });

  it("sections come in the sport-page order", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "cricket" });
    expect(sectionOrder(html)).toEqual(["hero", "demo", "road", "phones", "offline", "ticket", "club", "questions", "closing"]);
    // Nothing between the closing call and the footer: no second list of product links.
    expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);
  });

  it("the offline section names the app, in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const html = await renderPage(Page, { lang, sport: "cricket" });
      const off = html.slice(html.indexOf('data-section="offline"'), html.indexOf('data-section="ticket"'));
      const app = DICTS[lang]!["product.shared.appName"]!;
      expect(textOf(off).toLowerCase(), lang).toContain(app.toLowerCase());
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the stream upsell links to the streaming page", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "cricket" });
    const ticket = html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'));
    expect(ticket).toContain('href="/product/streaming"');
  });

  it("the demo shows all four screens and quotes no price", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "cricket" });
    for (const tile of ["pad", "matchCentre", "table", "stream"]) expect(html, tile).toContain(`data-testid="chase-tile-${tile}"`);
    expect(textOf(html)).not.toMatch(/[$£€]\s?\d/);
  });

  it("the stream tile is the cricket broadcast design: batters, plate and bowler on one strip", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "cricket" });
    const tile = html.slice(html.indexOf('data-testid="chase-tile-stream"'));
    expect(tile.match(/data-testid="chase-batter"/g)).toHaveLength(2);
    for (const id of ["chase-strip", "chase-plate", "chase-bowler", "chase-stream-score", "chase-chips"]) expect(tile, id).toContain(`data-testid="${id}"`);
  });

  it("the stream upsell names the cricket broadcast design, in every locale", async () => {
    // Cricket is the one sport with a full broadcast design; the stub says so in the locale's own words.
    const DESIGN = { en: /cricket broadcast design/, nl: /cricketontwerp/, fr: /habillage cricket/, es: /diseño de críquet/ } as const;
    let checked = 0;
    for (const lang of LOCALES) {
      const d = DICTS[lang]!;
      const html = await renderPage(Page, { lang, sport: "cricket" });
      const ticket = html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'));
      expect(textOf(ticket), lang).toContain(d["sport.cricket.ticket.stubBottom"]!);
      expect(d["sport.cricket.ticket.stubBottom"]!, lang).toMatch(DESIGN[lang as keyof typeof DESIGN]);
      checked++;
    }
    expect(checked).toBe(LOCALES.length);
  });
});

// Chess: the page with two halves (Online Chess, played on Seazn and validated on Lichess, and over the board), its own body and its own demo island.
describe("/sports/chess", () => {
  const CHESS = /(chess|ajedrez|échecs|schaak).*(tournament|tournoi|torneo|toernooi)|(tournament|tournoi|torneo|toernooi).*(chess|ajedrez|échecs|schaak)/i;

  it.each(LOCALES.map((l) => [l]))("%s: one h1, the search words in the title and the lede, no leaked key or placeholder", async (lang) => {
    const html = await renderPage(Page, { lang, sport: "chess" });
    const d = DICTS[lang]!;
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(d["sport.chess.h1"]!));
    const meta = await generateMetadata({ params: Promise.resolve({ lang, sport: "chess" }) });
    expect(JSON.stringify(meta.title)).toContain(d["sport.chess.meta.title"]!);
    expect(d["sport.chess.meta.title"]!).toMatch(CHESS);
    expect(d["sport.chess.lede"]!).toMatch(CHESS);
    const text = textOf(html);
    expect(text).toContain(d["sport.chess.lede"]!);
    expect(text).not.toMatch(/(sport|product)\.[a-z]+\.[a-zA-Z0-9.]+\b(?<!\.webp)/);
    expect(text).not.toMatch(/\{[a-zA-Z]+\}/);
  });

  it("sections come in the chess order, with nothing after the closing call", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    expect(sectionOrder(html)).toEqual(["hero", "demo", "road", "online", "otb", "ticket", "club", "questions", "closing"]);
    expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);
  });

  it("every picture is a chess one, drawn at least six times, and chess has no phone-app screens", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    const srcs = [...html.matchAll(/<img\b[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]!);
    expect(srcs.length).toBeGreaterThanOrEqual(6);
    for (const src of srcs) expect(src.startsWith("/marketing/product/chess-"), src).toBe(true);
    // The road, the online band (two figures), the over-the-board band (two) and the proof block: the exact set.
    expect(srcs.map((s) => s.split("/").pop()!.replace(/\.webp.*$/, "")).sort()).toEqual(
      ["chess-hub-m", "chess-round-m", "chess-pad-m", "chess-room-m", "chess-board-m", "chess-pad-m", "chess-pairing-m", "chess-hub-d"].sort(),
    );
    expect(sectionOrder(html)).not.toContain("phones");
  });

  it("the online band is Online Chess and nothing the product does not promise, in every locale", async () => {
    let checked = 0;
    for (const lang of LOCALES) {
      const html = await renderPage(Page, { lang, sport: "chess" });
      const online = html.slice(html.indexOf('data-section="online"'), html.indexOf('data-section="otb"'));
      const text = textOf(online);
      expect(text, lang).toContain(plain(DICTS[lang]!["sport.chess.online.title"]!));
      expect(text, lang).not.toMatch(/256|[$£€]\s?\d|arbiter|league|ladder/i);
      expect(online.split("<li>").length - 1, lang).toBe(4);
      expect(online.split("<figure").length - 1, lang).toBe(2);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the over-the-board band has three steps and two figures", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    const otb = html.slice(html.indexOf('data-section="otb"'), html.indexOf('data-section="ticket"'));
    expect(otb.split("<li>").length - 1).toBe(3);
    expect(otb.split("<figure").length - 1).toBe(2);
  });

  it("the demo's one link, under its card, lands on the over-the-board band: the link and its target both exist", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    const demo = html.slice(html.indexOf('data-testid="chess-demo"'), html.indexOf('data-section="road"'));
    expect([...demo.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)].map((m) => m[1])).toEqual(["#otb"]);
    expect(textOf(demo)).toContain(en["sport.chess.demo.contrast"]);
    expect(html.split('id="otb"').length - 1).toBe(1);
    expect(html.slice(html.indexOf('id="otb"') - 20, html.indexOf('id="otb"') + 120)).toContain('data-section="otb"');
  });

  it("the ticket's stub lands on the online band: the link and its target both exist", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    const ticket = html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'));
    expect(ticket).toContain('href="#online"');
    expect(html.split('id="online"').length - 1).toBe(1);
    expect(html.slice(html.indexOf('id="online"') - 20, html.indexOf('id="online"') + 120)).toContain('data-section="online"');
    // Four rows, in the brief's order, and the stub quotes no price.
    expect([...ticket.matchAll(/<li>([^<]*)<b>/g)].map((m) => m[1]!.trim())).toEqual(
      (["scoring", "tables", "formats", "extras"] as const).map((k) => DICTS.en![`sport.chess.ticket.${k}`]),
    );
    expect(textOf(ticket)).not.toMatch(/[$£€]\s?\d/);
  });

  it("the proof block has no button until Seazn Demo Club exists", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    const club = html.slice(html.indexOf('data-section="club"'), html.indexOf('data-section="questions"'));
    expect(club).not.toMatch(/<a\b/);
    expect(textOf(club)).toContain(en["sport.chess.club.text"]);
  });

  it("the demo mounts inside the hero's demo band, under the page's .mkp, opening on the check-in step", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "chess" });
    const at = html.indexOf('data-testid="chess-demo"');
    expect(at).toBeGreaterThan(html.indexOf('data-section="demo"'));
    expect(at).toBeLessThan(html.indexOf('data-section="road"'));
    expect(html.indexOf('<main class="mkp"')).toBeGreaterThan(-1);
    expect(html.indexOf('<main class="mkp"')).toBeLessThan(at);
    expect(html).toContain('data-step="1"');
    expect(html).toContain('data-testid="chess-beat-1"');
    // The demo band's title and note name the board it follows, and the other sports' demos are absent.
    expect(textOf(html)).toContain(en["sport.chess.demo.title"]!);
    expect(textOf(html)).toContain(en["sport.chess.demo.note"]!.replace("{a}", "Neha Patel").replace("{b}", "Arjun Nair"));
    for (const other of ["chase-demo", "rally-demo", "goal-demo", "tennis-demo"]) expect(html, other).not.toContain(`data-testid="${other}"`);
    // The hero's two calls to action: the demo, and sign-up. The demo adds no call to action of its own (its one link is
    // the over-the-board pointer, tested above).
    expect(html).toContain('href="#try"');
    expect(html).toContain('href="/login?tab=signup"');
  });

  it("chess is a sport page exactly once, listed in the nav and accepted by the guard", () => {
    expect(SPORT_PAGES).toContain("chess");
    expect(SPORT_PAGES.filter((s) => s === "chess")).toHaveLength(1);
    expect(navHrefs()).toContain("/sports/chess");
    expect(isSportPage("chess")).toBe(true);
    expect(isSportPage("Chess")).toBe(false);
  });
});

// The share image: chess alone has its own card (owner, 2026-12-15). Every other sport page keeps the site-wide card.
describe("share image: chess has its own, no other sport page does", () => {
  const imagesOf = (m: Awaited<ReturnType<typeof generateMetadata>>) => (m.openGraph as { images: { url: string; width: number; height: number; type: string; alt: string }[] }).images;

  it.each(LOCALES.map((l) => [l]))("%s: og:image and twitter:image are the chess card, sized, typed and alt-texted with the page's own title", async (lang) => {
    const meta = await generateMetadata({ params: Promise.resolve({ lang, sport: "chess" }) });
    const og = imagesOf(meta);
    expect(og).toHaveLength(1);
    expect(og[0]).toEqual({ url: "/og/chess.png", width: 1200, height: 630, type: "image/png", alt: DICTS[lang]!["sport.chess.meta.title"] });
    const tw = meta.twitter as { card: string; images: unknown[] };
    expect(tw.card).toBe("summary_large_image");
    expect(tw.images).toEqual(og);
    // The rest of the share preview is untouched: same canonical, same title and description.
    expect((meta.openGraph as { url: string }).url).toBe(`/${lang}/sports/chess`);
    expect((meta.openGraph as { title: string }).title).toBe(DICTS[lang]!["sport.chess.meta.title"]);
  });

  it("every other sport page still points at the site-wide card, and sets no twitter card of its own", async () => {
    let checked = 0;
    for (const slug of SPORT_PAGES.filter((s) => s !== "chess")) {
      const meta = await generateMetadata({ params: Promise.resolve({ lang: "en", sport: slug }) });
      expect(imagesOf(meta).map((i) => i.url), slug).toEqual(["/opengraph-image"]);
      expect(meta.twitter, slug).toBeUndefined();
      checked++;
    }
    // Anti-vacuity: the sweep reached every non-chess sport (cricket among them), not an empty list.
    expect(checked).toBe(SPORT_PAGES.length - 1);
    expect(checked).toBeGreaterThan(5);
  });

  it("the chess card's URL is served by a route that exists, and is not under /sports/ (the proxy would rewrite it into a locale)", () => {
    expect(fs.existsSync(path.resolve(import.meta.dirname, "../../../../og/chess.png/route.tsx"))).toBe(true);
  });
});

// The rally sports (badminton, table tennis, volleyball): same page shape, their own demo, pictures and words.
const RALLY_PAGES = [
  ["badminton", "badminton", /b[aá]dminton/i],
  ["table-tennis", "tabletennis", /table tennis|tennis de table|tenis de mesa|tafeltennis/i],
  ["volleyball", "volleyball", /volleyball|volley-ball|voleibol|volleybal/i],
] as const;
const TOURNAMENT = /tournament|tournoi|torneo|toernooi/i;

describe.each(RALLY_PAGES.map((r) => [...r]))("/sports/%s", (slug, key, sportWord) => {
  const rules = RALLY_RULES[key as RallySport];
  const decider = rules.targets[rules.bestOf - 1]!;

  it.each(LOCALES.map((l) => [l]))("%s: one h1, the search words in the title and the lede, no leaked key or placeholder", async (lang) => {
    const html = await renderPage(Page, { lang, sport: slug });
    const d = DICTS[lang]!;
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(d[`sport.${key}.h1`]!));
    const meta = await generateMetadata({ params: Promise.resolve({ lang, sport: slug }) });
    expect(JSON.stringify(meta.title)).toContain(d[`sport.${key}.meta.title`]!);
    for (const k of ["meta.title", "lede"]) {
      expect(d[`sport.${key}.${k}`]!, k).toMatch(sportWord);
      expect(d[`sport.${key}.${k}`]!, k).toMatch(TOURNAMENT);
    }
    const text = textOf(html);
    expect(text).toContain(d[`sport.${key}.lede`]!);
    expect(text).not.toMatch(/(sport|product)\.[a-z]+\.[a-zA-Z0-9.]+\b(?<!\.webp)/);
    expect(text).not.toMatch(/\{[a-zA-Z]+\}/);
    expect(text).not.toMatch(/[$£€]\s?\d/);
    expect(text).not.toMatch(/tournament (format )?software/i);
  });

  it("sections come in the sport-page order, with nothing after the closing call", async () => {
    const html = await renderPage(Page, { lang: "en", sport: slug });
    expect(sectionOrder(html)).toEqual(["hero", "demo", "road", "ticket", "club", "questions", "closing"]);
    expect(html.slice(html.indexOf('data-section="closing"'))).not.toMatch(/<nav|mkp-more|mkp-chips/);
  });

  it("the demo opens in the deciding set at the engine's own target, all four screens present", async () => {
    const html = await renderPage(Page, { lang: "en", sport: slug });
    for (const tile of ["pad", "matchCentre", "table", "stream"]) expect(html, tile).toContain(`data-testid="rally-tile-${tile}"`);
    expect(html).toMatch(new RegExp(`data-testid="rally-score-a"[^>]*>${decider - 3}<`));
    expect(html).toMatch(new RegExp(`data-testid="rally-score-b"[^>]*>${decider - 4}<`));
    expect(html.split('data-testid="rally-set"').length - 1).toBe(rules.bestOf - 1);
    expect(textOf(html)).toContain(`first to ${decider}`);
    expect(html).not.toContain('data-testid="chase-demo"');
  });

  it("every picture on the page is this sport's own", async () => {
    const html = await renderPage(Page, { lang: "en", sport: slug });
    const pics = [...html.matchAll(/\/marketing\/product\/([a-z0-9-]+)\.webp/g)].map((m) => m[1]!);
    expect(pics.length).toBeGreaterThanOrEqual(4);
    for (const pic of pics) expect(pic.startsWith(`${key}-`), pic).toBe(true);
  });

  it("the stream upsell links to the streaming page", async () => {
    const html = await renderPage(Page, { lang: "en", sport: slug });
    expect(html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'))).toContain('href="/product/streaming"');
  });
});

// The goal sports and tennis: the same shared body, each with its family's demo.
const OTHER_PAGES = [
  ["football", "football", /football|fútbol|voetbal/i, "goal"],
  ["hockey", "hockey", /hockey/i, "goal"],
  ["ice-hockey", "icehockey", /ice hockey|hockey sur glace|hockey sobre hielo|ijshockey/i, "goal"],
  ["tennis", "tennis", /tennis|tenis/i, "tennis"],
] as const;

describe.each(OTHER_PAGES.map((r) => [...r]))("/sports/%s", (slug, key, sportWord, family) => {
  it.each(LOCALES.map((l) => [l]))("%s: one h1, the search words in the title and the lede, no leaked key or placeholder", async (lang) => {
    const html = await renderPage(Page, { lang, sport: slug });
    const d = DICTS[lang]!;
    expect(html.split("<h1")).toHaveLength(2);
    expect(h1Of(html)).toBe(plain(d[`sport.${key}.h1`]!));
    const meta = await generateMetadata({ params: Promise.resolve({ lang, sport: slug }) });
    expect(JSON.stringify(meta.title)).toContain(d[`sport.${key}.meta.title`]!);
    for (const k of ["meta.title", "lede"]) {
      expect(d[`sport.${key}.${k}`]!, k).toMatch(sportWord);
      expect(d[`sport.${key}.${k}`]!, k).toMatch(TOURNAMENT);
    }
    const text = textOf(html);
    expect(text).toContain(d[`sport.${key}.lede`]!);
    expect(text).not.toMatch(/(sport|product)\.[a-z]+\.[a-zA-Z0-9.]+\b(?<!\.webp)/);
    expect(text).not.toMatch(/\{[a-zA-Z]+\}/);
    expect(text).not.toMatch(/[$£€]\s?\d/);
    expect(text).not.toMatch(/tournament (format )?software/i);
  });

  it("sections come in the sport-page order; the demo is its family's, with all four screens", async () => {
    const html = await renderPage(Page, { lang: "en", sport: slug });
    expect(sectionOrder(html)).toEqual(["hero", "demo", "road", "ticket", "club", "questions", "closing"]);
    for (const tile of ["pad", "matchCentre", "table", "stream"]) expect(html, tile).toContain(`data-testid="${family}-tile-${tile}"`);
    for (const other of ["chase-demo", "rally-demo", "goal-demo", "tennis-demo"].filter((x) => x !== `${family}-demo`)) expect(html, other).not.toContain(`data-testid="${other}"`);
    expect(html.slice(html.indexOf('data-section="ticket"'), html.indexOf('data-section="club"'))).toContain('href="/product/streaming"');
  });

  it("every picture on the page is this sport's own", async () => {
    const html = await renderPage(Page, { lang: "en", sport: slug });
    const pics = [...html.matchAll(/\/marketing\/product\/([a-z0-9-]+)\.webp/g)].map((m) => m[1]!);
    expect(pics.length).toBeGreaterThanOrEqual(4);
    for (const pic of pics) expect(pic.startsWith(`${key}-`), pic).toBe(true);
  });
});

describe("goal demos: the card key is the engine's class, named in every locale", () => {
  it.each(GOAL_SPORTS.map((s) => [s]))("%s", async (sport) => {
    const slug = sport === "icehockey" ? "ice-hockey" : sport;
    const cardKey = `product.goal.card.${GOAL_RULES[sport].card}`;
    let checked = 0;
    for (const lang of LOCALES) {
      const label = DICTS[lang]![cardKey];
      expect(label, `${lang} ${cardKey}`).toBeTruthy();
      const html = await renderPage(Page, { lang, sport: slug });
      const key = html.slice(html.indexOf('data-testid="goal-key-card-a"'));
      expect(textOf(key.slice(0, key.indexOf("</button>") + 9)), lang).toContain(label!);
      checked++;
    }
    expect(checked).toBe(4);
    // Opening state: level, two goals on the timeline, no result.
    const en = await renderPage(Page, { lang: "en", sport: slug });
    expect(en).toMatch(/data-testid="goal-score-a"[^>]*>1</);
    expect(en).toMatch(/data-testid="goal-score-b"[^>]*>1</);
    expect(en.split('data-testid="goal-event"').length - 1).toBe(2);
    expect(en).toContain('data-goal-result=""');
  });
});

describe("tennis demo opens on the engine's calls", () => {
  it("shows the third and second point calls, 5-4 in games, in the deciding set", async () => {
    const html = await renderPage(Page, { lang: "en", sport: "tennis" });
    expect(html).toMatch(new RegExp(`data-testid="tennis-call-a"[^>]*>${TENNIS_RULES.calls[2]}<`));
    expect(html).toMatch(new RegExp(`data-testid="tennis-call-b"[^>]*>${TENNIS_RULES.calls[1]}<`));
    expect(textOf(html)).toContain("Games 5-4");
    expect(textOf(html)).toContain(`Best of ${TENNIS_RULES.bestOf} · set ${TENNIS_RULES.bestOf}`);
    expect(html.split('data-testid="tennis-setcol-a"').length - 1).toBe(TENNIS_RULES.bestOf);
  });
});

describe("sport page guard", () => {
  it("accepts every listed sport and rejects everything else", () => {
    let checked = 0;
    for (const s of SPORT_PAGES) { expect(isSportPage(s)).toBe(true); checked++; }
    for (const s of ["", "Cricket", "cricket/", "tabletennis", " cricket", "__proto__"]) { expect(isSportPage(s), JSON.stringify(s)).toBe(false); checked++; }
    expect(checked).toBe(SPORT_PAGES.length + 6);
  });

  it("an unlisted sport, and an unknown locale, are 404s", async () => {
    await expect(renderPage(Page, { lang: "en", sport: "notasport" })).rejects.toThrow("NOT_FOUND");
    await expect(renderPage(Page, { lang: "de", sport: "cricket" })).rejects.toThrow("NOT_FOUND");
    expect(await generateMetadata({ params: Promise.resolve({ lang: "en", sport: "notasport" }) })).toEqual({});
  });

  it("prerenders exactly the listed sports", () => {
    expect(generateStaticParams()).toEqual(SPORT_PAGES.map((sport) => ({ sport })));
  });
});

describe("nav links are not inert", () => {
  it("every nav href resolves to a page file under the marketing tree", () => {
    const root = path.resolve(__dirname, "../..");
    let checked = 0;
    for (const href of navHrefs()) {
      const parts = href.split("/").filter(Boolean);
      const direct = path.join(root, ...parts, "page.tsx");
      const dynamic = path.join(root, ...parts.slice(0, -1), "[sport]", "page.tsx");
      // /blog and /help are English-canonical trees at the app root, outside the /{lang} marketing group.
      const outsideLang = fs.existsSync(path.resolve(root, "..", "..", ...parts, "page.tsx")) && (parts[0] === "blog" || parts[0] === "help");
      const ok = fs.existsSync(direct) || outsideLang || (parts[0] === "sports" && isSportPage(parts[1] ?? "") && fs.existsSync(dynamic));
      expect(ok, href).toBe(true);
      checked++;
    }
    expect(checked).toBe(navHrefs().length);
    expect(checked).toBeGreaterThanOrEqual(6);
  });
});
