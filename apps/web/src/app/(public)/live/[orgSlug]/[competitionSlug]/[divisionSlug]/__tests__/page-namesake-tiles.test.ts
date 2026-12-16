// P1 g5 — the public division page's half of the namesake rule, unit-side. This page holds the division's whole entrant list and
// draws two namesake-bearing surfaces from it, the standings table and the results grid; the one line it owns is
// `colourSteps(entrants...)` handed to both. Without a test the seam is inert: the helper, the table and the grid are each green
// while the page passes nobody anything (the class the repo has met six times).
//
// Same shape as `page-departed-entrant-status-plumbing.test.ts` beside it: the async server component is called with its data
// door mocked, and the two elements it builds are found in the returned tree and rendered on their own. Node vitest has no DOM.
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const getPublicDivision = vi.fn();
vi.mock("@/server/public-site/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/data")>()),
  getPublicDivision: (...a: unknown[]) => getPublicDivision(...a),
}));
vi.mock("@/server/usecases/discipline", () => ({ publicSuspensions: async () => [] }));
vi.mock("@/server/public-site/table-withdrawals", () => ({ loadTableWithdrawals: async () => [] }));
vi.mock("@/server/public-site/points-adjustments", () => ({ loadPointsAdjustments: async () => [] }));
vi.mock("@/server/public-site/bestnth-basis", () => ({ loadBestNthBases: async () => new Map() }));

import { autoColour } from "@/components/ui/entity-logo";
import { ResultsGridDisclosure } from "@/components/public-site/results-grid";
import { StandingsTable } from "@/components/public-site/standings-table";
import type { PublicEntrant } from "@/server/public-site/data";
import { renderEveryTab } from "./_every-tab";

// ids deliberately NOT in name order: the rank is the id's, so n1 (listed second) keeps the name's colour and n9 steps.
const SEATS = [
  { id: "n9", name: "Ana Silva" },
  { id: "n1", name: "Ana Silva" },
  { id: "b5", name: "Ben Jones" },
] as const;

const entrant = (seat: { id: string; name: string }, seed: number): PublicEntrant =>
  ({
    id: seat.id, division_id: "d1", kind: "individual", display_name: seat.name, seed,
    status: "confirmed", members: [], team_display: null, badge_url: null,
  }) as unknown as PublicEntrant;

const divisionData = () => ({
  org: { id: "o1", slug: "test-org", name: "Test Org", default_locale: "en" },
  competition: {
    id: "c1", org_id: "o1", name: "Test Comp", slug: "test-comp", description: null, starts_on: null, ends_on: null,
    branding: {}, status: "active", visibility: "public",
  },
  division: {
    id: "d1", competition_id: "c1", name: "Open", slug: "open", description: null, sport_key: "generic", variant_key: "score",
    status: "active", module_version: "1.0.0", tiebreakers: null, sport_name: null, entrant_count: SEATS.length,
  },
  stages: [{ id: "lg", division_id: "d1", seq: 1, kind: "league", name: "League", status: "active" }],
  pools: [],
  fixtures: [
    {
      id: "fx1", division_id: "d1", stage_id: "lg", pool_id: null, round_no: 6, seq_in_round: 1,
      home_entrant_id: "n9", away_entrant_id: "n1", home_slot_label: null, away_slot_label: null,
      scheduled_at: "2026-09-21T10:00:00.000Z", venue: null, court_label: null, venue_name: null, court_name: null,
      status: "decided", outcome: null, summary: { headline: "3–1" }, last_seq: null,
    },
  ],
  standings: [
    {
      stage_id: "lg", pool_id: null, updated_at: "2026-09-21T00:00:00.000Z",
      rows: SEATS.map((seat, i) => ({
        entrantId: seat.id, played: 1, won: 1, drawn: 0, lost: 0, points: 2, metrics: { gf: 3, ga: 1, gd: 2 }, rank: i + 1,
      })),
    },
  ],
  entrants: SEATS.map((seat, i) => entrant(seat, i + 1)),
  tz: "UTC",
});

function elements(node: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) elements(child, out);
  } else if (isValidElement(node)) {
    out.push(node);
    for (const value of Object.values((node.props ?? {}) as Record<string, unknown>)) elements(value, out);
  }
  return out;
}

