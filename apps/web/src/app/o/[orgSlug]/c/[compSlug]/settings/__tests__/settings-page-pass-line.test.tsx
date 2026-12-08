// Re-review I-1 (plan 2026-12-06 Task C2b, fix round 2): the competition SETTINGS page draws the pass's state and dates from ITS OWN read of the
// pass's row, made on each visit and only after the page's membership check, exactly as the competition page does (competition-page-pass-line).
//
// Why: the settings page mounts the same Event Pass entry and gave it no line of its own, so it drew the line the layout built once and kept, and
// took the state ("Event Pass active") from the layout as well. The competition page had been given its own read, so the same pass could read
// "start at the first match" on Settings and "Ends 11 Jan" beside the title, and a pass that ended while the visitor stayed inside the
// competition drew "Event Pass active" over "The pass ended on ...". Here the layout's provider carries a STALE state and line, the page's read
// says otherwise, and what is drawn must be the page's read, as one thing.
//
// Same scaffold as settings-pass-entry-slot.test.tsx: the real async page, the seams below it mocked, the real entry and provider. The pass row is
// the seam that matters and it is a hand-built row of the shape `readPassRowOnce` returns; `passScopeOf` is the real one.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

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
      org: { id: "org-1", name: "Riverside CC", slug: "riverside", branding: null },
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
  openStagesOf: async () => [],
  getCompetition: async () => ({
    id: "comp-1", org_id: "org-1", name: "Summer League", slug: "summer-league", description: null, starts_on: null, ends_on: null,
    visibility: "private", branding: null, status: "live", created_at: new Date().toISOString(), discoverable: false, discovery: null,
    frozen: false,
  }),
}));
vi.mock("@/server/usecases/divisions", () => ({ listDivisions: async () => [] }));
vi.mock("@/lib/entitlements", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/entitlements")>()),
  hasFeature: async () => false,
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "usd" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/components/v2/competition-settings", () => ({ CompetitionSettings: () => <div data-competition-settings-stub /> }));
vi.mock("@/components/v2/archived-divisions", () => ({ ArchivedDivisions: () => <div data-archived-divisions-stub /> }));
vi.mock("@/lib/db", () => {
  const sql = (strings: TemplateStringsArray | unknown[]) => {
    if (!Array.isArray(strings) || !("raw" in strings)) return { __fragment: strings };
    const text = (strings as TemplateStringsArray).join(" ");
    if (text.includes("organizations")) return Promise.resolve([{ trial_used_at: null }]);
    if (text.includes("d.youth")) return Promise.resolve([{ youth: false }]);
    return Promise.resolve([{ total: 0, underway: 0, done: 0, scheduled: 0 }]);
  };
  return { sql, withTenant: async (_orgId: string, cb: (tx: typeof sql) => unknown) => cb(sql) };
});
vi.mock("@/lib/billing", () => ({ checkoutTrialDays: () => 14 }));

import Page from "../page";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { passLine, type PassLine } from "@/lib/event-pass-dates";
import en from "@/dictionaries/en/ui.json";
import { passRowOf } from "../../__tests__/_pass-row";

const DAY = 24 * 3_600_000;
type Kind = "waiting" | "running" | "ended" | "none";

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
  const el = await Page({ params: Promise.resolve({ orgSlug: "riverside", compSlug: "summer-league" }) });
  const l = layoutOf(layout);
  return renderToStaticMarkup(
    <CompetitionPassProvider passKey={l.passKey} lockReason={l.lockReason} passLine={l.line}>
      {el}
    </CompetitionPassProvider>,
  );
}
const phaseOf = (html: string): string | null => /data-pass-line-phase="([a-z]+)"/.exec(html)?.[1] ?? null;
const cardOf = (html: string): "held" | "ended" | null =>
  html.includes("data-pass-held") ? "held" : html.includes("data-pass-ended") ? "ended" : null;

beforeEach(() => {
  h.member = true;
  h.row = undefined;
  h.readCalls.length = 0;
});

describe("the settings page's own pass state and line", () => {
  it("draws what its own read says (running), not the layout's waiting line, once the first match has started", async () => {
    h.row = passRowOf("running");
    const html = await render("waiting");
    expect(phaseOf(html)).toBe("running");
    expect(html).not.toContain("start at the first match");
    expect(h.readCalls).toEqual(["org-1/comp-1"]);
  });

  it("state and line never contradict each other, for every layout state against every page state", async () => {
    const kinds: Kind[] = ["waiting", "running", "ended", "none"];
    let checked = 0;
    for (const layout of kinds) {
      for (const page of kinds) {
        h.row = passRowOf(page);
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
    h.row = passRowOf("ended");
    const html = await render("running");
    expect(cardOf(html)).toBe("ended");
    expect(html).not.toContain("data-pass-held");
    expect(html).not.toMatch(/Event Pass active/i);
    expect(html).toContain("The pass ended on");
  });

  it("reads again on every visit: two renders, two reads, each with its own answer", async () => {
    h.row = passRowOf("waiting");
    expect(phaseOf(await render("waiting"))).toBe("waiting");
    h.row = passRowOf("running");
    expect(phaseOf(await render("waiting"))).toBe("running");
    expect(h.readCalls).toEqual(["org-1/comp-1", "org-1/comp-1"]);
  });

  it("asks nothing before the membership check: a visitor who is not a member is refused and the pass row is never read", async () => {
    h.member = false;
    h.row = passRowOf("running");
    await expect(render("waiting")).rejects.toThrow(/404/);
    expect(h.readCalls).toEqual([]);
  });
});
