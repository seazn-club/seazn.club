// A3: /pricing reads the on-sale registry (config/on-sale.json). Off sale, the Event Pass ticket above the plans is not rendered AT ALL
// (no empty frame), its column leaves the comparison (table and phone accordion alike — a column for an offer with no checkout behind
// it is a choice that cannot be taken), and the add-ons strip quotes the cheapest Seazn credit pack ON SALE (at the price a buyer pays), or
// drops that line when none is. Free and Pro are never touched: a plan is a different sale.
//
// The registry is the JSON module itself, replaced by a mutable object, so the real `onSale` reads a flipped switch and the real page
// renders. Same render harness as pricing-page.test.tsx (react-dom/server, db/auth/shell mocked).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  currency: "usd" as "usd" | "eur" | "gbp" | "inr",
  /** What `activeDiscounts()` answers; every switch off unless a test turns one on (the `beforeEach` puts it back). */
  discounts: { stream_credit_packs: null, pro: null, event_pass: null } as Record<
    "stream_credit_packs" | "pro" | "event_pass",
    { percent: number; couponId: string; months?: number } | null
  >,
  registry: {} as Record<string, boolean>,
  rows: [] as { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[],
}));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});
vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve(h.rows) }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency, orgSubscriptionCurrency: async () => null }));
// The READ of the sale switches, at the seam the page imports it from (the real read and its decode are proven by lib/__tests__/discount-settings.test.ts).
vi.mock("@/lib/discount-read", () => ({ activeDiscounts: async () => h.discounts }));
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
import { formatMinor, SUPPORTED_CURRENCIES, type Currency } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { STREAM_CREDIT_PACKS, streamPackAmountMinor } from "@/lib/stream-credit-packs";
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
beforeEach(() => {
  allOn();
  h.currency = "usd";
  h.discounts = { stream_credit_packs: null, pro: null, event_pass: null };
});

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

describe("/pricing's add-ons strip: Seazn credits, Online chess tournament, Extra org", () => {
  // The expected figures come from the catalogue and the discount rule themselves, never typed: the pack amounts the checkout charges
  // (`streamPackAmountMinor`) and the half-up sale arithmetic (`shownPrice`), each over the packs as the table declares them.
  const sizes = STREAM_CREDIT_PACKS.map((p) => p.size);
  const listOf = (size: number, currency: Currency): number => {
    const pack = STREAM_CREDIT_PACKS.find((p) => p.size === size)!;
    return streamPackAmountMinor(pack, currency)!;
  };
  const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  /** The three items as the strip prints them, in order; `price` is whatever the first one says it costs. */
  const STRIP = /Seazn credits from (\S+) ＋ Online chess tournament ＋ Extra org/;

  it("lists the three items in order, and the Seazn credits price is the LOWEST pack's, in every currency", async () => {
    let checked = 0;
    for (const currency of SUPPORTED_CURRENCIES) {
      h.currency = currency;
      const lists = sizes.map((s) => listOf(s, currency));
      expect(new Set(lists).size, `${currency}: the packs differ in price, so lowest and highest cannot be confused`).toBeGreaterThan(1);
      const m = STRIP.exec(text(await render()));
      expect(m, `${currency}: the strip reads Seazn credits, Online chess tournament, Extra org, in that order`).not.toBeNull();
      expect(m![1], `${currency}: the lowest pack`).toBe(formatMinor(Math.min(...lists), currency));
      expect(m![1], `${currency}: not the highest pack`).not.toBe(formatMinor(Math.max(...lists), currency));
      checked++;
    }
    expect(checked, "every supported currency was checked").toBe(SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("no AI credits item is left in the strip", async () => {
    expect(text(await render())).not.toContain("AI credits from");
  });

  it("with a Seazn credit-pack sale ON the price is the lowest pack's SALE price; Pro's and the pass's switches do not move it", async () => {
    const lowestList = Math.min(...sizes.map((s) => listOf(s, "usd")));
    h.discounts = { stream_credit_packs: { percent: 50, couponId: "coupon_packs" }, pro: null, event_pass: null };
    const sale = shownPrice(lowestList, 50).payMinor;
    expect(sale, "PREMISE: the sale price is not the list price").not.toBe(lowestList);
    expect(STRIP.exec(text(await render()))![1]).toBe(formatMinor(sale, "usd"));
    // The other two products' switches leave the pack line at its list price.
    h.discounts = { stream_credit_packs: null, pro: { percent: 50, couponId: "coupon_pro", months: 1 }, event_pass: { percent: 50, couponId: "coupon_pass" } };
    expect(STRIP.exec(text(await render()))![1]).toBe(formatMinor(lowestList, "usd"));
  });

  it("quotes the cheapest pack ON SALE: switching the cheapest off moves the floor to the next one", async () => {
    const bySize = sizes.map((size) => ({ size, list: listOf(size, "usd") })).sort((a, b) => a.list - b.list);
    expect(bySize.length, "PREMISE: at least two packs").toBeGreaterThan(1);
    expect(STRIP.exec(text(await render()))![1], "all on: the cheapest").toBe(formatMinor(bySize[0]!.list, "usd"));
    expect(bySize[1]!.list, "the case must discriminate").not.toBe(bySize[0]!.list);
    h.registry[`stream_pack_${bySize[0]!.size}` as SellableId] = false;
    expect(STRIP.exec(text(await render()))![1]).toBe(formatMinor(bySize[1]!.list, "usd"));
  });

  it("every pack off: the credits item is dropped, with Online chess tournament and Extra org still there in order", async () => {
    for (const size of sizes) h.registry[`stream_pack_${size}` as SellableId] = false;
    const t3 = text(await render());
    expect(t3).not.toContain("Seazn credits from");
    expect(t3, "the other two add-ons stay, in order").toMatch(/Online chess tournament ＋ Extra org/);
  });
});