const tiles = (markup: string): string[] => [...markup.matchAll(/background:(#[0-9a-f]{6})/gi)].map((m) => m[1]!.toLowerCase());

// Three namesake TEAMS of one name, ids n1 < n5 < n9 - the first holding club colours. The hub ranks the two that are
// palette-painted (n5 -> 0, n9 -> 1) and leaves the club's out; this page must rank the same way, or the one table is coloured
// differently on two pages (re-review m1).
const clubTeam = (id: string, seed: number, colors: unknown): PublicEntrant =>
  ({
    ...entrant({ id, name: "Ana Silva" }, seed), kind: "team",
    team_display: { club_id: null, club_name: null, logo_path: null, colors },
  }) as unknown as PublicEntrant;
const withEntrants = (entrants: PublicEntrant[]) => {
  const base = divisionData();
  return {
    ...base,
    entrants,
    standings: [
      {
        ...base.standings[0]!,
        rows: entrants.map((e, i) => ({
          entrantId: e.id, played: 1, won: 1, drawn: 0, lost: 0, points: 2, metrics: { gf: 3, ga: 1, gd: 2 }, rank: i + 1,
        })),
      },
    ],
  };
};

describe("public division page — namesakes wear different tiles in the table and the results grid", () => {
  it("a namesake with a club colour of its own takes no rank: the page ranks as the hub does (n5 keeps the name's colour, n9 steps once)", async () => {
    getPublicDivision.mockResolvedValue(
      withEntrants([clubTeam("n9", 1, null), clubTeam("n5", 2, null), clubTeam("n1", 3, { home_primary: "#123456" })]),
    );
    const all = elements(await renderEveryTab({ orgSlug: "test-org", competitionSlug: "test-comp", divisionSlug: "open" }));
    const tables = all.filter((el) => el.type === StandingsTable);
    expect(tables, "one StandingsTable for the one league stage").toHaveLength(1);
    // Ranking WITH the club colour left in would give n1 -> 0, n5 -> 1, n9 -> 2, i.e. { n5: 1, n9: 2 }.
    expect((tables[0]!.props as { entrantColourSteps?: unknown }).entrantColourSteps).toEqual({ n9: 1 });
    // An unpaintable colour is no colour at all: it takes a rank like any palette-painted entrant.
    getPublicDivision.mockResolvedValue(
      withEntrants([clubTeam("n9", 1, null), clubTeam("n5", 2, null), clubTeam("n1", 3, { home_primary: "puce" })]),
    );
    const bad = elements(await renderEveryTab({ orgSlug: "test-org", competitionSlug: "test-comp", divisionSlug: "open" }));
    expect((bad.filter((el) => el.type === StandingsTable)[0]!.props as { entrantColourSteps?: unknown }).entrantColourSteps).toEqual({ n5: 1, n9: 2 });
  });

  it("the standings table is handed the steps: 'Ana Silva' twice, then 'Ben Jones' unchanged", async () => {
    getPublicDivision.mockResolvedValue(divisionData());
    const all = elements(await renderEveryTab({ orgSlug: "test-org", competitionSlug: "test-comp", divisionSlug: "open" }));
    const tables = all.filter((el) => el.type === StandingsTable);
    expect(tables, "one StandingsTable for the one league stage").toHaveLength(1);

    expect((tables[0]!.props as { entrantColourSteps?: unknown }).entrantColourSteps).toEqual({ n9: 1 });
    // Rows in rank order: n9 (stepped), n1 (first namesake), b5 (a unique name).
    expect(tiles(renderToStaticMarkup(tables[0]!))).toEqual([
      autoColour("Ana Silva", 1),
      autoColour("Ana Silva"),
      autoColour("Ben Jones"),
    ]);
  });

  it("the results grid's data carries the same steps, for the same entrants", async () => {
    getPublicDivision.mockResolvedValue(divisionData());
    const all = elements(await renderEveryTab({ orgSlug: "test-org", competitionSlug: "test-comp", divisionSlug: "open" }));
    const grids = all.filter((el) => el.type === ResultsGridDisclosure);
    expect(grids, "a played pairing means the page builds its results grid").toHaveLength(1);
    const data = (grids[0]!.props as { data: { entrantIds: string[]; colourSteps?: Record<string, number> } }).data;
    expect(data.entrantIds).toEqual(["n9", "n1", "b5"]);
    expect(data.colourSteps).toEqual({ n9: 1 });
  });
});
