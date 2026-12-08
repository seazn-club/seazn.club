// Review I3 and re-review I-1 (plan 2026-12-06 Task C2b, fix rounds 1 and 2): the competition page draws the pass's STATE and DATES from ITS OWN
// read, made on each visit and only after the page's membership check, never from what the layout built.
//
// Why: the layout is built once and kept while a visitor moves between the pages below it. Driven on 2026-12-08: a waiting pass's page, back
// by links from the match page with no reload after the first match had been started from another tab, still said "Your 30 days start at the
// first match". Round 2: the entry took its state ("Event Pass active") from the layout and its line from the page, so a pass that had ended
// while the visitor stayed inside the competition drew "Event Pass active" over "The pass ended on ...". So here the layout's provider carries a
// STALE state and line and the page's own read says otherwise, and the page must show ITS read, as one thing. The sequence is the test: the
// layout's answer first, the page's own second, and they disagree.
//
// Same scaffold as competition-page-online-unpaid.test.tsx beside it: the real async page, the seams below it mocked. The pass row is the one
// seam that matters here and it is a hand-built row of the exact shape `readPassRowOnce` returns; `passScopeOf` and the entry are the real ones.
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
vi.mock("@/server/usecases/event-pass", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/event-pass")>()),
  readPassRowOnce: async (orgId: string, competitionId: string) => {
    h.readCalls.push(`${orgId}/${competitionId}`);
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
import en from "@/dictionaries/en/ui.json";
import { passRowOf } from "./_pass-row";

const DAY = 24 * 3_600_000;

type Kind = "waiting" | "running" | "ended" | "none";
const passRow = (kind: Kind) => passRowOf(kind);

/** What the LAYOUT provided when the visitor arrived, for a pass in the given state: the rung, why it stopped applying, and the line. */
function layoutOf(kind: Kind): { passKey: "event_pass" | null; lockReason: "expired" | null; line: PassLine | null } {
  const status = {
    waiting: { kind: "waiting", stopsAt: new Date(Date.now() + 87 * DAY) },
    running: { kind: "running", endsAt: new Date(Date.now() + 20 * DAY) },
    ended: { kind: "ended", endedAt: new Date(Date.now() - 4 * DAY) },
    none: { kind: "none" },
  }[kind] as Parameters<typeof passLine>[0]["status"];
  return {
    passKey: kind === "none" ? null : "event_pass",
    lockReason: kind === "ended" ? "expired" : null,
    line: passLine({ dict: en as never, locale: "en", tz: "UTC", status, now: new Date() }),
  };
}

async function render(layout: Kind): Promise<string> {
  const el = await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }), searchParams: Promise.resolve({}) });
  const l = layoutOf(layout);
  return renderToStaticMarkup(
    <CompetitionPassProvider passKey={l.passKey} lockReason={l.lockReason} passLine={l.line}>
      {el}
    </CompetitionPassProvider>,
  );
}
/** The phase of the line the page drew, or null when it drew none. */
const phaseOf = (html: string): string | null => /data-pass-line-phase="([a-z]+)"/.exec(html)?.[1] ?? null;
/** The state card the page drew: the held signal, the ended card, or neither. */
const cardOf = (html: string): "held" | "ended" | null =>
  html.includes("data-pass-held") ? "held" : html.includes("data-pass-ended") ? "ended" : null;

beforeEach(() => {
  h.member = true;
  h.row = undefined;
  h.readCalls.length = 0;
});

describe("the competition page's own pass state and line", () => {
  it("premise: the four rows really are four states, and the layout's stale answers really are stale for each", () => {
    expect(passRow("running")).toMatchObject({ pass_started: true, pass_live: true });
    expect(passRow("ended")).toMatchObject({ pass_live: false });
    expect(layoutOf("waiting").line?.phase).toBe("waiting");
    expect(layoutOf("ended").lockReason).toBe("expired");
  });

  it("draws what its own read says (running), not the layout's waiting line, once the first match has started", async () => {
    h.row = passRow("running");
    const html = await render("waiting");
    expect(phaseOf(html)).toBe("running");
    expect(html).not.toContain("start at the first match");
    expect(h.readCalls).toEqual(["org-1/comp-1"]);
  });

  it("the other way too: a layout that says running does not outlive a pass the page reads as waiting (a match taken back)", async () => {
    h.row = passRow("waiting");
    expect(phaseOf(await render("running"))).toBe("waiting");
  });

  it("reads again on every visit: two renders, two reads, each with its own answer", async () => {
    h.row = passRow("waiting");
    expect(phaseOf(await render("waiting"))).toBe("waiting");
    h.row = passRow("running");
    expect(phaseOf(await render("waiting"))).toBe("running");
    expect(h.readCalls).toEqual(["org-1/comp-1", "org-1/comp-1"]);
  });

  it("a competition with no pass draws no line and no pass card, whatever the layout holds", async () => {
    h.row = passRow("none");
    const html = await render("waiting");
    expect(phaseOf(html)).toBeNull();
    expect(cardOf(html)).toBeNull();
  });

  // Re-review I-1. The state and the line are one read: whatever the layout held, the page never draws "active" over an ended line or "ended"
  // over a running one. Every pair of (what the layout held, what the page reads) is drawn, and each is held to the same rule.
  it("state and line never contradict each other, for every layout state against every page state", async () => {
    const kinds: Kind[] = ["waiting", "running", "ended", "none"];
    let checked = 0;
    for (const layout of kinds) {
      for (const page of kinds) {
        h.row = passRow(page);
        const html = await render(layout);
        const where = `layout ${layout}, page ${page}`;
        if (page === "ended") {
          expect(cardOf(html), where).toBe("ended");
          expect(phaseOf(html), where).toBe("ended");
        } else if (page === "none") {
          expect(cardOf(html), where).toBeNull();
          expect(phaseOf(html), where).toBeNull();
        } else {
          expect(cardOf(html), where).toBe("held");
          expect(phaseOf(html), where).toBe(page);
        }
        checked++;
      }
    }
    expect(checked, "anti-vacuity: 4 x 4 pairs drawn").toBe(16);
  });

  it("the pass has ended while the layout is old: the ended card carries the ended line, and nothing says the pass is active", async () => {
    h.row = passRow("ended");
    const html = await render("running");
    expect(cardOf(html)).toBe("ended");
    expect(phaseOf(html)).toBe("ended");
    expect(html).not.toContain("data-pass-held");
    expect(html).not.toMatch(/Event Pass active/i);
    expect(html).toContain("The pass ended on");
  });

  it("asks nothing before the membership check: a visitor who is not a member is refused and the pass row is never read", async () => {
    h.member = false;
    h.row = passRow("running");
    await expect(render("waiting")).rejects.toThrow(/404/);
    expect(h.readCalls).toEqual([]);
  });
});
