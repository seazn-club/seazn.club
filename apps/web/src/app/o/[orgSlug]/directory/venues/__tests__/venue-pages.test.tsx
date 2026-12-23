// A venue's page: the top that its three tabs share, and what an archived venue and a viewer may do. The tabs' own tests are beside them.
// Which address opens which venue is in server/__tests__/venue-page.test.ts.
//
// prerender, not renderToStaticMarkup: the pages are async server components. Sport: not applicable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";
import type { ReactNode } from "react";

const m = vi.hoisted(() => ({ requireOrgPage: vi.fn(), venueForPage: vi.fn(), listVenues: vi.fn() }));
vi.mock("@/server/page-auth", () => ({ requireOrgPage: m.requireOrgPage }));
vi.mock("@/server/venue-page", () => ({ venueForPage: m.venueForPage }));
vi.mock("@/server/usecases/venues", () => ({ listVenues: m.listVenues }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn() }));

import CourtsPage from "../[venueId]/page";
import ClosuresPage from "../[venueId]/closures/page";
import HoursPage from "../[venueId]/hours/page";

const WEEK = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, open_min: 540, close_min: 1320 }));
const closed = (date: string) => ({ date, closed: true, open_min: null, close_min: null });
const court = (n: number, over: object = {}) => ({
  id: `c-${n}`, venue_id: "v-1", org_id: "org-1", name: `Court ${n}`, sort: n, tags: [], archived_at: null, created_at: `2026-01-0${n}T00:00:00Z`,
  hours: WEEK, exceptions: [closed("2026-12-24"), closed("2026-12-25")], ...over,
});
const VENUE = {
  id: "v-1", org_id: "org-1", name: "City Sports Hall", address: "14 Mill Road", sort: 0, archived_at: null as string | null, created_at: "2026-01-01T00:00:00Z",
  courts: [
    court(1), court(2), court(3),
    court(4, { hours: [], exceptions: [{ date: "2026-12-26", closed: false, open_min: 600, close_min: 840 }, closed("2026-12-30")] }),
    court(5, { archived_at: "2026-02-01T00:00:00Z" }),
  ],
};
type PageOf = (props: { params: Promise<{ orgSlug: string; venueId: string }>; searchParams: Promise<Record<string, string>> }) => Promise<ReactNode>;
const open = async (Page: PageOf, query: Record<string, string> = {}) =>
  new Response(
    (await prerender(await Page({ params: Promise.resolve({ orgSlug: "riverside", venueId: "v-1" }), searchParams: Promise.resolve(query) }))).prelude,
  ).text();
const words = (html: string) => html.replace(/<script[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const tabsOf = (html: string) =>
  [...html.match(/<nav[^>]*aria-label="Venue sections"[^>]*>([\s\S]*?)<\/nav>/)![1]!.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, label]) => [
    words(label!).trim(),
    attrs!.match(/href="([^"]*)"/)![1],
    attrs!.includes('aria-current="page"'),
  ]);

beforeEach(() => {
  // Half past midnight on Thursday the 24th in Paris, and still Wednesday the 23rd in UTC.
  vi.useFakeTimers({ now: Date.parse("2026-12-23T23:30:00Z"), toFake: ["Date"] });
  m.requireOrgPage.mockReset().mockResolvedValue({ auth: { orgId: "org-1" }, org: { id: "org-1", slug: "riverside", timezone: "Europe/Paris" }, canEdit: true });
  m.venueForPage.mockReset().mockResolvedValue(VENUE);
  m.listVenues.mockReset().mockResolvedValue([VENUE]);
});
afterEach(() => vi.useRealTimers());

describe("the top of a venue's page", () => {
  it("says today, the hours in words and this week's closures, on the organisation's clock", async () => {
    const html = await open(CourtsPage);
    const text = words(html);
    expect(html).toMatch(/<h1[^>]*>City Sports Hall<\/h1>/);
    for (const said of [
      "14 Mill Road",
      "4 courts",
      "Open all day today", // Court 4 has no hours
      "1 closure this week",
      "Today, Thu 24 Dec", // in UTC it is still Wednesday, when these courts are open
      "Court 1 Closed today",
      "Court 4 No hours set. Open all day.",
      "Court 1–3 Mon–Fri 09:00–22:00",
      "Court 1–3 closed all day",
      "Court 4 open 10:00–14:00 only",
    ]) {
      expect(text, said).toContain(said);
    }
    expect(text, "a closure after Sunday is not this week's").not.toContain("30 Dec");
    expect(html).toContain('href="/o/riverside/directory/venues"');
  });

  it("links the three tabs, with how many courts and upcoming dates there are", async () => {
    expect(tabsOf(await open(CourtsPage))).toEqual([
      ["Courts 4", "/o/riverside/directory/venues/v-1", true],
      ["Hours", "/o/riverside/directory/venues/v-1/hours", false],
      ["Closures 3", "/o/riverside/directory/venues/v-1/closures", false],
    ]);
  });

  it("hands its own address and query to the gate, and shows nothing the gate refuses", async () => {
    await open(CourtsPage, { x: "1" });
    expect(m.requireOrgPage).toHaveBeenCalledWith("riverside", { tail: "/directory/venues/v-1", search: "?x=1" });
    m.requireOrgPage.mockRejectedValue(new Error("refused"));
    await expect(open(CourtsPage)).rejects.toThrow("refused");
  });
});

describe("the other tabs", () => {
  it("each hands its own address to the gate, is marked in the strip, and opens for the court it is given", async () => {
    const table: [PageOf, string, string, RegExp][] = [
      [HoursPage as PageOf, "/hours", "Hours", /data-court-id="c-4"[\s\S]*data-testid="week-save"/],
      [ClosuresPage as PageOf, "/closures", "Closures", /Close 1 court</],
    ];
    for (const [Page, path, label, opened] of table) {
      const html = await open(Page, { court: "c-4" });
      expect(m.requireOrgPage, path).toHaveBeenLastCalledWith("riverside", { tail: `/directory/venues/v-1${path}`, search: "?court=c-4" });
      expect(tabsOf(html).filter(([, , current]) => current).map(([name]) => String(name).replace(/ \d+$/, ""))).toEqual([label]);
      expect(html, path).toMatch(opened);
      expect(words(html), "the top is still there").toContain("City Sports Hall");
    }
    expect(table).toHaveLength(2);
  });
});

describe("who may change it", () => {
  const actions = /aria-haspopup="menu"|Close courts|Edit hours|court-add-form/;
  it("an editor may; a viewer sees the same page without the actions", async () => {
    expect(await open(CourtsPage)).toMatch(actions);
    m.requireOrgPage.mockResolvedValue({ auth: { orgId: "org-1" }, org: { slug: "riverside", timezone: "Europe/Paris" }, canEdit: false });
    const html = await open(CourtsPage);
    expect(html).not.toMatch(actions);
    expect(words(html)).toContain("Court 1–3 Mon–Fri 09:00–22:00");
  });

  it("an archived venue opens, says so, and offers only Restore and Delete", async () => {
    m.venueForPage.mockResolvedValue({ ...VENUE, archived_at: "2026-06-01T00:00:00Z" });
    const html = await open(CourtsPage);
    expect(words(html)).toContain("This venue is archived.");
    expect([...html.matchAll(/role="menuitem"[^>]*>([^<]*)</g)].map((x) => x[1])).toEqual(["Delete"]);
    expect(html).toContain('data-testid="venue-restore"');
    expect(html).not.toMatch(/Close courts|Edit hours|court-add-form/);
  });
});
