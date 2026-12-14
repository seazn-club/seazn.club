// C4b (owner ruling 2026-12-10): after an Event Pass ends or the club leaves Pro, the Discipline tab of a division that already uses
// suspensions keeps its list and its review, shows the rules read-only, and puts the existing upgrade prompt (with the page's own sentence)
// where the rules can be changed. A division that never used suspensions still gets the prompt alone. Same harness as
// discipline-tab-pending-dot.test.tsx (no jsdom here): the async server component is called directly and its element tree walked by type,
// reading PROPS. The data the page is handed (`locked`) comes from the real use cases in discipline-after-plan-ends.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tenantRunningPrelude, type TenantOpts } from "@/lib/__tests__/_with-tenant-mock";
import { isValidElement, type ReactElement, type ReactNode } from "react";

const pageAuth = vi.hoisted(() => ({ requireDivisionPage: vi.fn() }));
const stagesSpies = vi.hoisted(() => ({
  listStages: vi.fn(),
  getStandings: vi.fn(async () => ({ rows: [] })),
  getSeedProposal: vi.fn(),
  divisionFormatLocked: vi.fn(async () => false),
  getStageRosterDrift: vi.fn(async () => ({ ghosts: [], unplaced: [] })),
  listStagesWithTableRules: vi.fn(async () => []),
}));

vi.mock("@/server/page-auth", () => pageAuth);
vi.mock("@/server/usecases/stages", () => stagesSpies);
vi.mock("@/server/usecases/divisions", () => ({
  getDivision: vi.fn(async () => ({
    id: "div-1",
    name: "Div One",
    slug: "div",
    status: "setup",
    sport_key: "football",
    variant_key: "score",
    config: {},
    logo_storage_path: null,
    competition_id: "comp-1",
  })),
  listVariantOptions: vi.fn(async () => []),
}));
vi.mock("@/server/usecases/division-slots", () => ({
  divisionConsumesSlotOnArchive: vi.fn(async () => false),
}));
vi.mock("@/server/usecases/competitions", () => ({
  getCompetition: vi.fn(async () => ({
    id: "comp-1",
    frozen: false,
    visibility: "private",
    slug: "comp-one",
  })),
}));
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
  orgPlanKey: vi.fn(async () => "community"),
}));
vi.mock("@/server/usecases/teams", () => ({ listEntrantLogoUrls: vi.fn(async () => ({})) }));
vi.mock("@/server/engine-db", () => ({
  resolveModule: vi.fn(() => ({
    entrantModel: null,
    positions: { groups: [], roles: [] },
    metrics: [],
    defaultTiebreakers: () => [],
  })),
}));
const disc = vi.hoisted(() => ({
  getDisciplineRules: vi.fn(),
  activeSuspensionsByEntrant: vi.fn(async () => new Map()),
  divisionSquad: vi.fn(async () => []),
  listSuspensions: vi.fn(async () => []),
  countBansToReview: vi.fn(),
}));
vi.mock("@/server/usecases/discipline", () => disc);
const tx = () => Promise.resolve([]);
vi.mock("@/lib/db", () => ({
  sql: () => Promise.resolve([]),
  withTenant: (_orgId: string, fn: (t: unknown) => unknown, opts?: TenantOpts) => tenantRunningPrelude(tx, fn, opts),
  statementCount: () => 0,
}));

import DivisionPage from "./_division-page";
import { PaymentRequiredError } from "@/lib/errors";
import { RulesEditor } from "@/components/discipline/rules-editor";
import { DisciplinePanel } from "@/components/discipline/discipline-panel";
import { UpgradeGate } from "@/components/upgrade-gate";
import en from "@/dictionaries/en/ui.json";

const PAGE = {
  auth: { orgId: "org-1", userId: "user-1", role: "owner" },
  canEdit: true,
  division: { id: "div-1" },
  org: { id: "org-1", slug: "org", name: "Org One", role: "owner", timezone: "UTC" },
};
const RULES = { enabled: true, rules: { accumulation: [], dismissal: [{ key: "red", color: "red", ban_matches: 2 }] }, sportColors: [{ key: "red", label: "Red card" }] };
const BANS = [{ id: "s1", personName: "Xavier Smith", status: "active" }, { id: "s2", personName: "Yousef Kane", status: "pending" }];

