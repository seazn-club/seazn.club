// /pilot/<sport>, rendered with the real dictionaries and parts; only the shell (fonts, nav, footer) is stubbed. Happy path only (owner,
// 2026-12-21).
import { afterEach, describe, expect, it, vi } from "vitest";
import { livePilotSlugs } from "@/lib/pilot";
import { h1Of, renderPage as render } from "../../product/__tests__/_render";

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { default: Page, generateMetadata } = await import("../[sport]/page");
const renderPage = (lang: string, sport: string) => render(Page, { lang, sport });

/** The share image's URLs, as the page's own metadata states them: [og:image, twitter:image]. */
async function shareImages(lang: string, sport: string): Promise<string[]> {
  const meta = await generateMetadata({ params: Promise.resolve({ lang, sport }) });
  const urls = (images: unknown) => (images as { url: string }[]).map((i) => i.url);
  return [...urls(meta.openGraph?.images), ...urls(meta.twitter?.images)];
}
const shareImageOf = (lang: string, sport: string) => [`/og/pilot/${lang}/${sport}/card.png`, `/og/pilot/${lang}/${sport}/card.png`];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("/pilot/<sport>", () => {
  it("renders the badminton pilot in English", async () => {
    // The affiliate programme is live, as in production.
    vi.stubEnv("NEXT_PUBLIC_REVSHARE_ENABLED", "1");
    const html = await renderPage("en", "badminton");
    expect(html).toContain("Pro free for 6 months");
    expect(html).toContain("31 December 2027");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(7);
    expect(html.match(/data-testid="pilot-signup-/g)?.length).toBe(2);
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).not.toMatch(/tournament software/i);
    expect(html).not.toMatch(/no card/i);
    // The quiet line under the hero buttons: the affiliate kit, tagged with the page it was reached from.
    const kit = html.match(/<a [^>]*data-testid="pilot-kit-link"[^>]*>/)?.[0].match(/href="([^"]+)"/)?.[1];
    expect(kit?.replaceAll("&amp;", "&")).toBe("/en/affiliates/kit?utm_source=pilot&utm_medium=landing&utm_campaign=pilot-badminton");
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(await shareImages("en", "badminton")).toEqual(shareImageOf("en", "badminton"));
  });

  it("renders the cricket pilot with its own words and clips", async () => {
    const html = await renderPage("en", "cricket");
    expect(h1Of(html)).toContain("cricket");
    expect(html).toContain("The Hundred");
    expect(html).toContain("/media/pilot/cricket/cricket-scoring.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(7);
    expect(html).not.toMatch(/badminton|pilot\.cricket\./i);
    // The programme is off here (staging, local), where the kit is a 404: no link to it.
    expect(html).not.toContain("affiliates/kit");
    expect(await shareImages("en", "cricket")).toEqual(shareImageOf("en", "cricket"));
  });

  it("renders the football pilot with its own words and clips", async () => {
    const html = await renderPage("en", "football");
    expect(h1Of(html)).toContain("football");
    expect(html).toContain("mini-soccer");
    expect(html).toContain("/media/pilot/football/football-scoring.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(7);
    expect(html).not.toMatch(/badminton|cricket|pilot\.football\./i);
    expect(await shareImages("en", "football")).toEqual(shareImageOf("en", "football"));
  });

  it("renders the ice hockey pilot, scored in the phone's browser and not in the app", async () => {
    const html = await renderPage("en", "ice-hockey");
    expect(h1Of(html)).toContain("ice hockey");
    expect(html).toContain("The scoring pad in a phone browser.");
    expect(html).toContain("It needs a connection at the rink.");
    expect(html).toContain("/media/pilot/icehockey/icehockey-pad-penalty.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(7);
    expect(html).not.toMatch(/badminton|cricket|football|pilot\.icehockey\.|mobile app|no signal/i);
    expect(await shareImages("en", "ice-hockey")).toEqual(shareImageOf("en", "ice-hockey"));
  });

  it("renders the tennis pilot with its own words and clips", async () => {
    const html = await renderPage("en", "tennis");
    expect(h1Of(html)).toContain("tennis");
    expect(html).toContain("Fast4");
    expect(html).toContain("/media/pilot/tennis/tennis-scoring.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(7);
    expect(html).not.toMatch(/badminton|cricket|football|table tennis|pilot\.tennis\./i);
    expect(await shareImages("en", "tennis")).toEqual(shareImageOf("en", "tennis"));
  });

  it("renders the table tennis pilot with its own words and clips", async () => {
    const html = await renderPage("en", "table-tennis");
    expect(h1Of(html)).toContain("table tennis");
    expect(html).toContain("21-point hardbat");
    expect(html).toContain("/media/pilot/tabletennis/tabletennis-scoring.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(7);
    expect(html).not.toMatch(/badminton|cricket|football|pilot\.tabletennis\./i);
    expect(await shareImages("en", "table-tennis")).toEqual(shareImageOf("en", "table-tennis"));
  });

  it("every language has its own headline", async () => {
    const heads = await Promise.all(["en", "fr", "es", "nl"].map(async (l) => h1Of(await renderPage(l, "badminton"))));
    expect(new Set(heads).size).toBe(4);
  });

  it("its breadcrumb goes through the pilot index, in the page's language", async () => {
    const index = { en: "Pilot programme", fr: "Programme pilote", es: "Programa piloto", nl: "Pilotprogramma" };
    let checked = 0;
    for (const [lang, name] of Object.entries(index)) {
      for (const slug of livePilotSlugs()) {
        const html = await renderPage(lang, slug);
        const trail = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
          .map((m) => JSON.parse(m[1]!) as { "@type": string; itemListElement: { name: string; item: string }[] })
          .find((ld) => ld["@type"] === "BreadcrumbList")!.itemListElement;
        expect(trail.map((c) => new URL(c.item).pathname), `${lang} ${slug}`).toEqual([`/${lang}`, `/${lang}/pilot`, `/${lang}/pilot/${slug}`]);
        expect(trail[1]!.name, `${lang} ${slug}`).toBe(name);
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBeGreaterThanOrEqual(16);
  });

  it("an unknown sport is a 404", async () => {
    await expect(renderPage("en", "darts")).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });
});

describe("/pilot", () => {
  it("states the offer and links every live sport's page, in the page's language", async () => {
    const { default: Index } = await import("../page");
    const html = await render(Index, { lang: "fr" });
    expect(h1Of(html)).toBe("Votre prochain événement, on vous l'offre.");
    expect(html).toContain("6 mois");
    expect(html).toContain("31 décembre 2027");
    const cards = [...html.matchAll(/<a href="([^"]+)"[^>]*data-testid="pilot-sport-/g)].map((m) => m[1]);
    expect(cards).toEqual(livePilotSlugs().map((slug) => `/fr/pilot/${slug}`));
    expect(cards.length).toBeGreaterThanOrEqual(4);
    expect(html).not.toMatch(/pilot\.index\.|nav\.sport\./);
  });
});
