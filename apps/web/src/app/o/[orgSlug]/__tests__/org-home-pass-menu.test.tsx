// The dashboard card menu's Event Pass offer, rendered (v17 gap #353).
//
// The menu offered "Event Pass — $29" on EVERY un-passed competition an
// editor could see, including ones that were finished or archived. The checkout
// route refuses those with a 410 — but a live button that leads to a refusal is
// still a promise the product cannot keep.
//
// Rendered rather than source-scanned, deliberately. `pass-entry-points.test.ts`
// is a source scan and it says so: a scan pins syntax rather than meaning, and
// the task 6 review found `passLock.get(c.id) === "terminal"` satisfying every
// assertion in that file while re-shipping #301 for every other reason. The
// specific hole this file exists to close is a suppression built on a column the
// query never selected, which answers "still running" for every competition on
// the page: a source scan cannot tell that apart from a working gate.
//
// Rendered through react-dom/server — vitest runs `environment: "node"` and this
// workspace has no jsdom (same pattern as the upgrade page's own suite).
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const h = vi.hoisted(() => ({
  planKey: "community" as string,
  canEdit: true,
  competitions: [] as Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    ends_on: string | null;
  }>,
  // The held-pass rows the page's one query answers with. Empty for every case that is about the OFFER (a held pass suppresses it and
  // would make those pass for the wrong reason); the case at the foot sets one.
  passRows: [] as Array<{ competition_id: string; pass_key: string; status: string; pass_live: boolean }>,
  // The plan table the page's REAL `sellablePassRungs` reads (`plan_entitlements`): the pass rung's rows and the plan's. Empty means a plan the
  // pass beats nowhere. `entitlementReads` counts how often it was asked, so "once per page, never per card" is a number and not a comment.
  entitlements: [] as Array<{ plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }>,
  entitlementReads: 0,
  // The Event Pass sale (discount switch, Task 3c): what the setting read answers, how often it was asked, and whether it fails.
  salePercent: null as number | null,
  otherSales: false,
  saleReads: 0,
  failSaleRead: false,
  currency: "usd" as string,
  locale: "en" as string,
}));

vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async () => ({
    // `userId: null` keeps the onboarding write out of the way — it is a
    // dynamic import of a module that talks to Postgres, and this page renders
    // it before anything else.
    auth: { orgId: "org-1", via: "session", userId: null, role: "owner", keyId: null },
    user: { id: "u-1" },
    org: { id: "org-1", name: "Riverside CC", slug: "riverside", role: "owner" },
    canEdit: h.canEdit,
  }),
}));

vi.mock("@/server/usecases/competitions", () => ({
  listCompetitions: async () => ({ items: h.competitions, next_cursor: null }),
}));
vi.mock("@/server/usecases/card-stats", () => ({
  listCompetitionCardStats: async () => new Map(),
  nextLine: () => null,
}));
// Match Day C7: the page reads today's counts for its deck. None today — every card here is a quiet one.
vi.mock("@/server/usecases/match-day", () => ({
  competitionsFixturesToday: async () => ({ day: "2026-11-08", tz: "UTC", counts: new Map(), next: new Map() }),
}));

// The only query the page issues itself is the held-pass read. Nothing holds a pass unless a case sets `h.passRows` — a held pass
// suppresses the offer on its own and would make every case about the offer pass for the wrong reason.
// The time zone note is its own concern (server/usecases/org-time-zone-note.ts); this page test is about something else.
vi.mock("@/server/usecases/org-time-zone-note", () => ({ timeZoneNoteFor: vi.fn(async () => null) }));
// So is the name banner (server/usecases/org-name-note.ts).
vi.mock("@/server/usecases/org-name-note", () => ({ orgNameNoteFor: vi.fn(async () => null) }));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray | unknown[], ...vals: unknown[]) => {
    void vals;
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    // The plan table read (`rungsExceedingPlan`) is told apart by the table it names; every other tagged query is the held-pass read.
    if ((strings as readonly string[]).join("?").includes("plan_entitlements")) {
      h.entitlementReads++;
      return Promise.resolve(h.entitlements);
    }
    return Promise.resolve(h.passRows);
  },
}));

