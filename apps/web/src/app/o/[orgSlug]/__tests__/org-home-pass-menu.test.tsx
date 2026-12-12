// The dashboard card menu's Event Pass offer, rendered (v17 gap #353).
//
// The menu offered "Event Pass — from $29" on EVERY un-passed competition an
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
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray | unknown[], ...vals: unknown[]) => {
    void vals;
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    return Promise.resolve(h.passRows);
  },
}));

// PARTIAL: `competitionIsEnded` and `passLockReason` stay REAL. Replacing it would make this file assert
// that the page calls a stub, which is precisely the vacuity it exists to avoid.
vi.mock("@/lib/entitlements", async (orig) => ({
  ...(await orig<typeof import("@/lib/entitlements")>()),
  orgPlanKey: async () => h.planKey,
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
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
  h.planKey = "community";
  h.canEdit = true;
  h.competitions = [comp()];
  h.passRows = [];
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
