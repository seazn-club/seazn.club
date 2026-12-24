import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MarketingFooter } from "@/components/marketing-footer";
import { showBackButton } from "@/components/marketing/show-back-button";
import { INSTAGRAM_GLYPH_SRC, INSTAGRAM_URL } from "@/lib/social-links";
import en from "@/dictionaries/en/marketing.json";
import es from "@/dictionaries/es/marketing.json";
import fr from "@/dictionaries/fr/marketing.json";
import nl from "@/dictionaries/nl/marketing.json";

// The footer now mounts the LocaleSwitcher, a client component using navigation
// hooks; stub them so the static-render contract test stays router-free (the
// switcher's behaviour is covered by e2e/i18n-switcher.spec.ts).
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/en/start",
}));

// MarketingNav is an async server component (getCurrentUser) — its interaction
// path is covered by e2e (marketing-home.spec.ts). Here: footer render contract
// + the back-button opt-out. (The hero's night form panel, `mk-funnel-night`, is
// pinned through the real home page in
// app/[lang]/(marketing)/__tests__/home-quick-match-cta.test.tsx since the
// funnel form it was written for left the hero, owner 2026-11-13.)
describe("footer Instagram link", () => {
  it("links the Seazn Sports page with Meta's own white glyph, named in every locale", async () => {
    const { readFileSync } = await import("node:fs");
    const dicts = { en, es, fr, nl } as Record<string, Record<string, string>>;
    let checked = 0;
    for (const lang of ["en", "es", "fr", "nl"]) {
      const html = renderToStaticMarkup(await MarketingFooter({ lang }));
      const anchor = /<a [^>]*data-testid="footer-instagram"[^>]*>/.exec(html)?.[0] ?? "";
      expect(anchor, lang).toContain(`href="${INSTAGRAM_URL}"`);
      expect(anchor, lang).toContain('rel="noopener noreferrer"');
      expect(anchor, lang).toContain(`aria-label="${dicts[lang]!["footer.social.instagram"]}"`);
      expect(html, lang).toContain(INSTAGRAM_GLYPH_SRC);
      checked++;
    }
    expect(checked).toBe(4);
    // The glyph ships as Meta made it: a plain white-filled path, nothing recoloured or scripted.
    const svg = readFileSync(new URL(`../../../../public${INSTAGRAM_GLYPH_SRC}`, import.meta.url), "utf8");
    expect(svg).toContain("fill:#fff");
    expect(svg).not.toMatch(/<script|<image|onload/i);
  });
});

