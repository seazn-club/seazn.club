// Plan limits PR 2 (B4): the division page's Entrants tab hands the roster panel the organiser's entrant-limit strip - built from the
// notice `planCapNoticesFor` read for THIS division (its status, and whether it plays online), with the plan the organisation holds -
// and reads nothing for a page nobody can act on or a tab that draws no roster. Same scaffold as swiss-late-entry-open-rounds-wiring.test.tsx
// beside it (the async server component called directly, its returned tree walked); the notice read itself is proved against a real
// database by usecases/__tests__/plan-cap-notice.test.ts, so it is doubled here and this file proves the page's own wiring.
//
// Mutant table (each run once by hand):
//   W1 asked on every tab        -> "asks nothing on the Fixtures tab"
//   W2 asked for a non-editor    -> "asks nothing when the page is not editable"
//   W3 viewerPlan not handed on  -> "the strip is handed the plan the organisation holds"
//   W4 online flag not read      -> "an online chess division is asked about as one that plays online"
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

import DivisionPage from "./_division-page";
import { EntrantsPanel } from "@/components/v2/entrants-panel";
import { PlanCapNotice } from "@/components/plan-cap-notice";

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

/** The `capNotice` slot the page handed the one EntrantsPanel on the Entrants tab (null: nothing was drawn). */
async function capNoticeSlot(tab = "entrants"): Promise<ReactNode> {
  const props = await panelProps(tab);
  return props === null ? null : (props.capNotice as ReactNode);
}

const NOTICE = { limit: { kind: "at", cap: 32, waiting: 3, offer: "upgrade" }, waiting: { kind: "none" } };

beforeEach(() => {
  state.sport_key = "badminton";
  state.divisionStatus = "setup";
  state.stages = [];
  state.config = {};
  state.frozen = false;
  state.planKey = "community";
  state.facts = new Map([["div-1", { notice: NOTICE, doorCap: 32, held: 5 }]]);
  state.asks = [];
  pageAuth.requireDivisionPage.mockReset().mockResolvedValue(PAGE);
});

describe("division page, Entrants tab: the entrant-limit strip", () => {
  it("asks once for this division and hands the roster panel the strip, built from the notice that was read", async () => {
    const slot = await capNoticeSlot();
    expect(state.asks).toEqual([{ orgId: "org-1", competitionId: "comp-1", viewerPlan: "community", divisions: [{ id: "div-1", status: "setup", online: false }] }]);
    expect(isValidElement(slot) && slot.type === PlanCapNotice, "the slot holds the strip").toBe(true);
    expect((slot as ReactElement<{ notice: unknown }>).props.notice).toBe(NOTICE);
    // The room line points at this division's waiting list in the Registrants tab.
    expect((slot as ReactElement<{ waitingHref: string }>).props.waitingHref).toBe(
      "/o/org/c/comp/registration?tab=registrants&division_id=div-1&status=waitlisted",
    );
  });

  it("hands the panel the figures its count line says the room from: the door's cap and the places held, as they were read", async () => {
    expect((await panelProps())!.capFigures).toEqual({ doorCap: 32, held: 5 });
    // A division with no cap (Pro, one that has started) hands over a null cap, which the line reads as "no room to state".
    state.facts = new Map([["div-1", { notice: NOTICE, doorCap: null, held: 9 }]]);
    expect((await panelProps())!.capFigures).toEqual({ doorCap: null, held: 9 });
    // Nothing read: no figures at all, and the page still renders.
    state.facts = new Map();
    expect((await panelProps())!.capFigures).toBeNull();
  });

  it("the strip is handed the plan the organisation holds (Community, then Pro)", async () => {
    const seen: string[] = [];
    for (const planKey of ["community", "pro"]) {
      state.planKey = planKey;
      state.asks = [];
      const slot = (await capNoticeSlot()) as ReactElement<{ viewerPlan: string }>;
      seen.push(`${state.asks[0]!.viewerPlan}/${slot.props.viewerPlan}`);
    }
    expect(seen).toEqual(["community/community", "pro/pro"]);
  });

  it("an online chess division is asked about as one that plays online; the same sport with online play off is not", async () => {
    state.sport_key = "boardgame";
    state.config = { onlinePlay: "lichess" };
    await capNoticeSlot();
    expect(state.asks[0]!.divisions[0]!.online).toBe(true);
    state.asks = [];
    state.config = { onlinePlay: "off" };
    await capNoticeSlot();
    expect(state.asks[0]!.divisions[0]!.online).toBe(false);
  });

  it("the division's own status goes with the ask (a started division is judged by what it is, not by what it was)", async () => {
    state.divisionStatus = "active";
    await capNoticeSlot();
    expect(state.asks[0]!.divisions[0]!.status).toBe("active");
  });

  it("nothing could be read (an empty answer): the panel draws no strip and the page still renders", async () => {
    state.facts = new Map();
    expect(await capNoticeSlot()).toBeNull();
    expect(state.asks, "it did ask").toHaveLength(1);
  });

  it("asks nothing on the Fixtures tab (no roster panel is drawn there)", async () => {
    await capNoticeSlot("fixtures");
    expect(state.asks).toHaveLength(0);
  });

  it("asks nothing when the page is not editable (a billing-frozen competition is read-only)", async () => {
    state.frozen = true;
    expect(await capNoticeSlot()).toBeNull();
    expect(state.asks).toHaveLength(0);
  });

  it("asks nothing for someone who cannot edit", async () => {
    pageAuth.requireDivisionPage.mockResolvedValue({ ...PAGE, canEdit: false });
    expect(await capNoticeSlot()).toBeNull();
    expect(state.asks).toHaveLength(0);
  });
});
