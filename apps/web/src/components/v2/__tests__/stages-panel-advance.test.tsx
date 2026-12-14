// P1 group 3 (#1, #2): the panel's side of "Start the knockout" — what it hands the rail, and what a press sends, says and
// shows. Driven through the real rail props (`onAct`), with apiV1 mocked at the seam, so the URLs asserted are the ones the
// panel writes.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { StagesPanel } from "@/components/v2/stages-panel";
import { StageRail, type StageRailProps } from "@/components/v2/desk/stage-rail";
import enDict from "@/dictionaries/en/ui.json";
import { ApiV1Error } from "@/lib/client-v1";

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

afterEach(() => {
  vi.unstubAllGlobals();
});

const EN = enDict as unknown as Record<string, string>;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const take = [{ kind: "topNPerGroup", n: 1 }];
const sourceStage = (status: "active" | "complete", kind = "group") => ({
  id: "g",
  seq: 1,
  kind,
  name: "Groups",
  config: kind === "group" ? { pools: { count: 2 } } : { rounds: 2 },
  progression: null,
  status,
});
const knockout = (sources: unknown[] = [{ stage: "previous", take }]) => ({
  id: "ko",
  seq: 2,
  kind: "knockout",
  name: "Finals",
  config: {},
  progression: { sources, placement: "rank_order", timing: "setup" },
  status: "pending",
});

const row = (id: string, status: string, over: Record<string, unknown> = {}) => ({
  id,
  stage_id: "g",
  pool_id: null,
  round_no: 1,
  seq_in_round: 1,
  fixture_no: 1,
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

const ALL_PLAYED = [row("f1", "decided"), row("f2", "decided")];

const ids = ["e1", "e2", "e3", "e4"];
const baseProps = {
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
};

interface Mounted {
  island: Pick<ReturnType<typeof renderIsland>, "tree">;
  rail: (stageId: string) => StageRailProps | undefined;
  calls: string[];
  press: () => Promise<boolean>;
}

async function mount(
  over: Record<string, unknown>,
  answer: (path: string) => Promise<unknown> = async () => ({ completed: true }),
): Promise<Mounted> {
  const calls: string[] = [];
  apiV1Mock.mockReset();
  apiV1Mock.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === "POST") calls.push(path);
    return init?.method === "POST" ? answer(path) : Promise.resolve(null);
  });
  refresh.mockClear();
  const island = renderIsland(StagesPanel, { ...baseProps, fixtures: ALL_PLAYED, ...over } as never);
  await flush();
  const rail = (stageId: string) =>
    island
      .tree()
      .filter((el) => el.type === StageRail)
      .map((el) => propsOf(el) as unknown as StageRailProps)
      .find((p) => p.stage.id === stageId);
  return {
    island,
    rail,
    calls,
    press: async () => {
      const r = rail("g")!;
      const landed = await r.onAct("g", "advance");
      await flush();
      return landed;
    },
  };
}

const outcome = (m: Mounted, testid: string): string => {
  const el = m.island.tree().find((e: ReactElement) => propsOf(e)["data-testid"] === testid);
  return el ? textOf([el]) : "";
};