// PARTIAL: `competitionIsEnded` and `passLockReason` stay REAL. Replacing it would make this file assert
// that the page calls a stub, which is precisely the vacuity it exists to avoid.
vi.mock("@/lib/entitlements", async (orig) => ({
  ...(await orig<typeof import("@/lib/entitlements")>()),
  orgPlanKey: async () => h.planKey,
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => h.currency }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => h.locale }));
// The sale read the page reaches through `passSalePercent` (the buyer side of the setting, `@/lib/discount-read`): doubled at the page's own
// import path so the REAL helper and the REAL page run over it.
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
vi.mock("@/components/billing-banner", () => ({ BillingBanner: () => null }));

// The card menu, stubbed down to the one thing under test. <CardMenu> renders
// its items only once OPENED (it is a client popover), so against the real
// component every assertion below would read "absent" forever — a green suite
// pinning nothing at all. (Match Day C7: the cards themselves are real now —
// `components/v2/org-home/home-cards.tsx` renders on the server as-is.)
vi.mock("@/components/ui/card-menu", () => ({
  CardMenu: (p: { items: Array<{ label: string; href: string }> }) => (
    <ul data-card-menu>
      {p.items.map((i) => (
        <li key={i.href} data-menu-href={i.href}>
          {i.label}
        </li>
      ))}
    </ul>
  ),
}));

