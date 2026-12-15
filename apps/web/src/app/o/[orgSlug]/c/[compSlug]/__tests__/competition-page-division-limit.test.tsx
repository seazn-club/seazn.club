// #30: the competition header says how many of the plan's divisions are used ("{count} of {max} divisions") when the plan has a limit, and
// "Add division" is off, with the reason and the way on, once the limit is reached. The page reads `divisionSlotsState` (the count the create
// charges on); drives the real async page the way competition-page-finished.test.tsx does. The header shows no entrant count, so only
// divisions are said. The write stays the authority (a 402 still answers a create); this only stops offering a door that is shut.
// Empty cases first: no limit and a failed read both leave today's text and today's link.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompetitionDesk } from "@/server/usecases/competition-desk";

const h = vi.hoisted(() => ({
  divisions: [] as { id: string; name: string; slug: string; sport_key: string; logo_storage_path: null; logo_url: null }[],
  phases: {} as Record<string, string>,
  status: "live",
  canEdit: true,
  frozen: false,
  attention: [] as { kind: string; count: number }[],
  /** #30: what `divisionSlotsState` answers (its own DB suite holds it to the create's count); null = the read failed. */
  slots: null as { used: number; limit: number | null; full: boolean; archivedHolders: number } | null,
}));

vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => ({
    auth: { orgId: "org-1" },
    org: { id: "org-1", name: "Riverside CC", slug: "riverside" },
    competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
    canEdit: h.canEdit,
  }),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: async () => ({
    id: "comp-1", org_id: "org-1", name: "Summer League", slug: "summer-league", description: null, starts_on: null, ends_on: null,
    visibility: "private", branding: null, status: h.status, created_at: new Date().toISOString(), discoverable: false, discovery: null,
    frozen: h.frozen,
  }),
  openStagesOf: async () => [],
}));
vi.mock("@/server/usecases/divisions", () => ({ listDivisions: async () => h.divisions }));
vi.mock("@/server/usecases/division-slots", () => ({
  divisionSlotsState: async () => {
    if (h.slots === null) throw new Error("db down");
    return h.slots;
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/o/riverside/c/summer-league", useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/server/logger", () => ({ log: { error: () => undefined, warn: () => undefined, info: () => undefined, debug: () => undefined } }));
vi.mock("@/server/usecases/card-stats", () => ({ listDivisionCardStats: async () => new Map(), formatLabel: () => "League" }));
vi.mock("@/server/usecases/competition-desk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/competition-desk")>()),
  getCompetitionDesk: async (): Promise<CompetitionDesk> => ({
    in_play: 0,
    in_play_fixtures: [],
    up_next: null,
    fixtures_today: 0,
    now: "2026-11-07T12:00:00.000Z",
    divisions: new Map(
      h.divisions.map((d) => [
        d.id,
        {
          phase: h.phases[d.id] as "scheduled" | "finished",
          attention: h.attention as never,
          played: 1, total: 1, unscheduled: 0, in_play: 0, entrants: 4, next: null, needs_draw_stage: null,
          fixture_names: {}, display_tz: "UTC",
        },
      ]),
    ),
  }),
}));
vi.mock("@/server/public-site/data", () => ({ resolveLogoUrl: () => null }));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
// The pass's state comes from the page's own read of the row (C2b fix round 2); these tests are about something else, so the competition holds
// no pass: a live competition, the sale open.
vi.mock("@/server/usecases/event-pass", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/event-pass")>()),
  readPassRowOnce: async () => passRowOf("none"),
}));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray | unknown[]) => {
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    return Promise.resolve([{ trial_used_at: null }]);
  },
}));
vi.mock("@/lib/billing", () => ({ checkoutTrialDays: () => 14 }));
import Page from "../page";
import { passRowOf } from "./_pass-row";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { t } from "@/lib/i18n-runtime";
import { featureReason } from "@/lib/feature-copy";
import en from "@/dictionaries/en/ui.json";

const BASE = "/o/riverside/c/summer-league";

function seed(n: number) {
  h.divisions = Array.from({ length: n }, (_, i) => ({ id: `d-${i}`, name: `Division ${i + 1}`, slug: `d-${i}`, sport_key: "badminton", logo_storage_path: null, logo_url: null }));
  h.phases = Object.fromEntries(h.divisions.map((d) => [d.id, "scheduled"]));
}
async function render(): Promise<string> {
  const el = await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(
    <CompetitionPassProvider passKey={null} paidPlan={false}>
      {el}
    </CompetitionPassProvider>,
  );
}
const has = (html: string, testId: string) => html.includes(`data-testid="${testId}"`);
const addLinks = (html: string) => html.match(new RegExp(`href="${BASE}/d/new"`, "g"))?.length ?? 0;
/** The masthead's divisions text, from its testid to the end of its span. */
const mastheadDivisions = (html: string): string => {
  const at = html.indexOf('data-testid="desk-masthead-divisions"');
  expect(at, "the masthead's divisions text is rendered").toBeGreaterThan(-1);
  return html.slice(html.indexOf(">", at) + 1, html.indexOf("</span>", at));
};
/** The add control's own tag: a disabled button at the limit, a link otherwise. */
const addControl = (html: string): string => {
  const at = html.indexOf('data-testid="desk-add-division"');
  expect(at, "the add-division control is rendered").toBeGreaterThan(-1);
  return html.slice(Math.max(html.lastIndexOf("<button", at), html.lastIndexOf("<a ", at)), html.indexOf(">", at));
};

