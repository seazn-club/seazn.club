// P1 group 3 (#208, #275): the Fixtures tab's "Pair next round" waits for the round - disabled with how many games are left -
// and a refusal that still arrives (a stale page) lists those boards, each a link to its match.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { StagesPanel } from "@/components/v2/stages-panel";
import { StageRail, type StageRailProps } from "@/components/v2/desk/stage-rail";
import enDict from "@/dictionaries/en/ui.json";
import { ApiV1Error } from "@/lib/client-v1";

const apiV1Mock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiV1: apiV1Mock,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => async () => true,
}));

const EN = enDict as unknown as Record<string, string>;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const ids = ["e1", "e2", "e3", "e4"];
const row = (id: string, round_no: number, seq_in_round: number, status: string, over: Record<string, unknown> = {}) => ({
  id,
  stage_id: "s1",
  pool_id: null,
  round_no,
  seq_in_round,
  fixture_no: round_no * 10 + seq_in_round,
  home_entrant_id: "e1",
  away_entrant_id: "e2",
  scheduled_at: null,
  venue: null,
  court_label: null,
  court_id: null,
  court_name: null,
  status,
  outcome: null,
  ext_key: id,
  ...over,
});
const unseated = row("sw-r2-b1", 2, 1, "scheduled", { home_entrant_id: null, away_entrant_id: null });

async function mount(fixtures: unknown[], answer: () => Promise<unknown> = async () => ({ created: 0, existing: 0, fixtures: [] })) {
  apiV1Mock.mockReset();
  apiV1Mock.mockImplementation((_path: string, init?: { method?: string }) => (init?.method === "POST" ? answer() : Promise.resolve(null)));
  const island = renderIsland(StagesPanel, {
    divisionId: "d1",
    competitionId: "c1",
    orgSlug: "org",
    compSlug: "comp",
    divSlug: "div",
    tz: "UTC",
    orgTz: "UTC",
    canExport: false,
    viewerPlan: "community",
    entrantNames: Object.fromEntries(ids.map((id) => [id, id.toUpperCase()])),
    activeEntrantIds: ids,
    entrantSeeds: {},
    canEdit: true,
    divisionStatus: "active",
    stages: [{ id: "s1", seq: 1, kind: "swiss", name: "Swiss", config: { rounds: 2 }, progression: null, status: "active" }],
    fixtures,
  } as never);
  await flush();
  const rail = () => propsOf(island.tree().find((el) => el.type === StageRail)!) as unknown as StageRailProps;
  return { island, rail };
}

/** The rail's Pair next button and its reason bubble, rendered from the props the panel hands the rail. */
const railHtml = (p: StageRailProps) => {
  const html = renderToStaticMarkup(<StageRail {...p} />);
  return {
    button: /<button[^>]*data-testid="stage-generate"[^>]*>/.exec(html)?.[0] ?? null,
    hint: /data-testid="stage-pair-hint"[^>]*>([^<]*)</.exec(html)?.[1] ?? null,
  };
};

describe("StagesPanel - Pair next waits for the round", () => {
  it("rail disabled with n, enabled at 0", async () => {
    const waiting = await mount([row("sw-r1-b1", 1, 1, "decided"), row("sw-r1-b2", 1, 2, "scheduled"), unseated]);
    const w = railHtml(waiting.rail());
    expect(w.button).toContain('aria-disabled="true"');
    expect(w.hint).toBe("1 game still to finish");

    const open = await mount([row("sw-r1-b1", 1, 1, "decided"), row("sw-r1-b2", 1, 2, "decided"), unseated]);
    const o = railHtml(open.rail());
    expect(o.button, "premise: the button is drawn").not.toBeNull();
    expect(o.button).not.toContain('aria-disabled="true"');
    expect(o.hint).toBeNull();
  });

  it("an abandoned board alone leaves Pair next live: pressing it is how the organiser is told which board to settle", async () => {
    const m = await mount([row("sw-r1-b1", 1, 1, "decided"), row("sw-r1-b2", 1, 2, "abandoned"), unseated]);
    const h = railHtml(m.rail());
    expect(h.button, "premise: the button is drawn").not.toBeNull();
    expect(h.button).not.toContain('aria-disabled="true"');
    expect(h.hint).toBeNull();
  });

  it("a refusal lists the games still to finish on the Fixtures tab, each a link to its match", async () => {
    const boards = [
      { fixtureId: "sw-r1-b1", round: 1, board: 1 },
      { fixtureId: "sw-r1-b2", round: 1, board: 2 },
    ];
    const m = await mount([row("sw-r1-b1", 1, 1, "decided"), row("sw-r1-b2", 1, 2, "decided"), unseated], async () => {
      throw new ApiV1Error("current swiss round has undecided fixtures", 422, "STAGE_NOT_READY", { reason: "swiss_round_unfinished", boards });
    });
    expect(await m.rail().onAct("s1", "generate"), "the press was refused").toBe(false);
    await flush();
    const block = m.island.tree().find((el) => propsOf(el)["data-testid"] === "schedule-pairing-unfinished");
    expect(block, "the panel says it").toBeDefined();
    const html = renderToStaticMarkup(block!);
    expect(html).toContain(EN["schedule.error.swissUnfinished"]!);
    expect(html, "never the server's English").not.toContain("undecided fixtures");
    expect(html).toContain('href="/o/org/c/comp/d/div/f/11"');
    expect(html).toContain('href="/o/org/c/comp/d/div/f/12"');
    expect(html).toContain("round 1, match 2");
  });
});