import Page from "../page";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import { PASS_FLOOR_SALE, PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";

const comp = (over: Partial<(typeof h.competitions)[number]> = {}) => ({
  id: "comp-1",
  name: "Summer League",
  slug: "summer-league",
  status: "live",
  ends_on: null as string | null,
  ...over,
});

// Match Day C7: a finished competition (completed or archived) is hidden until "Show finished" is on. The cases about a
// finished one render with the switch on (`?finished=1`), so the card whose menu is under test is on the page at all — and
// `onPage` below fails any case whose card is missing, so an absent offer can never be an absent card.
const render = async (query: Record<string, string> = {}): Promise<string> =>
  renderToStaticMarkup(
    await Page({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(query) }),
  );
const onPage = (html: string) => html.includes('data-menu-href="/o/riverside/c/summer-league/settings"');

/** Does the card menu invite a pass purchase? Keyed on the HREF rather than on
 *  the price string: the label is derived from the ladder floor and moves with
 *  a price change, while the upgrade route is what the offer actually is. */
const offersPass = (html: string) => html.includes('data-menu-href="/o/riverside/c/summer-league/upgrade"');

beforeEach(() => {
  h.entitlements = [];
  h.entitlementReads = 0;
  h.planKey = "community";
  h.canEdit = true;
  h.competitions = [comp()];
  h.passRows = [];
  h.salePercent = null;
  h.otherSales = false;
  h.saleReads = 0;
  h.failSaleRead = false;
  h.currency = "usd";
  h.locale = "en";
});

// #262 (owner ruling 2026-12-15): the pass is offered to Pro wherever a rung beats Pro, the rule the competition layout already uses
// (`sellablePassRungs`). The page runs the REAL helper over a doubled plan table, so the item follows the table and not a flag.
describe("the card menu offers the pass to a paid plan only where a rung beats it", () => {
  // Inputs, not expectations: a pass that is bigger than Pro on one axis, and one that is not.
  const BEATS_PRO = [
    { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 64 },
    { plan_key: "pro", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 },
  ];
  const BEATS_NOTHING = [
    { plan_key: "event_pass", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 4 },
    { plan_key: "pro", feature_key: "divisions.per_competition.max", bool_value: null, int_value: 10 },
  ];

  it("offers it on a Pro competition when the pass beats Pro", async () => {
    h.planKey = "pro";
    h.entitlements = BEATS_PRO;
    expect(offersPass(await render())).toBe(true);
  });

  it("offers nothing on a Pro competition when the pass beats Pro nowhere (the positive pair above makes this absence mean something)", async () => {
    h.planKey = "pro";
    h.entitlements = BEATS_NOTHING;
    const html = await render();
    expect(onPage(html), "the card is there").toBe(true);
    expect(offersPass(html)).toBe(false);
    expect(h.entitlementReads, "the table was asked").toBe(1);
  });

  it("never re-sells a pass the competition already holds, and the seal is drawn", async () => {
    h.planKey = "pro";
    h.entitlements = BEATS_PRO;
    h.passRows = [{ competition_id: "comp-1", pass_key: "event_pass", status: "live", pass_live: true }];
    const html = await render();
    expect(html).toContain('data-pass-held-rung="event_pass"');
    expect(offersPass(html)).toBe(false);
  });

  it("asks the plan table ONCE per page, however many competitions are listed, and not at all on Community", async () => {
    h.planKey = "pro";
    h.entitlements = BEATS_PRO;
    h.competitions = [comp(), comp({ id: "comp-2", slug: "winter-league", name: "Winter League" }), comp({ id: "comp-3", slug: "spring-cup", name: "Spring Cup" })];
    const html = await render();
    expect(html.match(/data-menu-href="\/o\/riverside\/c\/[a-z-]+\/upgrade"/g)?.length, "all three cards carry the offer").toBe(3);
    expect(h.entitlementReads).toBe(1);
    h.entitlementReads = 0;
    h.planKey = "community";
    await render();
    expect(h.entitlementReads, "the whole ladder is sellable on Community: no query").toBe(0);
  });

  it("a viewer who cannot edit is offered nothing on Pro either", async () => {
    h.planKey = "pro";
    h.entitlements = BEATS_PRO;
    h.canEdit = false;
    expect(offersPass(await render())).toBe(false);
  });
});

describe("the dashboard card menu offers the pass only while it could apply", () => {
  it("offers it on a running competition — the positive this whole file rests on", async () => {
    // Without this every absence below is satisfied by a page that offers the
    // pass to nobody, which is a different bug wearing this fix's clothes.
    const html = await render();
    expect(offersPass(html)).toBe(true);
    expect(html).toContain("Event Pass");
  });

  it("drops it on a COMPLETED competition", async () => {
    h.competitions = [comp({ status: "completed" })];
    const html = await render({ finished: "1" });
    expect(onPage(html), "the finished card is shown with the switch on").toBe(true);
    expect(offersPass(html)).toBe(false);
    // The rest of the menu is untouched — this suppresses one item, not the card.
    expect(html).toContain('data-menu-href="/o/riverside/c/summer-league/schedule"');
  });

  it("drops it on an ARCHIVED competition", async () => {
    h.competitions = [comp({ status: "archived" })];
    const html = await render({ finished: "1" });
    expect(onPage(html), "the archived card is shown with the switch on").toBe(true);
    expect(offersPass(html)).toBe(false);
  });

  it("KEEPS it on a still-LIVE competition long past its end date: the date is stale, the event is not over", async () => {
    h.competitions = [comp({ ends_on: "2020-01-01" })];
    const html = await render();
    expect(onPage(html), "a live competition is never hidden").toBe(true);
    expect(offersPass(html)).toBe(true);
  });
});

// A pass row can still name the retired larger rung for a short while after the change (one the old app wrote between the migration and the
// deploy). The card's seal answers with the rung that is sold, so no label lookup meets a key the dictionary has no name for.
describe("the seal on a held card names a rung that is sold", () => {
  const held = (passKey: string, over: Partial<(typeof h.passRows)[number]> = {}) => [
    { competition_id: "comp-1", pass_key: passKey, status: "live", pass_live: true, ...over },
  ];

  it("stamps the held rung on the seal, and the offer is gone", async () => {
    h.passRows = held("event_pass");
    const html = await render();
    expect(html).toContain('data-pass-held-rung="event_pass"');
    expect(offersPass(html)).toBe(false);
  });

  it("is lit while the pass applies, finished competition or not, and torn once its window is over", async () => {
    const seal = (html: string) => [html.includes('data-pass-held="true"'), html.includes('data-pass-ended="true"')];
    h.passRows = held("event_pass");
    expect(seal(await render()), "applies").toEqual([true, false]);
    h.passRows = held("event_pass", { pass_live: false });
    expect(seal(await render()), "over").toEqual([false, true]);
    h.competitions = [comp({ status: "completed" })];
    h.passRows = held("event_pass", { status: "completed" });
    const finished = await render({ finished: "1" });
    expect(onPage(finished), "the finished card is shown with the switch on").toBe(true);
    expect(seal(finished), "a finished competition whose pass applies").toEqual([true, false]);
  });

  it("reads a row that names the retired larger rung as the one pass", async () => {
    h.passRows = held("event_pass_l");
    const html = await render();
    expect(html).toContain('data-pass-held-rung="event_pass"');
    expect(html).not.toContain("event_pass_l");
    expect(offersPass(html)).toBe(false);
  });
});

// The menu item's label is the pass's price (discount switch, Task 3c): while the Event Pass sale is on the pass checkout charges the
// sale, so the label quotes the buyer's price with the dictionary's "N% off" (a menu label is a string: the struck-through component cannot go
// in it). The page's own read is driven end to end: the REAL page, the REAL `passSalePercent` over a doubled setting read.
describe("the card menu's pass label under the Event Pass sale", () => {
  const LABEL = /<li data-menu-href="\/o\/riverside\/c\/summer-league\/upgrade">([^<]*)<\/li>/;
  const labelOf = (html: string) => (LABEL.exec(html)?.[1] ?? "").replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&");
  const DICTS = [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const;
  const menuBuy = (price: string, dict: unknown = uiEn) => t(dict as Dict, "pass.menu.buy", { price });

  it("OFF: today's label, from the list price, and the setting is read (a switch that is off is an answer, not an absence)", async () => {
    const html = await render();
    expect(offersPass(html), "premise: the offer is there").toBe(true);
    expect(labelOf(html)).toBe(menuBuy("$29.99"));
    expect(html).not.toContain("% off");
    expect(h.saleReads).toBeGreaterThan(0);
  });

  it("ON at 50 percent: the label quotes the buyer's price and the chip words, never the list price", async () => {
    h.salePercent = 50;
    const label = labelOf(await render());
    expect(label).toBe(menuBuy("$14.99 (50% off)"));
    expect(label).not.toContain("$29.99");
  });

  it("the percent is the stored one (5, 33, 50 and 90 each print their own price)", async () => {
    let checked = 0;
    for (const row of PASS_FLOOR_SALE.filter((r) => r.currency === "usd")) {
      h.salePercent = row.percent;
      expect(labelOf(await render()), `${row.percent}%: ${row.why}`).toBe(menuBuy(`${row.pay} (${row.percent}% off)`));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every currency prices the sale from that currency's own list price", async () => {
    h.salePercent = 50;
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      h.currency = currency;
      expect(labelOf(await render()), `${currency}: ${PASS_FLOOR_SALE_AT_50[currency].why}`).toBe(menuBuy(`${PASS_FLOOR_SALE_AT_50[currency].pay} (50% off)`));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every language says the chip in its own words, around the same figure (four distinct labels)", async () => {
    h.salePercent = 50;
    const seen = new Set<string>();
    for (const [lang, dict] of DICTS) {
      h.locale = lang;
      const chip = t(dict as unknown as Dict, "discount.chip", { percent: 50 });
      const label = labelOf(await render());
      expect(label, lang).toBe(menuBuy(`$14.99 (${chip})`, dict));
      seen.add(label);
    }
    expect(seen.size).toBe(4);
  });

  it("the sale is the Event Pass's own: a sale on Pro or on the Seazn packs leaves the label at the list price", async () => {
    h.otherSales = true;
    expect(labelOf(await render())).toBe(menuBuy("$29.99"));
  });

  it("a setting that cannot be read is 'no sale': the page still renders, the label is the list price", async () => {
    h.salePercent = 50;
    h.failSaleRead = true;
    const html = await render();
    expect(offersPass(html)).toBe(true);
    expect(labelOf(html)).toBe(menuBuy("$29.99"));
  });

  it("no offer, no read: a reader who cannot edit, and a paid plan the pass does not beat, see no pass item and the setting is not read for it", async () => {
    h.salePercent = 50;
    h.canEdit = false;
    let html = await render();
    expect(offersPass(html), "a viewer is not offered the pass").toBe(false);
    expect(h.saleReads, "no read for a viewer").toBe(0);
    h.canEdit = true;
    h.planKey = "pro";
    html = await render();
    expect(offersPass(html), "a paid plan is not offered the pass").toBe(false);
    expect(h.saleReads, "no read for a paid plan").toBe(0);
    // The positive pair: the same page, a community editor, does read it and draws the sale.
    h.planKey = "community";
    expect(labelOf(await render())).toBe(menuBuy("$14.99 (50% off)"));
    expect(h.saleReads).toBeGreaterThan(0);
  });

  it("a finished competition has no pass item, sale or not", async () => {
    h.salePercent = 50;
    h.competitions = [comp({ status: "completed" })];
    expect(offersPass(await render({ finished: "1" }))).toBe(false);
  });
});
