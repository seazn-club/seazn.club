// P1 group 3 (#207, #294): a pressed stage action stays busy until the screen has the new rows. `router.refresh()` answers at
// once, so the panel runs it inside a transition and reads the pending flag too. The harness's `transitionPending` stands in for
// React's flag (vitest here has no DOM); the browser side is e2e/stage-card-c3.spec.ts.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { StagesPanel } from "@/components/v2/stages-panel";
import { StageRail, type StageRailProps } from "@/components/v2/desk/stage-rail";
import enDict from "@/dictionaries/en/ui.json";

const apiV1Mock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiV1: apiV1Mock,
}));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => async () => true,
}));

const EN = enDict as unknown as Record<string, string>;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const ids = ["e1", "e2", "e3", "e4"];
const row = (id: string, round_no: number, over: Record<string, unknown> = {}) => ({
  id,
  stage_id: "s1",
  pool_id: null,
  round_no,
  seq_in_round: 1,
  fixture_no: 1,
  home_entrant_id: "e1",
  away_entrant_id: "e2",
  scheduled_at: null,
  venue: null,
  court_label: null,
  court_id: null,
  court_name: null,
  status: "decided",
  outcome: null,
  ext_key: id,
  ...over,
});
// Round 1 played, round 2 still to pair: the rail's button reads "Pair next round".
const fixtures = [
  row("sw-r1-b1", 1),
  row("sw-r1-b2", 1, { seq_in_round: 2, home_entrant_id: "e3", away_entrant_id: "e4" }),
  row("sw-r2-b1", 2, { status: "scheduled", home_entrant_id: null, away_entrant_id: null }),
];

const props = {
  divisionId: "d1",
  competitionId: "c1",
  orgSlug: "org",
  compSlug: "comp",
  divSlug: "div",
  tz: "UTC",
  orgTz: "UTC",
  canExport: false,
  viewerPlan: "community" as const,
  entrantNames: Object.fromEntries(ids.map((id) => [id, id.toUpperCase()])),
  activeEntrantIds: ids,
  entrantSeeds: {},
  canEdit: true,
  divisionStatus: "active",
  stages: [{ id: "s1", seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 3 }, progression: null, status: "active" }],
  fixtures,
};

/** The words on the rail's Generate / Pair next button, rendered from the props the panel hands the rail. */
const buttonText = (p: StageRailProps): string => {
  const html = renderToStaticMarkup(<StageRail {...p} />);
  const match = /data-testid="stage-generate"[^>]*>([\s\S]*?)<\/button>/.exec(html);
  expect(match, "premise: the rail draws its Generate button").not.toBeNull();
  return match![1]!.replace(/<[^>]+>/g, "");
};

async function pressPairNext() {
  apiV1Mock.mockReset();
  apiV1Mock.mockImplementation((_path: string, init?: { method?: string }) =>
    Promise.resolve(init?.method === "POST" ? { created: 0, existing: 0, fixtures: [] } : null),
  );
  refresh.mockClear();
  const options = { transitionPending: false };
  const island = renderIsland(StagesPanel, props as never, undefined, options);
  await flush();
  const rail = () => propsOf(island.tree().find((el) => el.type === StageRail)!) as unknown as StageRailProps;
  expect(buttonText(rail()), "premise: before the press").toBe(EN["schedule.pairNext"]);
  // The refresh the press asks for has not rendered yet.
  options.transitionPending = true;
  expect(await rail().onAct("s1", "generate"), "the press landed").toBe(true);
  await flush();
  expect(refresh).toHaveBeenCalledTimes(1);
  return { rail, options, rerender: () => island.rerender(props as never) };
}

describe("StagesPanel - busy until the new rows are on screen", () => {
  it("button stays Working while the refresh is pending", async () => {
    const m = await pressPairNext();
    expect(m.rail().busy).toBe("s1");
    expect(buttonText(m.rail())).toBe(EN["schedule.working"]);
  });

  it("it releases when not pending", async () => {
    const m = await pressPairNext();
    m.options.transitionPending = false;
    m.rerender();
    expect(m.rail().busy).toBeNull();
    expect(buttonText(m.rail())).toBe(EN["schedule.pairNext"]);
  });
});
