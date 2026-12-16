// G5 #59 (owner D1): the division page's Entrants tab hands the roster panel WHO the server would still delete after Start (`removableEntrantIds`,
// the delete's own read), so each such row offers "Remove (added by mistake)" - and asks only where that can render: the Entrants tab, an editor,
// a division past setup. The read itself is proved against a real database by usecases/__tests__/entrant-remove-after-start.test.ts; it is doubled
// here and this file proves the page's own wiring (the inert-seam class: a rule nothing hands to the screen). Scaffold of plan-cap-notice-wiring.test.tsx.
//
// Mutant table (each run once by hand):
//   W1 asked in setup              -> "asks nothing while the division is still in setup"
//   W2 asked for a non-editor      -> "asks nothing when the page is not editable"
//   W3 asked on every tab          -> "asks nothing on the Fixtures tab"
//   W4 ids not handed on           -> "hands the roster panel exactly the ids the read answered"
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tenantRunningPrelude, type TenantOpts } from "@/lib/__tests__/_with-tenant-mock";
import { isValidElement, type ReactElement, type ReactNode } from "react";

const pageAuth = vi.hoisted(() => ({ requireDivisionPage: vi.fn() }));
const db = vi.hoisted(() => {
  const tenantTx = Object.assign(() => Promise.resolve([]), { tenant: true });
  const privileged = Object.assign(() => Promise.resolve([]), { privileged: true });
  return { tenantTx, privileged };
});
const state = vi.hoisted(() => ({
  sport_key: "boardgame",
  divisionStatus: "setup",
  stages: [] as Record<string, unknown>[],
  config: {} as Record<string, unknown>,
  frozen: false,
  planKey: "community",
  facts: new Map<string, { notice: unknown; doorCap: number | null; held: number }>(),
  asks: [] as { orgId: string; competitionId: string; viewerPlan: string; divisions: { id: string; status: string; online: boolean }[] }[],
  removable: new Set<string>(),
  removalAsks: [] as { orgId: string; divisionId: string }[],
}));
vi.mock("@/server/page-auth", () => pageAuth);
vi.mock("@/server/usecases/stages", () => ({
  listStages: vi.fn(async () => state.stages),
  listStagesWithTableRules: vi.fn(async () => []),
  getStandings: vi.fn(async () => ({ rows: [] })),
  getSeedProposal: vi.fn(),
  divisionFormatLocked: vi.fn(async () => false),
  getStageRosterDrift: vi.fn(async () => ({ ghosts: [], unplaced: [] })),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: vi.fn(async () => ({ id: "comp-1", frozen: state.frozen, visibility: "public", slug: "comp-one" })),
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("@/server/usecases/divisions", () => ({
  getDivision: vi.fn(async () => ({
    id: "div-1",
    name: "Division One",
    status: state.divisionStatus,
    sport_key: state.sport_key,
    variant_key: null,
    module_version: "1.0.0",
    config: state.config,
    tiebreakers: undefined,
    auto_posts: false,
    logo_url: null,
    logo_storage_path: null,
    competition_id: "comp-1",
    camera_policy: null,
  })),
  listVariantOptions: vi.fn(async () => []),
}));
vi.mock("@/server/usecases/division-slots", () => ({ divisionConsumesSlotOnArchive: vi.fn(async () => false) }));
vi.mock("@/server/usecases/fixtures", () => ({
  listDivisionFixtures: vi.fn(async () => []),
  listFixtureHeadlines: vi.fn(async () => ({})),
}));
vi.mock("@/server/usecases/entrants", () => ({ listEntrants: vi.fn(async () => []) }));
vi.mock("@/server/usecases/schedule", () => ({
  getScheduleSettings: vi.fn(async () => ({ config: { courts: [] }, tz: "UTC" })),
}));
vi.mock("@/lib/entitlements", () => ({
  hasFeature: vi.fn(async () => true),
  orgPlanKey: vi.fn(async () => state.planKey),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "gbp") }));
vi.mock("@/server/usecases/teams", () => ({ listEntrantLogoUrls: vi.fn(async () => ({})) }));
vi.mock("@/server/engine-db", () => ({
  resolveModule: vi.fn(() => ({
    entrantModel: null,
    positions: { groups: [], roles: [] },
    metrics: [],
    defaultTiebreakers: [],
  })),
}));
vi.mock("@/server/usecases/discipline", () => ({
  getDisciplineRules: vi.fn(async () => null),
  activeSuspensionsByEntrant: vi.fn(async () => new Map()),
  divisionSquad: vi.fn(async () => []),
  listSuspensions: vi.fn(async () => []),
}));
vi.mock("@/lib/db", () => ({
  sql: db.privileged,
  withTenant: (_orgId: string, fn: (t: unknown) => unknown, opts?: TenantOpts) => tenantRunningPrelude(db.tenantTx, fn, opts),
  statementCount: () => 0,
}));
vi.mock("@/server/usecases/stream-sessions", () => ({ openStreamStates: async () => ({}) }));
vi.mock("@/server/external-play/camera-policy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/external-play/camera-policy")>();
  return { ...actual, competitionCameraPolicy: vi.fn(async () => "off") };
});
vi.mock("@/server/usecases/plan-cap-notice", () => ({
  planCapNoticesFor: async (args: (typeof state.asks)[number]) => {
    state.asks.push(args);
    return state.facts;
  },
}));
vi.mock("@/server/usecases/entrant-removal", () => ({
  removableEntrantIds: async (auth: { orgId: string }, divisionId: string) => {
    state.removalAsks.push({ orgId: auth.orgId, divisionId });
    return state.removable;
  },
}));

