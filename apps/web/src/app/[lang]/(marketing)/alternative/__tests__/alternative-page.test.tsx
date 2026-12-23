// /alternative/<tool>, rendered with the real dictionaries and parts; only the shell (fonts, nav, footer) is stubbed. Happy path only
// (owner, 2026-12-22: marketing landing pages).
import { readFileSync } from "node:fs";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { LOCALES } from "@/lib/i18n-constants";
import { ALTERNATIVES } from "@/lib/alternatives";
import { getDictionary, t } from "@/lib/i18n";
import { h1Of, renderPage as render, textOf } from "../../product/__tests__/_render";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics", async () => ({ EVENTS: (await import("@/lib/analytics-events")).EVENTS, track }));
vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { default: Page, generateMetadata } = await import("../[rival]/page");
const { AlternativeSignupLink } = await import("@/components/marketing/alternative/alternative-signup-link");
const renderPage = (lang: string, tool: string) => render(Page, { lang, rival: tool });

const SIGNUP = "/login?tab=signup&utm_source=alternative&utm_medium=landing&utm_campaign=alternative-challonge";

describe("/alternative/<tool>", () => {
  it("renders the Challonge page in English: the table, the screens, the questions and two tagged sign-up links", async () => {
    const html = await renderPage("en", "challonge");
    const text = textOf(html);
    expect(h1Of(html)).toMatch(/alternative to Challonge/i);
    // The eleven points the owner approved, each with both sides filled in.
    expect(html.match(/data-testid="alternative-row"/g)?.length).toBe(11);
    expect(html.match(/role="cell"/g)?.length).toBe(22);
    expect(html.match(/src="\/media\/alternative\//g)?.length).toBe(4);
    expect(html).toContain('"@type":"FAQPage"');
    const hrefs = [...html.matchAll(/<a [^>]*data-testid="alternative-signup-[^>]*>/g)].map((m) => /href="([^"]+)"/.exec(m[0])?.[1]?.replaceAll("&amp;", "&"));
    expect(hrefs).toEqual([SIGNUP, SIGNUP]);
    expect(text).toContain("not connected with or endorsed by Challonge");
    // Owner: no price on this page, for either product.
    expect(text).not.toMatch(/[$£€₹]\s?\d|\d\s?[$£€₹]/);
    expect(text).not.toMatch(/alternative\.(shared|challonge)\.|\{[a-z]+\}/i);
  });

  it("every language has its own headline and search copy, within what a search result shows", async () => {
    const heads = new Set<string>();
    for (const lang of LOCALES) {
      const html = await renderPage(lang, "challonge");
      heads.add(h1Of(html));
      expect(textOf(html), lang).not.toMatch(/alternative\.(shared|challonge)\./);
      const meta = await generateMetadata({ params: Promise.resolve({ lang, rival: "challonge" }) });
      const d = await getDictionary(lang, "marketing");
      const title = t(d, "alternative.challonge.meta.title");
      expect(JSON.stringify(meta.title), lang).toContain(title);
      expect(title, lang).toContain("Challonge");
      expect(title.length, `${lang}: ${title}`).toBeLessThanOrEqual(60);
      expect(meta.description!.length, `${lang}: ${meta.description}`).toBeLessThanOrEqual(160);
      expect(String(meta.keywords), lang).toContain("Challonge");
      expect(meta.alternates?.canonical).toBe(`/${lang}/alternative/challonge`);
    }
    expect(heads.size).toBe(4);
  });

  it("an unknown tool is a 404", async () => {
    await expect(renderPage("en", "toornament")).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });

  it("every picture is in public/ at the size the page states, so nothing jumps while it loads", async () => {
    const shots = Object.values(ALTERNATIVES).flatMap((a) => a.screens.flatMap((s) => s.shots));
    for (const s of shots) {
      const { width, height } = await sharp(readFileSync(`public${s.src}`)).metadata();
      expect({ width, height }, s.src).toEqual({ width: s.width, height: s.height });
    }
    expect(shots.length).toBe(4);
  });

  it("a press on Sign up free is counted with the tool and the button's place", () => {
    const link = AlternativeSignupLink({ tool: "challonge", placement: "closing", className: "x", children: "Sign up free" }) as ReactElement<{ onClick: () => void }>;
    link.props.onClick();
    expect(track).toHaveBeenCalledExactlyOnceWith("alternative_signup_clicked", { tool: "challonge", placement: "closing" });
  });
});