describe("marketing shell pieces", () => {
  it("footer links the new product pages", async () => {
    // MarketingFooter is now an async server component (getDictionary for the
    // localized labels) — resolve it to an element, then static-render.
    const html = renderToStaticMarkup(await MarketingFooter({ lang: "en" }));
    expect(html).toContain('href="/product/streaming"');
    // One Sports link to the index, which lists every sport; no single sport is singled out here.
    expect(html).toContain('href="/sports"');
    expect(html).not.toContain('href="/sports/');
    expect(html).toContain('href="/product/remote-scoring"');
    expect(html).toContain('href="/product/format"');
    expect(html).not.toContain('href="/formats"');
    expect(html).toContain('href="/product/scheduling"');
    expect(html).not.toContain('href="/scheduling"');
    expect(html).toContain('href="/tools"');
    expect(html).toContain('href="/for"');
    expect(html).toContain('href="/live"');
    // Help centre and Blog live in the top nav menu, not the footer.
    expect(html).not.toContain('href="/help"');
    expect(html).not.toContain('href="/blog"');
    // The pages deleted on 2026-11-16 have no link left anywhere in the footer.
    for (const gone of ["/discover", "/use-cases/", "/formats", "/scheduling"]) expect(html, gone).not.toContain(`href="${gone}`);
    expect(html).toContain('href="/legal/privacy"');
    // Contact us closes the Legal column: the bare page, no topic chosen.
    expect(html).toContain('href="/contact"');
    expect(html).toContain(">Contact us<");
    expect(html).toContain("ANY SPORT · LIVE IN MINUTES");
  });
  it("footer is three headed columns (all <= 6, Explore <= 8, or 9 while Revshare is on), in every locale", async () => {
    const { footerCols } = await import("@/components/marketing-footer");
    const cols = footerCols(true);
    expect(cols).toHaveLength(3);
    // Help centre and Blog live in the top nav menu already; Use cases (/for) joined Explore.
    const cap = (headKey: string) => (headKey === "footer.col.explore" ? 8 : 6);
    for (const c of footerCols(false)) expect(c.links.length, c.headKey).toBeLessThanOrEqual(cap(c.headKey));
    for (const c of cols) expect(c.links.length, c.headKey).toBeLessThanOrEqual(cap(c.headKey) + 1);
    const hrefs = cols.flatMap((c) => c.links.map((l) => l.href));
    expect(hrefs).toContain("/for");
    expect(hrefs).toContain("/pilot");
    expect(hrefs).toContain("/alternative/challonge");
    expect(hrefs).not.toContain("/help");
    expect(hrefs).not.toContain("/blog");
    const legal = cols.find((c) => c.headKey === "footer.col.legal")!;
    expect(legal.links.at(-1), "Contact us is the Legal column's last link").toEqual({ key: "footer.link.contact", href: "/contact" });
    expect(new Set(cols.flatMap((c) => c.links.map((l) => l.href))).size).toBe(cols.flatMap((c) => c.links).length);
    for (const lang of ["en", "fr", "es", "nl"]) {
      const html = renderToStaticMarkup(await MarketingFooter({ lang }));
      expect(html.split("<ul").length - 1, lang).toBe(3);
      expect(html, lang).not.toContain("footer.col.");
    }
  });

  it("footer names the company behind the site, in every locale", async () => {
    for (const lang of ["en", "fr", "es", "nl"]) {
      const html = renderToStaticMarkup(await MarketingFooter({ lang }));
      const line = /<p [^>]*data-testid="footer-company"[^>]*>([^<]*)</.exec(html)?.[1] ?? "";
      expect(line, lang).toContain("Onryde UK Ltd");
      expect(line, lang).toContain("14072563");
      expect(line, lang).toContain("IP28 7DE");
      expect(line, lang).not.toMatch(/[{}]/);
      // The wording of the terms and privacy pages (app/legal), which are in English only.
      if (lang === "en") {
        expect(line).toBe(
          "Seazn Sports is a trading name of Onryde UK Ltd, a company registered in England and Wales (company number 14072563). Registered office: 82a James Carter Road, Mildenhall, Bury St. Edmunds, England, IP28 7DE.",
        );
      }
    }
  });

  it("footer carries the official Powered by Stripe badge (links stripe.com)", async () => {
    const html = renderToStaticMarkup(await MarketingFooter({ lang: "en" }));
    expect(html).toContain('href="https://stripe.com"');
    expect(html).toContain("Powered by Stripe");
    expect(html).toContain("/stripe/powered-by-stripe-white.svg");
    // Official lockup is a language-neutral image — same badge in every locale.
    const fr = renderToStaticMarkup(await MarketingFooter({ lang: "fr" }));
    expect(fr).toContain("Powered by Stripe");
  });
  // 2026-08-27 feedback: /games reached via chess-quest's own "← Games" link
  // is a forward navigation, so the shared BackButton's browser-back landed
  // back in chess-quest instead of anywhere useful. Every OTHER MarketingShell
  // page keeps the button — this only opts games out.
  describe("showBackButton — hideBackButton opt-out (games listing)", () => {
    it("shows by default on light pages, every existing caller unaffected", () => {
      expect(showBackButton("light", false)).toBe(true);
    });
    it("hides when a page explicitly opts out", () => {
      expect(showBackButton("light", true)).toBe(false);
    });
    it("stays hidden on night-scroll pages regardless of the opt-out flag", () => {
      expect(showBackButton("night-scroll", false)).toBe(false);
      expect(showBackButton("night-scroll", true)).toBe(false);
    });
  });
});