describe("StagesPanel — the offer it hands the rail", () => {
  it("counts the source's games without byes, and offers only on the source card", async () => {
    // A Swiss source: one open board and one unseated bye line, which the Complete gate counts and a reader does not.
    const swiss = sourceStage("active", "swiss");
    const fixtures = [
      row("f1", "decided"),
      row("f2", "scheduled"),
      row("sw-r2-bye", "scheduled", { home_entrant_id: null, away_entrant_id: null, round_no: 2 }),
    ];
    const m = await mount({ stages: [swiss, knockout()], fixtures });
    expect(m.rail("g")!.counts.unplayed, "premise: the gate sees both open rows").toBe(2);
    expect(m.rail("g")!.advance).toEqual({
      nextStageId: "ko",
      nextStageName: "Finals",
      target: "knockout",
      restorable: true,
      unfinished: 1,
      waitingOn: null,
      state: "finish",
    });
    expect(m.rail("ko")!.advance).toBeUndefined();
  });

  it("offers nothing once the next draw is confirmed, and nothing for an on_complete next stage", async () => {
    const confirmed = await mount({ stages: [sourceStage("active"), knockout()], proposalStatus: { ko: "confirmed" } });
    expect(confirmed.rail("g")!.advance).toBeUndefined();
    const onComplete = await mount({
      stages: [sourceStage("active"), { ...knockout(), progression: { sources: [{ stage: "previous", take }], timing: "on_complete" } }],
    });
    expect(onComplete.rail("g")!.advance).toBeUndefined();
  });

  it("a completed source with an unconfirmed draw starts open and keeps the offer; a confirmed one folds", async () => {
    let checked = 0;
    for (const [status, open] of [
      [undefined, true],
      ["draft", true],
      ["stale", true],
      ["confirmed", false],
    ] as const) {
      const m = await mount({ stages: [sourceStage("complete"), knockout()], proposalStatus: status ? { ko: status } : {} });
      expect(m.rail("g") !== undefined, `${status}: the card is open`).toBe(open);
      if (open) expect(m.rail("g")!.advance?.state, String(status)).toBe("open");
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("StagesPanel — a viewer", () => {
  it("is offered nothing, and the finished source card stays folded for them", async () => {
    const m = await mount({ stages: [sourceStage("complete"), knockout()], canEdit: false });
    expect(m.rail("g")).toBeUndefined();
    const toggles = m.island.tree().filter((el) => propsOf(el)["data-testid"] === "stage-collapse-toggle");
    expect(toggles, "premise: the completed card has its toggle").toHaveLength(1);
    expect(propsOf(toggles[0]!)["aria-expanded"]).toBe(false);
  });
});

describe("StagesPanel — one press", () => {
  const stages = [sourceStage("active"), knockout()];

  it("press completes then does not compute again when the answer carries a draft", async () => {
    const m = await mount({ stages }, async () => ({ completed: true, seed_proposal: { id: "p", status: "draft" } }));
    expect(await m.press()).toBe(true);
    expect(m.calls).toEqual(["/api/v1/stages/g/complete"]);
    expect(refresh).toHaveBeenCalled();
  });

  it("completes, then asks for the next stage's draft when the answer carries none", async () => {
    const m = await mount({ stages });
    expect(await m.press()).toBe(true);
    expect(m.calls).toEqual(["/api/v1/stages/g/complete", "/api/v1/stages/ko/seed-proposal"]);
  });

  // Review I4: this card may be older than a draft another organiser is reading, so its ask keeps a same-slate draft.
  it("asks for the draft with keep_same_slate", async () => {
    const m = await mount({ stages });
    await m.press();
    const asks = apiV1Mock.mock.calls.filter((c) => String(c[0]).endsWith("/seed-proposal"));
    expect(asks.map((c) => (c[1] as { json?: unknown }).json)).toEqual([{ keep_same_slate: true }]);
  });

  it("a complete source: a live draft sends no request; a stale or missing one asks once", async () => {
    let checked = 0;
    for (const [status, wanted] of [
      ["draft", []],
      ["stale", ["/api/v1/stages/ko/seed-proposal"]],
      [undefined, ["/api/v1/stages/ko/seed-proposal"]],
    ] as const) {
      const m = await mount({ stages: [sourceStage("complete"), knockout()], proposalStatus: status ? { ko: status } : {} });
      expect(await m.press(), String(status)).toBe(true);
      expect(m.calls, String(status)).toEqual(wanted);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("says which other stage it waits on, and asks for no draft", async () => {
    const other = { ...sourceStage("active"), id: "a", seq: 0, name: "Group A day" };
    const sources = [
      { stage: { stageId: "a" }, take },
      { stage: { stageId: "g" }, take },
    ];
    const m = await mount({ stages: [other, sourceStage("active"), knockout(sources)] });
    expect(m.rail("g")!.advance?.waitingOn, "premise").toBe("Group A day");
    await m.press();
    expect(m.calls).toEqual(["/api/v1/stages/g/complete"]);
    expect(textOf(m.island.tree())).toContain(EN["stageCard.waitingOn"]!.replace("{stage}", "Group A day"));
  });

  // Review round 3: a permanent setup fault over a finished source, and the way out it may name is the card's own `restorable`.
  it("a setup fault names delete-and-add only when Add stage can put the next stage back", async () => {
    let checked = 0;
    for (const [nextKind, sentence] of [
      ["knockout", EN["schedule.error.completedSeedingSetupFault"]!],
      ["page_playoff", EN["schedule.error.completedSeedingSetupFaultSupport"]!],
    ] as const) {
      const m = await mount(
        { stages: [sourceStage("complete"), { ...knockout(), kind: nextKind }] },
        async () => {
          throw new ApiV1Error("raw server english", 422, "CONFIG_INVALID");
        },
      );
      expect(await m.press(), nextKind).toBe(false);
      expect(outcome(m, "schedule-error"), nextKind).toContain(sentence);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a refused press says a sentence in the reader's language, never the server's text, and re-reads the board", async () => {
    let checked = 0;
    for (const [code, testid, sentence] of [
      ["SOMETHING_NEW", "schedule-error", EN["schedule.error.advanceFailed"]!],
      ["SCHEDULE_LOCKED", "schedule-error", EN["stage.error.scheduleFrozen"]!],
      [
        "STAGE_COMPLETED_SEEDING_FAILED",
        "schedule-warning",
        EN["schedule.error.completedSeedingFailed"]!.replace("{reason}", EN["schedule.error.completedSeedingUnknown"]!),
      ],
    ] as const) {
      const m = await mount({ stages }, async () => {
        throw new ApiV1Error("raw server english", 409, code);
      });
      expect(await m.press(), code).toBe(false);
      expect(outcome(m, testid), code).toContain(sentence);
      expect(textOf(m.island.tree()), code).not.toContain("raw server english");
      expect(refresh, `${code}: the press may have completed the stage`).toHaveBeenCalled();
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("then brings the next stage's panel into view", async () => {
    const m = await mount({ stages: [sourceStage("complete"), knockout()], proposalStatus: { ko: "draft" } });
    const scrolled = vi.fn();
    const wanted: string[] = [];
    vi.stubGlobal("document", {
      getElementById: (id: string) => {
        wanted.push(id);
        return id === "progression-ko" ? { style: {}, scrollIntoView: scrolled } : null;
      },
      querySelector: () => null,
    });
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    await m.press();
    expect(wanted).toContain("progression-ko");
    expect(scrolled).toHaveBeenCalledTimes(1);
  });
});