import DivisionPage from "./_division-page";
import { EntrantsPanel } from "@/components/v2/entrants-panel";

const PAGE = {
  auth: { orgId: "org-1", userId: "user-1", role: "owner" },
  canEdit: true,
  division: { id: "div-1" },
  org: { id: "org-1", slug: "org", name: "Org One", role: "owner", timezone: "UTC" },
};

function findAll(node: ReactNode, match: (el: ReactElement) => boolean, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child as ReactNode, match, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  if (match(node)) out.push(node);
  findAll((node.props as { children?: ReactNode }).children, match, out);
  return out;
}

/** The one EntrantsPanel's props on the Entrants tab (null on any other tab: no roster panel is drawn there). */
async function panelProps(tab = "entrants"): Promise<Record<string, unknown> | null> {
  const tree = await DivisionPage({
    params: Promise.resolve({ orgSlug: "org", compSlug: "comp", divSlug: "div" }),
    searchParams: Promise.resolve({ tab }),
  });
  const panels = findAll(tree, (el) => el.type === EntrantsPanel);
  if (tab !== "entrants") {
    expect(panels, "the roster panel is on the Entrants tab only").toHaveLength(0);
    return null;
  }
  expect(panels, "exactly one entrants panel").toHaveLength(1);
  return panels[0]!.props as Record<string, unknown>;
}


beforeEach(() => {
  state.sport_key = "badminton";
  state.divisionStatus = "active";
  state.stages = [];
  state.config = {};
  state.frozen = false;
  state.planKey = "community";
  state.facts = new Map();
  state.asks = [];
  state.removable = new Set(["e-2", "e-5"]);
  state.removalAsks = [];
  pageAuth.requireDivisionPage.mockReset().mockResolvedValue(PAGE);
});

describe("division page, Entrants tab: Remove after Start", () => {
  it("hands the roster panel exactly the ids the read answered, asking once for this division", async () => {
    const props = (await panelProps())!;
    expect(state.removalAsks, "one ask, for this org and division").toEqual([{ orgId: "org-1", divisionId: "div-1" }]);
    expect([...(props.removableIds as string[])].sort()).toEqual(["e-2", "e-5"]);
    expect(props.divisionStatus).toBe("active");
  });

  it("the empty answer is handed on as an empty list, not left out (nothing is offered, nothing is invented)", async () => {
    state.removable = new Set();
    expect((await panelProps())!.removableIds).toEqual([]);
    expect(state.removalAsks, "it did ask").toHaveLength(1);
  });

  it("asks nothing while the division is still in setup (the plain Delete is offered there)", async () => {
    state.divisionStatus = "setup";
    expect((await panelProps())!.removableIds).toEqual([]);
    expect(state.removalAsks).toHaveLength(0);
  });

  it("asks nothing on the Fixtures tab (no roster panel is drawn there)", async () => {
    await panelProps("fixtures");
    expect(state.removalAsks).toHaveLength(0);
  });

  it("asks nothing when the page is not editable (a billing-frozen competition is read-only)", async () => {
    state.frozen = true;
    expect((await panelProps())!.removableIds).toEqual([]);
    expect(state.removalAsks).toHaveLength(0);
  });
});
