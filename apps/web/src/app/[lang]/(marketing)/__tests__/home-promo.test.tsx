// The home page's promotion pill: what staff stored is what the hero shows. The store is mocked at the seam the page reads it from (its own
// test is app/api/admin/settings/home-promo); the page, the pill and the dictionaries are real, and only the shell is stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HomePromo } from "@/lib/home-promo";
import { renderPage } from "../product/__tests__/_render";

const store = vi.hoisted(() => ({ promo: null as unknown }));
vi.mock("@/lib/home-promo-settings", () => ({ readHomePromo: async () => store.promo }));
vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => null, getUserOrgs: async () => [], getActiveOrgId: async () => null }));
vi.mock("@/lib/viewer-currency", () => ({ viewerCurrency: async () => ({ currency: "usd" }) }));
vi.mock("@/lib/pricing-matrix-server", () => ({ loadPricingMatrix: async () => ({}) }));
vi.mock("@/lib/discount-read", () => ({ activeDiscounts: async () => null }));
vi.mock("@/server/usecases/quick-match-recent", () => ({ readRecentQuickMatches: async () => [] }));
vi.mock("@/server/usecases/quick-match-sports", () => ({ listQuickMatchSports: async () => [] }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/en",
  useSearchParams: () => new URLSearchParams(),
}));

const { default: HomePage } = await import("../page");

const SALE: HomePromo = {
  on: true,
  link: "/pilot",
  endsAt: null,
  tag: { en: "Sale", fr: "", es: "", nl: "" },
  message: { en: "Half price <b>until Friday</b>", fr: "", es: "", nl: "" },
};

/** The pill's own markup, or null when the page has none. */
async function pill(): Promise<string | null> {
  const html = await renderPage(HomePage, { lang: "en" });
  expect(html, "the home hero is on the page").toContain('data-testid="hero-event-link"');
  return html.match(/<a [^>]*data-testid="home-promo"[\s\S]*?<\/a>/)?.[0] ?? null;
}

beforeEach(() => {
  store.promo = null;
});

describe("the home page promotion", () => {
  it("is not on the page by default", async () => {
    expect(await pill()).toBeNull();
  });

  it("switched on, shows the stored text and link, as text", async () => {
    store.promo = SALE;
    const html = (await pill())!;
    expect(html).toContain('href="/en/pilot"');
    expect(html).toContain("Half price &lt;b&gt;until Friday&lt;/b&gt;");
  });
});
