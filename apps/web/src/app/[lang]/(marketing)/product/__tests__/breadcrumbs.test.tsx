// Each product page's BreadcrumbList names its last crumb as the nav does ("Streaming"), in the page's language. The
// hero's eyebrow ("Product / Streaming") is a path, and a path inside one crumb is what a search result would print.
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";
import { renderPage } from "./_render";

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
// The registration page's own reads; neither decides anything about the breadcrumb.
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix: async () => ({ "registration.fee_bps": { community: { int_value: 500 }, event_pass: { int_value: 400 }, pro: { int_value: 300 } } }) }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "gbp" }));

const DICTS: Record<Locale, Record<string, string>> = { en, es, fr, nl };

// [folder, the nav's key for the page, its English name]. The English name is typed here, never read from the page.
const PAGES = [
  ["format", "nav.formats", "Formats"],
  ["match-day", "nav.product.matchDay", "Match Day"],
  ["registration", "nav.product.registration", "Registration"],
  ["remote-scoring", "nav.product.remoteScoring", "Remote scoring"],
  ["scheduling", "nav.scheduling", "Scheduling"],
  ["sponsoring", "nav.product.sponsoring", "Sponsoring"],
  ["streaming", "nav.product.streaming", "Streaming"],
] as const;

type Crumb = { position: number; name: string; item: string };
function breadcrumbsOf(html: string): Crumb[][] {
  return [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)]
    .map((m) => JSON.parse(m[1]!) as { "@type": string; itemListElement?: Crumb[] })
    .filter((ld) => ld["@type"] === "BreadcrumbList")
    .map((ld) => ld.itemListElement!);
}

describe("product pages' BreadcrumbList", () => {
  it("covers every product page there is", () => {
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const folders = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== "__tests__").map((e) => e.name);
    expect(folders.length).toBeGreaterThan(0);
    expect(folders.sort()).toEqual(PAGES.map(([slug]) => slug).sort());
  });

  it.each(PAGES.map((p) => [...p]))("/product/%s: the site, then the page's nav name, in every locale", async (slug, navKey, english) => {
    const { default: Page } = (await import(`../${slug}/page.tsx`)) as { default: Parameters<typeof renderPage>[0] };
    let checked = 0;
    for (const lang of LOCALES) {
      const lists = breadcrumbsOf(await renderPage(Page, { lang }));
      expect(lists, `${lang}: one BreadcrumbList`).toHaveLength(1);
      const crumbs = lists[0]!;
      const leaf = lang === "en" ? english : DICTS[lang][navKey];
      expect(leaf, `${lang} ${navKey}: premise, the nav names this page`).toBeTruthy();
      expect(crumbs.map((c) => c.name), lang).toEqual(["Seazn Sports", leaf]);
      expect(crumbs.map((c) => new URL(c.item).pathname), lang).toEqual([`/${lang}`, `/${lang}/product/${slug}`]);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
