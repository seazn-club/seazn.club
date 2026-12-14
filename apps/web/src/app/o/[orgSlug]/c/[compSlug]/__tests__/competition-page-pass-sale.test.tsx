// The competition header's Event Pass entry under the Event Pass sale (discount switch spec 2026-12-13, Task 3c): "Event Pass - from {price} one-time".
//
// The pass checkout applies the sale, so the entry's label quotes the buyer's price with the dictionary's "N% off" (a link label is a string: the
// struck-through component cannot go in it). The page reads the sale ITSELF on each visit (the layout is built once and kept while a visitor moves
// between pages, so what it carried can be older than the visit) through the REAL `passSalePercent`, over a doubled setting read at the page's own
// import path. The page, the helper and the entry are the real ones.
//
// Same scaffold as competition-page-pass-line.test.tsx beside it: the real async page, the seams below it mocked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompetitionDesk } from "@/server/usecases/competition-desk";

const h = vi.hoisted(() => ({
  canEdit: true as boolean,
  row: undefined as undefined | Record<string, unknown>,
  salePercent: null as number | null,
  otherSales: false,
  saleReads: 0,
  failSaleRead: false,
  currency: "usd" as string,
  locale: "en" as string,
}));

vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => ({
    auth: { orgId: "org-1" },
    org: { id: "org-1", name: "Riverside CC", slug: "riverside" },
    competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
    canEdit: h.canEdit,
  }),
}));
vi.mock("@/server/usecases/event-pass", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/event-pass")>()),
  readPassRowOnce: async () => h.row,
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: async () => ({
    id: "comp-1", org_id: "org-1", name: "Summer League", slug: "summer-league", description: null, starts_on: null, ends_on: null,
    visibility: "private", branding: null, status: "live", created_at: new Date().toISOString(), discoverable: false, discovery: null,
    frozen: false,
  }),
}));
vi.mock("@/server/usecases/divisions", () => ({ listDivisions: async () => [] }));
vi.mock("@/server/usecases/card-stats", () => ({ listDivisionCardStats: async () => new Map(), formatLabel: () => "League" }));
vi.mock("@/server/usecases/competition-desk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/competition-desk")>()),
  getCompetitionDesk: async (): Promise<CompetitionDesk> => ({
    in_play: 0, in_play_fixtures: [], up_next: null, fixtures_today: 0, now: "2026-11-07T12:00:00.000Z", divisions: new Map(),
  }),
}));
vi.mock("@/server/public-site/data", () => ({ resolveLogoUrl: () => null }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray | unknown[]) => {
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    return Promise.resolve([{ trial_used_at: null }]);
  },
}));
vi.mock("@/lib/billing", () => ({ checkoutTrialDays: () => 14 }));
vi.mock("@/server/usecases/external-play/online-chess-flag", () => ({ onlineChessOffered: async () => false }));
vi.mock("@/server/usecases/online-package", () => ({ listUnpaidOnlineDivisions: async () => new Set<string>() }));
vi.mock("@/server/logger", () => ({ log: { error: () => undefined, warn: () => undefined, info: () => undefined } }));
vi.mock("@/lib/discount-read", () => ({
  activeDiscounts: async () => {
    h.saleReads++;
    if (h.failSaleRead) throw new Error("the sale setting store is down");
    const other = h.otherSales ? { percent: 30, couponId: "co_other" } : null;
    return {
      stream_credit_packs: other,
      pro: other,
      event_pass: h.salePercent === null ? null : { percent: h.salePercent, couponId: "co_pass" },
    };
  },
}));