/** Every element of `type` in the tree, with its props — read as props, an absent prop is simply absent. */
function elementsOf<P>(node: ReactNode, type: unknown, out: ReactElement<P>[] = []): ReactElement<P>[] {
  if (Array.isArray(node)) {
    for (const child of node) elementsOf(child as ReactNode, type, out);
    return out;
  }
  if (!isValidElement(node)) return out;
  if (node.type === type) out.push(node as ReactElement<P>);
  elementsOf((node.props as { children?: ReactNode }).children, type, out);
  return out;
}

const renderDiscipline = () =>
  DivisionPage({
    params: Promise.resolve({ orgSlug: "org", compSlug: "comp", divSlug: "div" }),
    searchParams: Promise.resolve({ tab: "discipline" }),
  });

describe("C4b — the Discipline tab after the plan ended, in a division that already uses suspensions", () => {
  beforeEach(() => {
    pageAuth.requireDivisionPage.mockReset().mockResolvedValue(PAGE);
    stagesSpies.listStages.mockReset().mockResolvedValue([]);
    stagesSpies.getSeedProposal.mockReset().mockResolvedValue(null);
    disc.getDisciplineRules.mockReset();
    disc.countBansToReview.mockReset().mockResolvedValue(1);
    disc.listSuspensions.mockReset().mockResolvedValue(BANS as never);
  });

  it("locked: the list and the review stay, the rules are read-only, and the existing upgrade prompt says so in the page's own words", async () => {
    disc.getDisciplineRules.mockResolvedValue({ ...RULES, locked: true });
    const tree = await renderDiscipline();
    const [panel] = elementsOf<{ initial: unknown[]; canEdit: boolean }>(tree, DisciplinePanel);
    expect(panel, "the queue is on the page").toBeDefined();
    expect(panel!.props.initial, "it carries the bans the organiser must decide").toHaveLength(BANS.length);
    expect(panel!.props.canEdit, "and the organiser can still decide them").toBe(true);
    const [editor] = elementsOf<{ canEdit: boolean; enabled: boolean }>(tree, RulesEditor);
    expect(editor, "the rules are shown").toBeDefined();
    expect([editor!.props.enabled, editor!.props.canEdit], "as stored, and not editable").toEqual([true, false]);
    const gates = elementsOf<{ feature: string; reason?: string }>(tree, UpgradeGate);
    expect(gates, "one prompt").toHaveLength(1);
    expect(gates[0]!.props.feature).toBe("discipline.enforced");
    expect(gates[0]!.props.reason, "the sentence is the dictionary's").toBe(en["disc.rules.locked"]);
  });

  it("covered by a plan or a pass (not locked): the rules are editable and no prompt is drawn", async () => {
    disc.getDisciplineRules.mockResolvedValue({ ...RULES, locked: false });
    const tree = await renderDiscipline();
    const [editor] = elementsOf<{ canEdit: boolean }>(tree, RulesEditor);
    expect(editor!.props.canEdit).toBe(true);
    expect(elementsOf(tree, UpgradeGate), "no prompt").toHaveLength(0);
    expect(elementsOf(tree, DisciplinePanel), "the queue is there").toHaveLength(1);
  });

  it("a division that never used suspensions (402): the prompt alone, no rules, no queue, and its own default sentence", async () => {
    disc.getDisciplineRules.mockRejectedValue(new PaymentRequiredError("discipline.enforced"));
    const tree = await renderDiscipline();
    const gates = elementsOf<{ feature: string; reason?: string }>(tree, UpgradeGate);
    expect(gates).toHaveLength(1);
    expect(gates[0]!.props.reason, "no override: the gate's own sentence").toBeUndefined();
    expect(elementsOf(tree, RulesEditor)).toHaveLength(0);
    expect(elementsOf(tree, DisciplinePanel)).toHaveLength(0);
    expect(disc.listSuspensions, "nothing was read").not.toHaveBeenCalled();
  });

  it("a viewer is not shown the tab's content at all", async () => {
    pageAuth.requireDivisionPage.mockResolvedValue({ ...PAGE, canEdit: false });
    disc.getDisciplineRules.mockResolvedValue({ ...RULES, locked: true });
    const tree = await renderDiscipline();
    expect(elementsOf(tree, RulesEditor)).toHaveLength(0);
    expect(elementsOf(tree, DisciplinePanel)).toHaveLength(0);
    expect(elementsOf(tree, UpgradeGate)).toHaveLength(0);
  });
});
