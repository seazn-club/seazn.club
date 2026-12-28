// W7b T6: a ladder keeps no table, so the division page's Standings tab shows its rungs and the way to the Fixtures tab, and the Fixtures tab hands
// the panel the ladder the server read, with the address of each open match. The page's data doors are doubled, as in the wiring tests beside this
// one. Sport: generic, a ladder's rungs are the same in all of them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tenantRunningPrelude, type TenantOpts } from "@/lib/__tests__/_with-tenant-mock";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { builtinModules } from "@seazn/engine/sports";

const pageAuth = vi.hoisted(() => ({
  requireDivisionPage: vi.fn(async () => ({
    auth: { orgId: "org-1", userId: "user-1", role: "owner" },
    canEdit: true,
    division: { id: "div-1" },
    org: { id: "org-1", slug: "org", name: "Org One", role: "owner", timezone: "UTC" },
  })),
}));
const scene = vi.hoisted(() => ({
  stages: [] as unknown[],
}));
const stagesSpies = vi.hoisted(() => ({
  listStages: vi.fn(async () => scene.stages),
  // W2d Task 15: the page reads every stage's table rules (the Tie-breaks section) on the fixtures tab.
  listStagesWithTableRules: vi.fn(async () => []),
  getStandings: vi.fn(async () => ({ rows: [] })),
  getSeedProposal: vi.fn(),
  getStageRosterDrift: vi.fn(),
  divisionFormatLocked: vi.fn(async () => false),
}));
const qual = vi.hoisted(() => ({ listStageQualificationMeta: vi.fn(async () => new Map()), listPinnedStagePoints: vi.fn(async () => ({})) }));
const { organiserLadder, ladderQueue } = vi.hoisted(() => ({ organiserLadder: vi.fn(), ladderQueue: vi.fn() }));

vi.mock("@/server/page-auth", () => pageAuth);
vi.mock("@/server/usecases/stages", () => stagesSpies);
vi.mock("@/server/usecases/stage-qualification", () => qual);
vi.mock("@/server/usecases/ladder", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/server/usecases/ladder")>()), organiserLadder }));
vi.mock("@/server/usecases/ladder-selfserve", () => ({ ladderQueue }));

vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("@/server/usecases/divisions", () => ({
  getDivision: vi.fn(async () => ({
    id: "div-1",
    name: "Open",
    status: "active",
    sport_key: "generic",
    variant_key: "score",
    module_version: "1.0.0",
    config: { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 } },
    tiebreakers: null,
    auto_posts: false,
    logo_url: null,
    logo_storage_path: null,
    competition_id: "comp-1",
  })),
  listVariantOptions: vi.fn(async () => []),
}));
vi.mock("@/server/usecases/division-slots", () => ({
  divisionConsumesSlotOnArchive: vi.fn(async () => false),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: vi.fn(async () => ({ id: "comp-1", frozen: false, visibility: "private", slug: "comp-one" })),
}));
vi.mock("@/server/usecases/fixtures", () => ({
  listDivisionFixtures: vi.fn(async () => [{ id: "f1", stage_id: "lad", fixture_no: 12, status: "scheduled" }]),
  listFixtureHeadlines: vi.fn(async () => ({})),
}));
vi.mock("@/server/usecases/entrants", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/entrants")>()),
  listEntrants: vi.fn(async () => []),
}));
vi.mock("@/server/usecases/schedule", () => ({
  getScheduleSettings: vi.fn(async () => ({ config: { courts: [] }, tz: "UTC" })),
}));
vi.mock("@/lib/entitlements", () => ({
  hasFeature: vi.fn(async () => true),
  orgPlanKey: vi.fn(async () => "community"),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "gbp") }));