beforeEach(() => {
  h.status = "live";
  h.canEdit = true;
  h.frozen = false;
  h.attention = [];
  h.slots = null;
  seed(2);
});

describe("a plan with no division limit, or a failed read, leaves the header and the add link as they were", () => {
  it("no limit: the visible count's own text, a link to the builder, no reason", async () => {
    h.slots = { used: 2, limit: null, full: false, archivedHolders: 0 };
    const html = await render();
    expect(mastheadDivisions(html)).toBe(t(en, "desk.masthead.divisions.other", { count: 2 }));
    expect(addLinks(html)).toBeGreaterThan(0);
    expect(has(html, "desk-add-division-limit")).toBe(false);
  });

  it("a read that throws renders the page as it was, not an error page", async () => {
    h.slots = null;
    const html = await render();
    expect(mastheadDivisions(html)).toBe(t(en, "desk.masthead.divisions.other", { count: 2 }));
    expect(addLinks(html)).toBeGreaterThan(0);
  });
});

describe("a plan with a division limit (#30)", () => {
  it("room left: '{count} of {max} divisions' in the header, the add link still a link, no reason", async () => {
    h.slots = { used: 2, limit: 4, full: false, archivedHolders: 0 };
    const html = await render();
    expect(mastheadDivisions(html)).toBe(t(en, "desk.masthead.divisionsOf.other", { count: 2, max: 4 }));
    expect(mastheadDivisions(html)).toBe("2 of 4 divisions");
    expect(addControl(html)).toMatch(/^<a /);
    expect(addLinks(html)).toBeGreaterThan(0);
    expect(has(html, "desk-add-division-limit")).toBe(false);
  });

  it("at the limit: the add control is a disabled button (no link to the builder) and the reason says the figure and the way on", async () => {
    seed(4);
    h.slots = { used: 4, limit: 4, full: true, archivedHolders: 0 };
    const html = await render();
    expect(mastheadDivisions(html)).toBe("4 of 4 divisions");
    expect(addControl(html)).toMatch(/^<button[^>]*\sdisabled(=""|\s|>)/);
    expect(addLinks(html), "no door to the builder while the create would be refused").toBe(0);
    expect(html).toContain(t(en, "desk.addDivision.atLimit", { max: 4 }));
    expect(html, "the gate's own next step is there").toContain(featureReason("divisions.per_competition.max"));
    expect(html, "nothing archived holds a slot, so nothing to explain").not.toContain(t(en, "division.limit.archivedCount"));
  });

  it("a finished competition at the limit keeps its quiet variant: the same quiet label, disabled, with the reason", async () => {
    seed(4);
    h.phases = Object.fromEntries(h.divisions.map((d) => [d.id, "finished"]));
    h.slots = { used: 4, limit: 4, full: true, archivedHolders: 0 };
    const html = await render();
    const control = addControl(html);
    expect(control, "premise: the finished phase draws the quiet variant").toContain('data-variant="quiet"');
    expect(control).toMatch(/^<button[^>]*\sdisabled(=""|\s|>)/);
    const at = html.indexOf('data-testid="desk-add-division"');
    expect(html.slice(at, html.indexOf("</button>", at))).toContain(t(en, "action.addAnotherDivision"));
    expect(has(html, "desk-add-division-limit")).toBe(true);
    expect(addLinks(html)).toBe(0);
  });

  it("a played archived division still holding a slot is named as the reason the list is shorter than the count", async () => {
    seed(3);
    h.slots = { used: 4, limit: 4, full: true, archivedHolders: 1 };
    const html = await render();
    expect(mastheadDivisions(html)).toBe("4 of 4 divisions");
    expect(html).toContain(t(en, "division.limit.archivedCount"));
  });

  it("a single-division limit reads in the singular form ('0 of 1 division')", async () => {
    seed(0);
    h.slots = { used: 0, limit: 1, full: false, archivedHolders: 0 };
    expect(mastheadDivisions(await render())).toBe("0 of 1 division");
  });

  it("an ended competition offers no add at all, so no reason either, whatever the limit", async () => {
    h.status = "completed";
    seed(4);
    h.slots = { used: 4, limit: 4, full: true, archivedHolders: 0 };
    const html = await render();
    expect(has(html, "desk-add-division")).toBe(false);
    expect(has(html, "desk-add-division-limit")).toBe(false);
  });
});
