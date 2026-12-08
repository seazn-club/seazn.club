// Review I3 (plan 2026-12-06 Task C2b, fix round 1): the competition page draws the pass's dates from ITS OWN read, made on each visit and
// only after the page's membership check, never from the line the layout built.
//
// Why: the layout is built once and kept while a visitor moves between the pages below it. Driven on 2026-12-08: a waiting pass's page, back
// by links from the match page with no reload after the first match had been started from another tab, still said "Your 30 days start at the
// first match". So here the layout's provider carries a STALE (waiting) line and the page's own read says running, and the page must show
// running. The sequence is the test: the layout's answer first, the page's own second, and they disagree.
//
// Same scaffold as competition-page-online-unpaid.test.tsx beside it: the real async page, the seams below it mocked. The pass row is the one
// seam that matters here and it is a hand-built row of the exact shape `readPassRow` returns.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CompetitionDesk } from "@/server/usecases/competition-desk";

const h = vi.hoisted(() => ({
  member: true as boolean,
  row: undefined as undefined | Record<string, unknown>,
  readCalls: [] as string[],
}));

vi.mock("@/server/page-auth", () => ({
  requireCompetitionPage: async () => {
    // The real gate answers a non-member with notFound(), which throws. Nothing below it may have run.
    if (!h.member) throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
    return {
      auth: { orgId: "org-1" },
      org: { id: "org-1", name: "Riverside CC", slug: "riverside" },
      competition: { id: "comp-1", name: "Summer League", slug: "summer-league" },
      canEdit: true,
    };
  },
}));
vi.mock("@/server/usecases/event-pass", () => ({
  readPassRow: async (competitionId: string) => {
    h.readCalls.push(competitionId);
    return h.row;
  },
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
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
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

import Page from "../page";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { passLine, type PassLine } from "@/lib/event-pass-dates";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import en from "@/dictionaries/en/ui.json";

const DAY = 24 * 3_600_000;

/** The row `readPassRow` returns, for a pass whose first match started `daysIn` days ago (null: it has not started). */
function passRow(daysIn: number | null): Record<string, unknown> {
  const bought = Date.now() - 3 * DAY;
  return {
    pass_key: "event_pass",
    status: "live",
    org_tz: "UTC",
    played: null,
    pass_live: true,
    pass_started: daysIn !== null,
    pass_at: new Date(daysIn === null ? bought + 90 * DAY : Date.now() - daysIn * DAY + PASS_WINDOW_DAYS * DAY),
  };
}

/** The line the LAYOUT built when the visitor arrived, before the first match: the one that goes stale. */
const STALE: PassLine = passLine({
  dict: en as never,
  locale: "en",
  tz: "UTC",
  status: { kind: "waiting", stopsAt: new Date(Date.now() + 87 * DAY) },
  now: new Date(),
})!;

async function render(opts: { layoutLine: PassLine | null }): Promise<string> {
  const el = await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }), searchParams: Promise.resolve({}) });
  return renderToStaticMarkup(
    <CompetitionPassProvider passKey="event_pass" passLine={opts.layoutLine}>
      {el}
    </CompetitionPassProvider>,
  );
}
/** The phase of the line the page drew, or null when it drew none. */
const phaseOf = (html: string): string | null => /data-pass-line-phase="([a-z]+)"/.exec(html)?.[1] ?? null;

beforeEach(() => {
  h.member = true;
  h.row = undefined;
  h.readCalls.length = 0;
});

describe("the competition page's own pass line", () => {
  it("premise: the layout's stale line really is a waiting line, and the page row really is a running pass", () => {
    expect(STALE.phase).toBe("waiting");
    expect(passRow(2)).toMatchObject({ pass_started: true, pass_live: true });
  });

  it("draws what its own read says (running), not the layout's waiting line, once the first match has started", async () => {
    h.row = passRow(2);
    const html = await render({ layoutLine: STALE });
    expect(phaseOf(html)).toBe("running");
    expect(html).not.toContain("start at the first match");
    expect(h.readCalls).toEqual(["comp-1"]);
  });

  it("the other way too: a layout line that says running does not outlive a pass the page reads as waiting (a match taken back)", async () => {
    h.row = passRow(null);
    const running = passLine({ dict: en as never, locale: "en", tz: "UTC", status: { kind: "running", endsAt: new Date(Date.now() + 20 * DAY) }, now: new Date() })!;
    const html = await render({ layoutLine: running });
    expect(phaseOf(html)).toBe("waiting");
  });

  it("reads again on every visit: two renders, two reads, each with its own answer", async () => {
    h.row = passRow(null);
    expect(phaseOf(await render({ layoutLine: STALE }))).toBe("waiting");
    h.row = passRow(2);
    expect(phaseOf(await render({ layoutLine: STALE }))).toBe("running");
    expect(h.readCalls).toEqual(["comp-1", "comp-1"]);
  });

  it("a competition with no pass draws no line, whatever the layout holds", async () => {
    h.row = { ...passRow(null), pass_key: null, pass_live: null, pass_started: null, pass_at: null };
    const html = await render({ layoutLine: STALE });
    expect(phaseOf(html)).toBeNull();
  });

  it("asks nothing before the membership check: a visitor who is not a member is refused and the pass row is never read", async () => {
    h.member = false;
    h.row = passRow(2);
    await expect(render({ layoutLine: STALE })).rejects.toThrow(/404/);
    expect(h.readCalls).toEqual([]);
  });
});
