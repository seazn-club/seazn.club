// W7b T7 (RB7-D27; S9): the standings widget a club puts on its own site draws a ladder as its rungs, never as a table of played 0, points 0;
// its schedule widget heads the matches "Challenges". The page is called with its data doors mocked. Single sport (generic): the ladder
// lives in the stage.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const embedDivisionData = vi.fn();
const readPublicLadder = vi.fn();
vi.mock("@/server/public-site/table-withdrawals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/table-withdrawals")>()),
  loadTableWithdrawals: async () => [],
}));
vi.mock("@/server/public-site/points-adjustments", () => ({ loadPointsAdjustments: async () => [] }));
vi.mock("@/server/embed-data", () => ({ embedDivisionData: (...a: unknown[]) => embedDivisionData(...a) }));
vi.mock("@/server/public-site/ladder", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/ladder")>()),
  readPublicLadder: (...a: unknown[]) => readPublicLadder(...a),
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn(async () => undefined) }));

import { scheduleRoundGroups, sharedRoundNames } from "@/lib/schedule-round-groups";
import EmbedWidgetPage from "../page";

const NAMES = { a: "Zed", b: "Mia" } as const;
const player = (id: keyof typeof NAMES, rung: number) => ({ entrant_id: id, name: NAMES[id], rung });
const DATA = {
  org: { id: "o1", slug: "test-org", name: "Test Org", default_locale: "en" },
  competition: { id: "c1", org_id: "o1", name: "Club Night", slug: "club-night", description: null, starts_on: null, ends_on: null, branding: {}, status: "active", visibility: "public" },
  division: { id: "d1", competition_id: "c1", name: "Open", slug: "open", description: null, sport_key: "generic", variant_key: "score", status: "active", module_version: "1.0.0", tiebreakers: null, sport_name: null, entrant_count: 2 },
  stages: [{ id: "s1", division_id: "d1", seq: 1, kind: "ladder", name: "Club ladder", status: "active", qualify_count: null, qualify_per_group: false, next_stage_name: null, swiss_rounds: null, points_rule: null, has_rank_overrides: false }],
  pools: [],
  fixtures: [1, 2].map((n) => ({
    id: `f${n}`, division_id: "d1", stage_id: "s1", pool_id: null, round_no: n, seq_in_round: 1, home_entrant_id: "a", away_entrant_id: "b", home_slot_label: null, away_slot_label: null,
    scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null, status: "scheduled", outcome: null, summary: null, last_seq: null,
  })),
  standings: [{ stage_id: "s1", pool_id: null, updated_at: "2026-12-20T10:00:00.000Z", rows: ["b", "a"].map((entrantId, i) => ({ entrantId, rank: i + 1, played: 0, won: 0, drawn: 0, lost: 0, points: 0, metrics: {} })) }],
  entrants: Object.entries(NAMES).map(([id, display_name]) => ({ id, division_id: "d1", kind: "individual", display_name, seed: null, status: "registered", members: [], team_display: null, badge_url: null })),
  sponsors: [],
  tz: "UTC",
};
async function widget(name: "standings" | "schedule", gone = false): Promise<ReactElement> {
  embedDivisionData.mockResolvedValue({ ok: true, data: DATA });
  readPublicLadder.mockResolvedValue(gone ? null : {
    stage_id: "s1", finished: false, draws: false, starting: false,
    settings: { challengeRange: 3, maxOpenSent: 1, maxOpenReceived: 1, replyDays: 3, playDays: 14, rematchCooldownDays: 7 },
    rungs: [player("b", 1), player("a", 2)].map((p) => ({ ...p, away: false, last: null })),
    challenges: [{ fixture_id: "f1", challenger: player("a", 2), opponent: player("b", 1), issued_at: "2026-12-20T10:00:00.000Z", in_play: false }],
  });
  return (await EmbedWidgetPage({ params: Promise.resolve({ id: "d1", widget: name }) })) as ReactElement;
}

describe("RB7-D27: a ladder in the website widgets", () => {
  it("the standings widget draws the rungs and who challenges whom, under the ladder's name", async () => {
    const html = renderToStaticMarkup(await widget("standings"));
    expect(html).toContain("Club ladder</h3>");
    expect(html).toContain("Challenging Mia");
    expect(html).toContain("Challenged by Zed");
    expect(html).not.toContain("<table");
  });

  it("the standings widget says there is nothing yet when the ladder went away between the two reads", async () => {
    expect(renderToStaticMarkup(await widget("standings", true))).toContain("No standings yet");
  });

  it("the schedule widget's round view groups them under Challenges", async () => {
    // The widget opens by day, so the round view's groups are made here from what the page hands it, as `Schedule` makes them.
    type Props = Parameters<typeof scheduleRoundGroups>[1] & { fixtures: Parameters<typeof scheduleRoundGroups>[0] };
    const find = (node: unknown): Props | undefined => {
      if (Array.isArray(node)) return node.map(find).find((x) => x !== undefined);
      const props = (node as ReactElement<Record<string, unknown>> | null)?.props;
      return props === undefined ? undefined : "roundLabels" in props ? (props as unknown as Props) : find(props.children);
    };
    const handed = find(await widget("schedule"))!;
    const groups = scheduleRoundGroups(handed.fixtures, { ...handed, shared: sharedRoundNames(handed.fixtures, handed.roundLabels) });
    expect(groups.map((g) => [g.label, g.fixtures.length])).toEqual([["Challenges", 2]]);
  });
});
