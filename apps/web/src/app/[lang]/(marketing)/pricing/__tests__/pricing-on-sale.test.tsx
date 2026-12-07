// A3: /pricing reads the on-sale registry (config/on-sale.json). Off sale, the Event Pass ticket above the plans is not rendered AT ALL
// (no empty frame), its column leaves the comparison (table and phone accordion alike — a column for an offer with no checkout behind
// it is a choice that cannot be taken), and the add-ons strip quotes the cheapest AI pack ON SALE, or drops that line when none is.
// Free and Pro are never touched: a plan is a different sale.
//
// The registry is the JSON module itself, replaced by a mutable object, so the real `onSale` reads a flipped switch and the real page
// renders. Same render harness as pricing-page.test.tsx (react-dom/server, db/auth/shell mocked).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  registry: {} as Record<string, boolean>,
  rows: [] as { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[],
}));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});
vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve(h.rows) }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => null,
  getUserOrgs: async () => [],
  getActiveOrgId: async () => null,
}));
vi.mock("@/components/marketing/marketing-shell", () => ({
  MarketingShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/analytics-track-mount", () => ({ TrackOnMount: () => null }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {} }),
  usePathname: () => "/en/pricing",
  useSearchParams: () => new URLSearchParams(),
}));

import PricingPage from "../page";
import { creditPackOptions, formatMinor } from "@/lib/currency";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { PRICING_PLAN_KEYS } from "@/lib/pricing-matrix";

// The rows the page's matrix needs to render columns at all; the figures are not what this file asserts.
const ROWS = (["community", "event_pass", "pro"] as const).flatMap((plan) => [
  { plan_key: plan, feature_key: "divisions.per_competition.max", bool_value: null, int_value: 4 },
  { plan_key: plan, feature_key: "entrants.per_division.max", bool_value: null, int_value: 64 },
  { plan_key: plan, feature_key: "registration.fee_bps", bool_value: null, int_value: 300 },
  { plan_key: plan, feature_key: "streaming.credits.monthly", bool_value: null, int_value: 3 },
]);

const render = async (): Promise<string> => {
  h.rows = ROWS;
  return renderToStaticMarkup(await PricingPage({ params: Promise.resolve({ lang: "en" }) }));
};
const columns = (markup: string): string[] => [...markup.matchAll(/data-pricing-column="([^"]+)"/g)].map((m) => m[1]!);
const accordion = (markup: string): string[] => [...markup.matchAll(/data-pricing-accordion-plan="([^"]+)"/g)].map((m) => m[1]!);

const allOn = () => {
  for (const id of SELLABLE_IDS) h.registry[id] = true;
};
beforeEach(allOn);

describe("/pricing with the Event Pass off sale", () => {
  it("on sale the ticket and its column are there (the premise every absence below is measured against)", async () => {
    const markup = await render();
    expect(markup).toContain("data-pass-stub");
    expect(markup).toContain("data-pass-price");
    expect(columns(markup)).toEqual([...PRICING_PLAN_KEYS]);
    expect(accordion(markup)).toEqual([...PRICING_PLAN_KEYS]);
    expect(PRICING_PLAN_KEYS).toContain("event_pass");
  });

  it("off sale: no ticket frame, no price, no buy link; the pass column leaves the table AND the accordion; plans stay", async () => {
    h.registry.event_pass = false;
    const markup = await render();
    expect(markup).not.toContain("data-pass-stub");
    expect(markup).not.toContain("data-pass-price");
    expect(markup).not.toContain("data-pass-column-cta");
    expect(markup).not.toContain("data-pass-cta-repeat");
    expect(markup).not.toContain("pr-pass");
    const expected = PRICING_PLAN_KEYS.filter((p) => p !== "event_pass");
    expect(expected.length, "the plans that remain").toBeGreaterThan(0);
    expect(columns(markup), "the table's columns").toEqual(expected);
    expect(accordion(markup), "the phone accordion's plans").toEqual(expected);
    // The colSpan of every section row follows the columns (+1 for the label column), never a stale count.
    const spans = [...markup.matchAll(/colSpan="(\d+)"|colspan="(\d+)"/g)].map((m) => Number(m[1] ?? m[2]));
    expect(spans.length, "section rows were rendered").toBeGreaterThan(0);
    for (const s of spans) expect(s).toBe(expected.length + 1);
  });

  it("only the Event Pass switch removes the ticket: every OTHER sellable off leaves it", async () => {
    let checked = 0;
    for (const id of SELLABLE_IDS) {
      if (id === "event_pass") continue;
      allOn();
      h.registry[id] = false;
      const markup = await render();
      expect(markup, `${id} off`).toContain("data-pass-stub");
      expect(columns(markup), `${id} off`).toContain("event_pass");
      checked++;
    }
    expect(checked).toBe(SELLABLE_IDS.length - 1);
    expect(checked).toBeGreaterThan(0);
  });
});

describe("/pricing's AI-credits add-on line", () => {
  const packs = creditPackOptions("usd");
  const line = (price: number) => `AI credits from ${formatMinor(price, "usd")}`;
  const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

  it("quotes the cheapest pack ON SALE: switching the cheapest off moves the floor to the next one", async () => {
    const byAmount = [...packs].sort((a, b) => a.amountMinor - b.amountMinor);
    expect(byAmount.length, "PREMISE: at least two packs").toBeGreaterThan(1);
    expect(text(await render()), "all on: the cheapest").toContain(line(byAmount[0]!.amountMinor));
    expect(byAmount[1]!.amountMinor, "the case must discriminate").not.toBe(byAmount[0]!.amountMinor);
    h.registry[byAmount[0]!.key as SellableId] = false;
    const t2 = text(await render());
    expect(t2).toContain(line(byAmount[1]!.amountMinor));
    expect(t2).not.toContain(line(byAmount[0]!.amountMinor));
  });

  it("every pack off: the line is dropped, with the rest of the strip intact", async () => {
    for (const p of packs) h.registry[p.key as SellableId] = false;
    const t3 = text(await render());
    expect(t3).not.toContain("AI credits from");
    expect(t3, "the other add-ons stay").toContain("Extra org");
  });
});