vi.mock("@/server/usecases/stream-sessions", () => ({ openStreamStates: async () => ({}) }));
vi.mock("@/server/usecases/teams", () => ({ listEntrantLogoUrls: vi.fn(async () => ({})) }));
vi.mock("@/server/engine-db", () => ({
  resolveModule: vi.fn(() => builtinModules.find((m) => m.key === "generic")),
}));
vi.mock("@/server/usecases/discipline", () => ({
  getDisciplineRules: vi.fn(async () => null),
  activeSuspensionsByEntrant: vi.fn(async () => new Map()),
  divisionSquad: vi.fn(async () => []),
  listSuspensions: vi.fn(async () => []),
}));
const tx = () => Promise.resolve([]);
vi.mock("@/lib/db", () => ({
  sql: () => Promise.resolve([]),
  withTenant: (_orgId: string, fn: (t: unknown) => unknown, opts?: TenantOpts) => tenantRunningPrelude(tx, fn, opts),
  statementCount: () => 0,
}));

import DivisionPage from "./_division-page";
import { LadderPanel, type LadderPanelProps } from "@/components/v2/ladder-panel";
import { ladder, queueItem, words } from "@/components/v2/__tests__/_ladder-fixture";

function elements(node: unknown, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) elements(child, out);
  } else if (isValidElement(node)) {
    out.push(node);
    for (const value of Object.values((node.props ?? {}) as Record<string, unknown>)) elements(value, out);
  }
  return out;
}

async function page(tab: string) {
  scene.stages = [{ id: "lad", name: "Club ladder", kind: "ladder", seq: 1, status: "active", config: {}, progression: null }];
  return elements(await DivisionPage({ params: Promise.resolve({ orgSlug: "org", compSlug: "comp", divSlug: "div" }), searchParams: Promise.resolve({ tab }) }));
}

describe("the division page of a ladder", () => {
  beforeEach(() => {
    ladderQueue.mockResolvedValue({ items: [] });
  });

  it("the Standings tab shows the rungs, and says where the challenges are", async () => {
    organiserLadder.mockResolvedValue(ladder());
    const section = (await page("standings")).find((e) => (e.props as Record<string, unknown>)["data-testid"] === "standings-ladder-lad")!;
    const html = renderToStaticMarkup(section);
    expect(words(html)).toContain("Club ladder Rung 1 1 Mia Challenged by rung 4 Rung 2 2 Kai Challenged by rung 5 Rung 3 3 Ana Away");
    expect(words(html)).toContain("Challenges are on the Fixtures tab");
    expect(html).toContain('href="/o/org/c/comp/d/div?tab=fixtures"');
  });

  it("the Fixtures tab hands the panel the ladder and its matches' pages; one that cannot be read leaves the page up", async () => {
    organiserLadder.mockResolvedValue(ladder());
    const panel = async () => (await page("fixtures")).find((e) => e.type === LadderPanel)!.props as LadderPanelProps;
    const read = await panel();
    expect(read).toMatchObject({ stageName: "Club ladder", tz: "UTC", canEdit: true, draws: true, matchHref: { f1: "/o/org/c/comp/d/div/f/12" } });
    expect(read.view?.rungs).toHaveLength(7);
    expect(read.publicWords["ladder.how.lose"]).toBe("Lose and nobody moves.");
    expect(read.queue).toEqual([]);
    organiserLadder.mockRejectedValue(new Error("no database"));
    expect((await panel()).view).toBeNull();
  });

  it("the Fixtures tab hands the panel what waits for the organiser; a queue that cannot be read leaves the ladder up", async () => {
    organiserLadder.mockResolvedValue(ladder());
    ladderQueue.mockResolvedValue({ items: [queueItem()] });
    const panel = async () => (await page("fixtures")).find((e) => e.type === LadderPanel)!.props as LadderPanelProps;
    expect((await panel()).queue).toEqual([queueItem()]);
    expect(ladderQueue).toHaveBeenLastCalledWith(expect.objectContaining({ orgId: "org-1" }), "lad");
    ladderQueue.mockRejectedValue(new Error("no database"));
    const without = await panel();
    expect(without.queue).toBeNull();
    expect(without.view?.rungs).toHaveLength(7);
  });
});
