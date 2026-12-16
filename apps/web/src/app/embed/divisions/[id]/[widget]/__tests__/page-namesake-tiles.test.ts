// P1 g5 — the embeddable standings widget's half of the namesake rule (the same one line as the public division page): its
// StandingsTable is handed `entrantColourSteps` from the division's whole entrant list, so two entrants called "Ana Silva" are
// two different tiles on a third party's site too. Shape of `page-swiss-markers-plumbing` beside this file: `embedDivisionData`
// is mocked in the real payload shape, the page is called, and its StandingsTable is found in the returned tree and rendered.
import { describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const embedDivisionData = vi.fn();
vi.mock("@/server/public-site/table-withdrawals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/table-withdrawals")>()),
  loadTableWithdrawals: async () => [],
}));
vi.mock("@/server/public-site/points-adjustments", () => ({ loadPointsAdjustments: async () => [] }));
vi.mock("@/server/embed-data", () => ({ embedDivisionData: (...a: unknown[]) => embedDivisionData(...a) }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { autoColour } from "@/components/ui/entity-logo";
import { StandingsTable } from "@/components/public-site/standings-table";
import type { EmbedPayload } from "@/server/embed-data";
import type { PublicEntrant, PublicStage } from "@/server/public-site/data";
import { resolveModule } from "@/server/engine-db/registry";
import { unpinnedRulesDoc } from "@/server/engine-db/__tests__/helpers/table-rules-doc";
import EmbedWidgetPage from "../page";

const GENERIC = resolveModule("generic", "1.0.0");
// ids deliberately NOT in name order: n1 ranks first by id and keeps the name's colour; n9 steps.
const SEATS = [
  { id: "n9", name: "Ana Silva" },
  { id: "n1", name: "Ana Silva" },
  { id: "b5", name: "Ben Jones" },
];

function payload(): EmbedPayload {
  const stage: PublicStage = {
    id: "lg", division_id: "d1", seq: 1, kind: "league", name: "League", status: "active", qualify_count: null,
    qualify_per_group: false, next_stage_name: null, swiss_rounds: null, points_rule: null, has_rank_overrides: false,
    table_rules: unpinnedRulesDoc({ module: GENERIC, kind: "league", divisionConfig: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 } } }),
  };
  return {
    org: { id: "o1", slug: "test-org", name: "Test Org", default_locale: "en" },
    competition: {
      id: "c1", org_id: "o1", name: "Test Comp", slug: "test-comp", description: null, starts_on: null, ends_on: null, branding: {}, status: "active", visibility: "public",
    } as EmbedPayload["competition"],
    division: {
      id: "d1", competition_id: "c1", name: "Open", slug: "open", description: null, sport_key: "generic", variant_key: "score", status: "active", module_version: "1.0.0",
    } as EmbedPayload["division"],
    stages: [stage],
    pools: [],
    fixtures: [],
    standings: [
      {
        stage_id: "lg", pool_id: null, updated_at: "2026-11-03T00:00:00.000Z",
        rows: SEATS.map((s, i) => ({ entrantId: s.id, rank: i + 1, played: 1, won: 1, drawn: 0, lost: 0, points: 3, metrics: { for: 1, against: 0, diff: 1 } })),
      },
    ] as EmbedPayload["standings"],
    entrants: SEATS.map((s, i) => ({
      id: s.id, division_id: "d1", kind: "individual", display_name: s.name, seed: i + 1, status: "confirmed", members: [], team_display: null, badge_url: null,
    })) as PublicEntrant[],
    sponsors: [],
    tz: "UTC",
  };
}

function elements(node: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) elements(child, out);
  } else if (isValidElement(node)) {
    out.push(node);
    for (const value of Object.values((node.props ?? {}) as Record<string, unknown>)) elements(value, out);
  }
  return out;
}

describe("embed standings widget — namesakes wear different tiles", () => {
  it("a namesake with a club colour of its own takes no rank, as on the hub and the division page (n5 keeps the name's colour, n9 steps once)", async () => {
    const data = payload();
    const club = (id: string, colors: unknown) =>
      ({ ...data.entrants[0]!, id, kind: "team", team_display: { club_id: null, club_name: null, logo_path: null, colors } }) as unknown as PublicEntrant;
    const entrants = [club("n9", null), club("n5", null), club("n1", { home_primary: "#123456" })];
    embedDivisionData.mockResolvedValue({
      ok: true,
      data: {
        ...data,
        entrants,
        standings: [{ ...data.standings[0]!, rows: entrants.map((e, i) => ({ ...data.standings[0]!.rows[0]!, entrantId: e.id, rank: i + 1 })) }],
      },
    });
    const root = await EmbedWidgetPage({ params: Promise.resolve({ id: "d1", widget: "standings" }) });
    const tables = elements(root).filter((el) => el.type === StandingsTable);
    expect(tables, "one StandingsTable for the one league stage").toHaveLength(1);
    // Ranking WITH the club colour left in would give n1 -> 0, n5 -> 1, n9 -> 2, i.e. { n5: 1, n9: 2 }.
    expect((tables[0]!.props as { entrantColourSteps?: unknown }).entrantColourSteps).toEqual({ n9: 1 });
  });

  it("its StandingsTable is handed the steps: n9 steps once, n1 and the unique name do not", async () => {
    embedDivisionData.mockResolvedValue({ ok: true, data: payload() });
    const root = await EmbedWidgetPage({ params: Promise.resolve({ id: "d1", widget: "standings" }) });
    const tables = elements(root).filter((el) => el.type === StandingsTable);
    expect(tables, "one StandingsTable for the one league stage").toHaveLength(1);
    expect((tables[0]!.props as { entrantColourSteps?: unknown }).entrantColourSteps).toEqual({ n9: 1 });
    const painted = [...renderToStaticMarkup(tables[0]!).matchAll(/background:(#[0-9a-f]{6})/gi)].map((m) => m[1]!.toLowerCase());
    expect(painted).toEqual([autoColour("Ana Silva", 1), autoColour("Ana Silva"), autoColour("Ben Jones")]);
  });
});
