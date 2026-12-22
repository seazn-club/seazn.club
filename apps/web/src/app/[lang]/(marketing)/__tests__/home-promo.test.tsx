// The home page's promotion pill: what staff stored is what the hero shows. The store is mocked at the seam the page reads it from (its own
// test is app/api/admin/settings/home-promo); the page, the pill and the dictionaries are real, and only the shell is stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HomePromo } from "@/lib/home-promo";
import { renderPage, textOf } from "../product/__tests__/_render";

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
  link: "/pricing",
  endsAt: null,
  tag: { en: "Sale", fr: "Promo", es: "", nl: "" },
  message: { en: "Half price <b>until Friday</b>", fr: "Moitié prix jusqu'à vendredi", es: "", nl: "" },
};

/** The pill's own markup, or null when the page has none. */
async function pill(lang: string): Promise<string | null> {
  const html = await renderPage(HomePage, { lang });
  expect(html, "the home hero is on the page").toContain('data-testid="hero-event-link"');
  return html.match(/<a [^>]*data-testid="home-promo"[\s\S]*?<\/a>/)?.[0] ?? null;
}

beforeEach(() => {
  store.promo = null;
});

describe("the home page promotion", () => {
  it("is not on the page before staff switch it on", async () => {
    expect(await pill("en")).toBeNull();
    store.promo = { ...SALE, on: false };
    expect(await pill("en")).toBeNull();
  });

  it("shows the stored text and link in the visitor's language, as text", async () => {
    store.promo = SALE;
    const en = (await pill("en"))!;
    expect(en).toContain('href="/en/pricing"');
    expect(en).toContain("Half price &lt;b&gt;until Friday&lt;/b&gt;");
    const fr = (await pill("fr"))!;
    expect(fr).toContain('href="/fr/pricing"');
    expect(textOf(fr)).toContain("Moitié prix jusqu'à vendredi");
  });

  it("with English text only, English visitors see it and French visitors see none", async () => {
    store.promo = { ...SALE, message: { ...SALE.message, fr: "" } };
    expect(textOf((await pill("en"))!)).toContain("Sale Half price");
    expect(await pill("fr")).toBeNull();
  });

  it("without a tag, it is the message alone", async () => {
    // The chip is the pill's one lime-filled element.
    const CHIP = "bg-[var(--mk-lime)] ";
    store.promo = SALE;
    expect(await pill("en")).toContain(CHIP);
    store.promo = { ...SALE, tag: { ...SALE.tag, en: "" } };
    const en = (await pill("en"))!;
    expect(textOf(en).trim()).toMatch(/^Half price/);
    expect(en).not.toContain(CHIP);
  });
});