import Page from "../page";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import { PASS_FLOOR_SALE, PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import { passRowOf } from "./_pass-row";

async function render(): Promise<string> {
  const el = await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(<CompetitionPassProvider passKey={null}>{el}</CompetitionPassProvider>);
}
/** The text of the pass entry's buy link, or null when the page draws none. */
const entryOf = (html: string): string | null => {
  const m = /<a [^>]*data-pass-entry[^>]*>([\s\S]*?)<\/a>/.exec(html);
  return m === null ? null : m[1]!.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<!-- -->/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
};
const entryBuy = (price: string, dict: unknown = uiEn) => t(dict as Dict, "pass.entry.buy", { price });

beforeEach(() => {
  h.canEdit = true;
  h.row = passRowOf("none");
  h.salePercent = null;
  h.otherSales = false;
  h.saleReads = 0;
  h.failSaleRead = false;
  h.currency = "usd";
  h.locale = "en";
});

describe("the competition header's pass entry under the Event Pass sale", () => {
  it("OFF: today's label from the list price", async () => {
    const html = await render();
    expect(entryOf(html), "premise: the entry is drawn").toBe(entryBuy("$29.99"));
    expect(html).not.toContain("% off");
  });

  it("ON at 50 percent: the label quotes the buyer's price and the chip words, never the list price", async () => {
    h.salePercent = 50;
    const label = entryOf(await render());
    expect(label).toBe(entryBuy("$14.99 (50% off)"));
    expect(label).not.toContain("$29.99");
  });

  it("the percent is the stored one (5, 33, 50 and 90 each print their own price)", async () => {
    let checked = 0;
    for (const row of PASS_FLOOR_SALE.filter((r) => r.currency === "usd")) {
      h.salePercent = row.percent;
      expect(entryOf(await render()), `${row.percent}%: ${row.why}`).toBe(entryBuy(`${row.pay} (${row.percent}% off)`));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every currency prices the sale from that currency's own list price", async () => {
    h.salePercent = 50;
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      h.currency = currency;
      expect(entryOf(await render()), `${currency}: ${PASS_FLOOR_SALE_AT_50[currency].why}`).toBe(entryBuy(`${PASS_FLOOR_SALE_AT_50[currency].pay} (50% off)`));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every language says the chip in its own words, around the same figure (four distinct labels)", async () => {
    h.salePercent = 50;
    const seen = new Set<string>();
    for (const [lang, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      h.locale = lang;
      const chip = t(dict as unknown as Dict, "discount.chip", { percent: 50 });
      const label = entryOf(await render());
      expect(label, lang).toBe(entryBuy(`$14.99 (${chip})`, dict));
      seen.add(label!);
    }
    expect(seen.size).toBe(4);
  });

  it("the sale is the Event Pass's own: a sale on Pro or on the Seazn packs leaves the label at the list price", async () => {
    h.otherSales = true;
    expect(entryOf(await render())).toBe(entryBuy("$29.99"));
  });

  it("a setting that cannot be read is 'no sale': the page still renders and the label is the list price", async () => {
    h.salePercent = 50;
    h.failSaleRead = true;
    expect(entryOf(await render())).toBe(entryBuy("$29.99"));
  });

  it("reads the sale on each visit: the percent follows the setting between two renders (on, off, on again)", async () => {
    h.salePercent = 50;
    expect(entryOf(await render())).toBe(entryBuy("$14.99 (50% off)"));
    h.salePercent = null;
    expect(entryOf(await render())).toBe(entryBuy("$29.99"));
    h.salePercent = 50;
    expect(entryOf(await render())).toBe(entryBuy("$14.99 (50% off)"));
  });

  it("no offer, no read: a reader who cannot edit, and a competition whose pass is held, ended or closed, read no sale and draw no buy link", async () => {
    h.salePercent = 50;
    h.canEdit = false;
    expect(entryOf(await render()), "a viewer").toBeNull();
    expect(h.saleReads, "no read for a viewer").toBe(0);
    h.canEdit = true;
    for (const kind of ["waiting", "ended", "closed"] as const) {
      h.row = passRowOf(kind);
      expect(entryOf(await render()), kind).toBeNull();
      expect(h.saleReads, `no read for a ${kind} pass`).toBe(0);
    }
    // The positive pair: the same page and reader with no pass held DOES read it and draws the sale.
    h.row = passRowOf("none");
    expect(entryOf(await render())).toBe(entryBuy("$14.99 (50% off)"));
    expect(h.saleReads).toBeGreaterThan(0);
  });
});
