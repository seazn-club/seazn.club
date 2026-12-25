// W7b T7 (RB7-D27, ST-G19): a ladder division's second tab is the ladder, drawn from the ladder's own read model and never as a table of
// zeros; a division that also plays another stage keeps that stage's table in the same panel. The page is called with its data doors
// mocked and rendered to markup. Single sport (generic): the ladder lives in the stage.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const getPublicDivision = vi.fn();
const getPublicLadder = vi.fn();
vi.mock("@/server/public-site/table-withdrawals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/table-withdrawals")>()),
  loadTableWithdrawals: async () => [],
}));
vi.mock("@/server/public-site/points-adjustments", () => ({ loadPointsAdjustments: async () => [] }));
vi.mock("@/server/public-site/bestnth-basis", () => ({ loadBestNthBases: async () => new Map() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: () => {} }),
}));
vi.mock("@/server/public-site/data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/data")>()),
  getPublicDivision: (...a: unknown[]) => getPublicDivision(...a),
}));
vi.mock("@/server/public-site/ladder", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/public-site/ladder")>()),
  getPublicLadder: (...a: unknown[]) => getPublicLadder(...a),
}));
vi.mock("@/server/usecases/discipline", () => ({ publicSuspensions: async () => [] }));

import { resolveLatestModule } from "@/server/engine-db";
import DivisionHomePage from "../page";

const generic = resolveLatestModule("generic");
const CONFIG = generic.configSchema.parse({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false }) as Record<string, unknown>;
const stage = (id: string, seq: number, kind: string, name: string) => ({
  id, division_id: "d1", seq, kind, name, status: "active", qualify_count: null, qualify_per_group: false, next_stage_name: null,
  swiss_rounds: null, points_rule: null, has_rank_overrides: false, rules: null,
});
const LADDER = stage("s1", 1, "ladder", "Club ladder");
const LEAGUE = stage("s2", 2, "league", "Winter league");
const row = (entrantId: string, rank: number, played: number) => ({ entrantId, rank, played, won: played, drawn: 0, lost: 0, points: played * 3, metrics: {} });
const NAMES = { a: "Zed", b: "Mia" } as const;

async function page(stages: unknown[], standings: unknown[], gone = false) {
  getPublicDivision.mockResolvedValue({
    org: { id: "o1", slug: "test-org", name: "Test Org", default_locale: "en" },
    competition: { id: "c1", org_id: "o1", name: "Club Night", slug: "club-night", description: null, starts_on: null, ends_on: null, branding: {}, status: "active", visibility: "public" },
    division: { id: "d1", competition_id: "c1", name: "Open", slug: "open", description: null, sport_key: "generic", variant_key: "score", status: "active", module_version: generic.version, tiebreakers: null, sport_name: null, entrant_count: 2, config: CONFIG },
    stages, pools: [], fixtures: [], standings,
    entrants: Object.entries(NAMES).map(([id, display_name]) => ({ id, division_id: "d1", kind: "individual", display_name, seed: null, status: "registered", members: [], team_display: null, badge_url: null })),
    tz: "UTC",
  });
  getPublicLadder.mockResolvedValue(gone ? null : {
    stage_id: "s1",
    finished: false,
    draws: true,
    starting: false,
    settings: { challengeRange: 3, maxOpenSent: 1, maxOpenReceived: 1, replyDays: 3, playDays: 14, rematchCooldownDays: 7 },
    rungs: [{ entrant_id: "b", name: "Mia", rung: 1, away: false, last: null }, { entrant_id: "a", name: "Zed", rung: 2, away: false, last: null }],
    challenges: [{ fixture_id: "f1", challenger: { entrant_id: "a", name: "Zed", rung: 2 }, opponent: { entrant_id: "b", name: "Mia", rung: 1 }, issued_at: "2026-12-20T10:00:00.000Z", in_play: false }],
  });
  const root = await DivisionHomePage({ params: Promise.resolve({ orgSlug: "test-org", competitionSlug: "club-night", divisionSlug: "open", tab: "standings" }) });
  const html = renderToStaticMarkup(root);
  return { html, tabs: [...html.matchAll(/role="tab"[^>]*>([\s\S]*?)<\/(?:a|button)>/g)].map((m) => m[1]!.replace(/<[^>]+>/g, "")) };
}

describe("RB7-D27: the ladder on the public division page", () => {
  it("is the second tab, drawn as rungs with who challenges whom, and never as a table", async () => {
    const { html, tabs } = await page([LADDER], [{ stage_id: "s1", pool_id: null, updated_at: "2026-12-20T10:00:00.000Z", rows: [row("b", 1, 0), row("a", 2, 0)] }]);
    expect(tabs).toEqual(["Schedule", "Ladder", "Entrants"]);
    expect(html).toContain("Challenging Mia");
    expect(html).toContain("Challenge anyone up to 3 rungs above you.");
    expect(html).toContain("Lose or draw and nobody moves.");
    expect(html).not.toContain("<table");
  });

  it("keeps the other stage's table in the same panel, each part under its own name", async () => {
    const { html, tabs } = await page([LADDER, LEAGUE], [{ stage_id: "s2", pool_id: null, updated_at: "2026-12-20T10:00:00.000Z", rows: [row("a", 1, 2), row("b", 2, 1)] }]);
    expect(tabs).toEqual(["Schedule", "Standings", "Entrants"]);
    expect(html).toContain("Challenging Mia");
    expect(html.match(/<table/g)).toHaveLength(1);
    expect(html).toContain("Club ladder</h3>");
    expect(html).toContain("Winter league</caption>");
  });

  it("says there is nothing yet, never an empty panel, when the ladder went away between the two reads", async () => {
    expect((await page([LADDER], [], true)).html).toContain("No standings yet");
  });
});
