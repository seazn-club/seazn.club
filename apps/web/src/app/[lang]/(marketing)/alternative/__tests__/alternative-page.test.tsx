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
  MarketingShell: ({ children, signupHref }: { children: React.ReactNode; signupHref?: string }) => <div data-nav-signup={signupHref}>{children}</div>,
}));

// The plan table and the on-sale switch, as each case sets them. Unset, the table cannot be read, as with no database.
const loadPricingMatrix = vi.hoisted(() => vi.fn(async (): Promise<object> => ({})));
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix }));
const onSale = vi.hoisted(() => vi.fn(() => true));
vi.mock("@/lib/on-sale", async (importOriginal) => ({ ...(await importOriginal<object>()), onSale }));

const { default: Page, generateMetadata } = await import("../[rival]/page");
const { AlternativeSignupLink } = await import("@/components/marketing/alternative/alternative-signup-link");
const renderPage = (lang: string, tool: string) => render(Page, { lang, rival: tool });

const SIGNUP = "/login?tab=signup&utm_source=alternative&utm_medium=landing&utm_campaign=alternative-challonge";
const LEAK = /alternative\.(shared|challonge|tournify|tournament-software)\./;
const signupHrefs = (html: string) =>
  [...html.matchAll(/<a [^>]*data-testid="alternative-signup-[^>]*>/g)].map((m) => /href="([^"]+)"/.exec(m[0])?.[1]?.replaceAll("&amp;", "&"));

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
    expect(signupHrefs(html)).toEqual([SIGNUP, SIGNUP]);
    // The bar's "Start free" carries the page's campaign too.
    expect(html).toContain(`data-nav-signup="${SIGNUP.replaceAll("&", "&amp;")}"`);
    expect(text).toContain("not connected with or endorsed by Challonge");
    // Owner: no price on this page, for either product.
    expect(text).not.toMatch(/[$£€₹]\s?\d|\d\s?[$£€₹]/);
    expect(text).not.toMatch(LEAK);
    expect(text).not.toMatch(/\{[a-z]+\}/i);
  });

  // The points the owner approved for each page, counted by hand from the brief.
  it.each([
    { tool: "tournify", name: "Tournify", rows: 10, questions: 5 },
    { tool: "tournament-software", name: "Tournament Software", rows: 7, questions: 5 },
  ])("renders the $name page in English: every row filled in, no price, and sign-up links tagged with its own campaign", async ({ tool, name, rows, questions }) => {
    const html = await renderPage("en", tool);
    const text = textOf(html);
    expect(h1Of(html)).toContain(`An alternative to ${name}`);
    expect(html.match(/data-testid="alternative-row"/g)?.length).toBe(rows);
    expect(html.match(/role="cell"/g)?.length).toBe(rows * 2);
    expect(html.match(/src="\/media\/alternative\//g)?.length).toBe(4);
    expect(html.match(/"@type":"Question"/g)?.length).toBe(questions);
    const signup = `/login?tab=signup&utm_source=alternative&utm_medium=landing&utm_campaign=alternative-${tool}`;
    expect(signupHrefs(html)).toEqual([signup, signup]);
    expect(text).toContain(`not connected with or endorsed by ${name}`);
    expect(text).not.toMatch(/[$£€₹]\s?\d|\d\s?[$£€₹%]/);
    expect(text).not.toMatch(LEAK);
  });

  // Made-up limits: the page must quote the plan table, so no real plan's number may appear here.
  const LIMITS = { "entrants.per_division.max": { community: { int_value: 7 }, pro: { int_value: 33 }, event_pass: { int_value: 99 } } };

  it("each page says how big a division can be with the plan table's numbers, and names the Event Pass only while it is on sale", async () => {
    for (const tool of ["challonge", "tournify", "tournament-software"]) {
      loadPricingMatrix.mockResolvedValueOnce(LIMITS);
      const text = textOf(await renderPage("en", tool));
      expect(text, tool).toContain("up to 7 teams or players on the free plan, 33 on Pro and 99 with an Event Pass.");
    }
    loadPricingMatrix.mockResolvedValueOnce(LIMITS);
    onSale.mockReturnValueOnce(false);
    const text = textOf(await renderPage("en", "challonge"));
    expect(text).toContain("up to 7 teams or players on the free plan and 33 on Pro.");
    expect(text).not.toContain("Event Pass");
  });

  it("without the plan table the size row keeps its sentence, with no number and no hole", async () => {
    const text = textOf(await renderPage("en", "tournify"));
    expect(text).toContain("Counted per division, and one competition holds many divisions. For a larger division, ask us.");
    expect(text).not.toMatch(/on the free plan, |\{[a-z]+\}/i);
  });

  it("the questions are in the page's structured data, in the page's language", async () => {
    const html = await renderPage("fr", "tournify");
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]!) as Record<string, unknown>);
    const faq = blocks.find((b) => b["@type"] === "FAQPage") as { mainEntity: { name: string; acceptedAnswer: { text: string } }[] };
    const d = await getDictionary("fr", "marketing");
    expect(faq.mainEntity[0]).toMatchObject({
      name: t(d, "alternative.tournify.faq.free.q"),
      acceptedAnswer: { text: t(d, "alternative.tournify.faq.free.a") },
    });
  });

  it("every language has its own headline and search copy, within what a search result shows", async () => {
    const heads = new Set<string>();
    for (const [tool, name] of [["challonge", "Challonge"], ["tournify", "Tournify"], ["tournament-software", "Tournament Software"]] as const) {
      for (const lang of LOCALES) {
        const html = await renderPage(lang, tool);
        heads.add(h1Of(html));
        expect(textOf(html), `${tool} ${lang}`).not.toMatch(LEAK);
        const meta = await generateMetadata({ params: Promise.resolve({ lang, rival: tool }) });
        const d = await getDictionary(lang, "marketing");
        const title = t(d, `alternative.${tool}.meta.title`);
        expect(JSON.stringify(meta.title), lang).toContain(title);
        expect(title, lang).toContain(name);
        expect(title.length, `${lang}: ${title}`).toBeLessThanOrEqual(60);
        expect(meta.description!.length, `${lang}: ${meta.description}`).toBeLessThanOrEqual(160);
        expect(String(meta.keywords), lang).toContain(name);
        expect(meta.alternates?.canonical).toBe(`/${lang}/alternative/${tool}`);
        // The page's own share picture, on both kinds of card.
        for (const images of [meta.openGraph?.images, meta.twitter?.images]) {
          expect(images, `${tool} ${lang}`).toEqual([expect.objectContaining({ url: `/og/alternative/${lang}/${tool}/card.png` })]);
        }
      }
    }
    expect(heads.size).toBe(12);
  });

  it("an unknown tool is a 404", async () => {
    await expect(renderPage("en", "toornament")).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });

  it("every picture is in public/ at the size the page states, so nothing jumps while it loads", async () => {
    // The pages share their four pictures, so each file is measured once.
    const shots = new Map(Object.values(ALTERNATIVES).flatMap((a) => a.screens.flatMap((s) => s.shots)).map((s) => [s.src, s]));
    for (const s of shots.values()) {
      const { width, height } = await sharp(readFileSync(`public${s.src}`)).metadata();
      expect({ width, height }, s.src).toEqual({ width: s.width, height: s.height });
    }
    expect(shots.size).toBe(4);
  });

  it("a press on Sign up free is counted with the tool and the button's place", () => {
    const link = AlternativeSignupLink({ tool: "challonge", placement: "closing", className: "x", children: "Sign up free" }) as ReactElement<{ onClick: () => void }>;
    link.props.onClick();
    expect(track).toHaveBeenCalledExactlyOnceWith("alternative_signup_clicked", { tool: "challonge", placement: "closing" });
  });
});
