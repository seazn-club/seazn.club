// W6 app PR B Task 3 (P19): the embeddable standings widget and a double elimination's shared places.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const embedDivisionData = vi.fn();
// W5 T8: the page reads the departure notes' ledger (`division_events`) through loadTableWithdrawals - SQL, a real database's job
// (table-withdrawal-retry-reinstate). Unmocked, this file reached the database. Here it answers no departures (the same importOriginal
// partial mock as competition-hub.test.ts): the footnote is not what this file tests.
vi.mock("@/server/public-site/table-withdrawals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/table-withdrawals")>()),
  loadTableWithdrawals: async () => [],
}));
// W5 app PR B C5 (X-ADJ-4): the page's points-adjustment read (`loadPointsAdjustments`) is SQL - a real database's job
// (points-adjustment-surfaces-db, which renders this page against one). Unmocked, this file read "DATABASE_URL is not set" in the unit job. It answers no
// adjustments: the footnote is not what this file tests.
vi.mock("@/server/public-site/points-adjustments", () => ({ loadPointsAdjustments: async () => [] }));
vi.mock("@/server/embed-data", () => ({
  embedDivisionData: (...a: unknown[]) => embedDivisionData(...a),
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));


import type { PublicFixture, PublicEntrant } from "@/server/public-site/data";
import type { EmbedPayload } from "@/server/embed-data";
import EmbedWidgetPage from "../page";

// W6 app PR B, Task 3 (P19; X-FR-7): the embeddable standings widget never draws a TABLE for a bracket stage - a double elimination's
// finished placement snapshot (two rows sharing 5th, two sharing 7th) reaches a club's website as the BRACKET, as the division page's
// table tab draws it (ST-G7), so no shared-place chip and no "5" row is printed there at all. The same snapshot on a league IS a table
// (the positive pair: the widget is not blind), and still no chip (a league's level rank is not a shared place).
const entrant = (id: string, n: number): PublicEntrant => ({
  id,
  division_id: "d1",
  kind: "individual",
  display_name: `Side ${n}`,
  seed: n,
  status: "confirmed",
  members: [],
  team_display: null,
  badge_url: null,
});
const IDS = Array.from({ length: 8 }, (_, i) => `e${i + 1}`);
/** The rulebook's 8-draw places (RB6 section 10), stored in row order. */
const PLACES = [1, 2, 3, 4, 5, 5, 7, 7];
const fixture = (over: Partial<PublicFixture>): PublicFixture => ({
  id: "f1",
  division_id: "d1",
  stage_id: "s1",
  pool_id: null,
  round_no: 1,
  seq_in_round: 1,
  home_entrant_id: "e1",
  away_entrant_id: "e2",
  home_slot_label: null,
  away_slot_label: null,
  scheduled_at: "2026-09-25T09:00:00.000Z",
  venue: null,
  court_label: null,
  venue_name: null,
  court_name: null,
  status: "decided",
  outcome: { kind: "win", winner: "e1", loser: "e2" } as never,
  summary: null,
  last_seq: null,
  ...over,
});
const payload = (kind: string): EmbedPayload => ({
  org: { id: "o1", slug: "test-org", name: "Test Org", default_locale: "en" },
  competition: { id: "c1", org_id: "o1", name: "Test Comp", slug: "test-comp", description: null, starts_on: null, ends_on: null, branding: {}, status: "active", visibility: "public" } as EmbedPayload["competition"],
  division: { id: "d1", competition_id: "c1", name: "Open", slug: "open", description: null, sport_key: "generic", variant_key: "score", status: "active", module_version: "1.0.0", tiebreakers: null, sport_name: null, entrant_count: 8 } as EmbedPayload["division"],
  stages: [
    {
      id: "s1", division_id: "d1", seq: 1, kind, name: "The Stage", status: "complete",
      qualify_count: null, qualify_per_group: false, next_stage_name: null, swiss_rounds: null, points_rule: null, has_rank_overrides: false,
    },
  ] as EmbedPayload["stages"],
  pools: [],
  fixtures: [fixture({ id: "f1" }), fixture({ id: "f2", seq_in_round: 2, home_entrant_id: "e3", away_entrant_id: "e4", outcome: { kind: "win", winner: "e3", loser: "e4" } as never })],
  standings: [
    {
      stage_id: "s1",
      pool_id: null,
      rows: IDS.map((entrantId, i) => ({ entrantId, played: 0, won: 0, drawn: 0, lost: 0, points: 0, metrics: {}, rank: PLACES[i]! })),
    },
  ] as unknown as EmbedPayload["standings"],
  entrants: IDS.map((id, i) => entrant(id, i + 1)),
  sponsors: [],
  tz: "UTC",
});
const widgetMarkup = async (kind: string, widget: "standings" | "bracket"): Promise<string> => {
  embedDivisionData.mockResolvedValue({ ok: true, data: payload(kind) });
  const root = (await EmbedWidgetPage({ params: Promise.resolve({ id: "d1", widget }) })) as ReactElement;
  return renderToStaticMarkup(root);
};
const chips = (html: string) => [...html.matchAll(/data-testid="standings-shared-place-([^"]+)"/g)].map((m) => m[1]);

describe("W6 X-FR-7 the embed standings widget of a finished double elimination (P19)", () => {
  it("draws the stage as its bracket, never as a table: no table, no shared-place chip, no place column, the stage's name as the heading", async () => {
    const html = await widgetMarkup("double_elim", "standings");
    expect(html, "the section is drawn (the stage is not silently dropped)").toContain("The Stage");
    expect(html, "the bracket is drawn: its fixture cards link to their fixtures").toContain("/fixtures/f1");
    expect(chips(html), "no shared-place chip").toEqual([]);
    expect(html, "no table element").not.toContain("<table");
    expect(html).not.toContain("Shared place");
  });

  it("the bracket widget draws the same bracket for the stage (the two widgets agree)", async () => {
    const html = await widgetMarkup("double_elim", "bracket");
    expect(html).toContain("/fixtures/f1");
    expect(chips(html)).toEqual([]);
  });

  it("positive pair: the same snapshot on a LEAGUE is drawn as a table of eight rows, and a league's level rank carries no shared-place chip", async () => {
    const html = await widgetMarkup("league", "standings");
    expect(html, "a table is drawn").toContain("<table");
    for (const id of IDS) expect(html, `${id} is a row`).toContain(`Side ${IDS.indexOf(id) + 1}`);
    expect(chips(html)).toEqual([]);
  });

  it("the sequence: a second render of the same widget is the same markup", async () => {
    const first = await widgetMarkup("double_elim", "standings");
    const second = await widgetMarkup("double_elim", "standings");
    expect(second).toBe(first);
  });
});
