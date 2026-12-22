// /pilot/<sport>, rendered with the real dictionaries and parts; only the shell (fonts, nav, footer) is stubbed. Happy path only (owner,
// 2026-12-21).
import { describe, expect, it, vi } from "vitest";
import { h1Of, renderPage as render } from "../../product/__tests__/_render";

vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

const { default: Page } = await import("../[sport]/page");
const renderPage = (lang: string, sport: string) => render(Page, { lang, sport });

describe("/pilot/<sport>", () => {
  it("renders the badminton pilot in English", async () => {
    const html = await renderPage("en", "badminton");
    expect(html).toContain("Pro free for 6 months");
    expect(html).toContain("31 December 2027");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(6);
    expect(html.match(/data-testid="pilot-signup-/g)?.length).toBe(2);
    expect(html).toContain('"@type":"FAQPage"');
    expect(html).not.toMatch(/tournament software/i);
    expect(html).not.toMatch(/no card/i);
  });

  it("renders the cricket pilot with its own words and clips", async () => {
    const html = await renderPage("en", "cricket");
    expect(h1Of(html)).toContain("cricket");
    expect(html).toContain("The Hundred");
    expect(html).toContain("/media/pilot/cricket/cricket-scoring.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(6);
    expect(html).not.toMatch(/badminton|pilot\.cricket\./i);
  });

  it("renders the football pilot with its own words and clips", async () => {
    const html = await renderPage("en", "football");
    expect(h1Of(html)).toContain("football");
    expect(html).toContain("mini-soccer");
    expect(html).toContain("/media/pilot/football/football-scoring.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(6);
    expect(html).not.toMatch(/badminton|cricket|pilot\.football\./i);
  });

  it("renders the ice hockey pilot, scored in the phone's browser and not in the app", async () => {
    const html = await renderPage("en", "ice-hockey");
    expect(h1Of(html)).toContain("ice hockey");
    expect(html).toContain("The scoring pad in a phone browser.");
    expect(html).toContain("It needs a connection at the rink.");
    expect(html).toContain("/media/pilot/icehockey/icehockey-pad-penalty.mp4");
    expect(html.match(/data-testid="pilot-clip-tab"/g)?.length).toBe(6);
    expect(html).not.toMatch(/badminton|cricket|football|pilot\.icehockey\.|mobile app|no signal/i);
  });

  it("every language has its own headline", async () => {
    const heads = await Promise.all(["en", "fr", "es", "nl"].map(async (l) => h1Of(await renderPage(l, "badminton"))));
    expect(new Set(heads).size).toBe(4);
  });

  it("an unknown sport is a 404", async () => {
    await expect(renderPage("en", "darts")).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/);
  });
});
