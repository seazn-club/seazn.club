// The "Add stage" form's progression (components/v2/stages-panel.tsx `AddStageForm`): the POST body's `progression`.
//
// P1 group 3, Task 3 (owner answer 1, 13 Dec 2026): a knockout added after a table stage waits for the organiser's Confirm, as the
// templates' knockouts do - it is saved `timing: "setup"`. After a bracket (which advances by itself) it stays `on_complete`.
// Expected timings are the ruling's, never read back from `addStageTiming` or `ADVANCE_SOURCE_KINDS`; the kinds swept are the API's
// own enum, so a new kind joins the sweep without this file moving.
//
// The form is driven through the hook harness (the network is the one seam replaced; it records the POST body), and the panel's
// hand-over is read off the element it renders - a form that asks for the right timing and a panel that never says which stage it
// follows would be the inert seam.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";
import { StageKind } from "@/server/api-v1/schemas/common";

const net = vi.hoisted(() => ({ posts: [] as { url: string; body: Record<string, unknown> }[] }));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string, options?: { method?: string; json?: Record<string, unknown> }) => {
      if (options?.method === "POST") net.posts.push({ url, body: options.json ?? {} });
      if (url.endsWith("/generate")) return Promise.resolve({ created: 3 });
      return Promise.resolve({ id: "s9" });
    },
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

import { AddStageForm, StagesPanel, addStageProgression, addStageTiming } from "../stages-panel";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const en = (key: string, vars?: Record<string, string | number>) => t(enUi as never, key, vars);

/** The ruling (owner, 13 Dec 2026): a knockout added after a group, league or Swiss stage waits for Confirm; anything else does not. */
const RULED_SETUP: ReadonlySet<string> = new Set(["group", "league", "swiss"]);
const ruled = (previousKind: string | null) => (previousKind !== null && RULED_SETUP.has(previousKind) ? "setup" : "on_complete");

function click(tree: ReactElement[], text: string): void {
  const btn = tree.find((n) => n.type === "button" && textOf(n).trim() === text);
  if (!btn) throw new Error(`no <button> "${text}" - rendered: ${tree.map((n) => textOf(n)).join(" | ")}`);
  (propsOf(btn).onClick as () => void)();
}

beforeEach(() => {
  net.posts = [];
});

describe("addStageProgression — the Add-stage form's POST body shape", () => {
  it("emits rankRange(1,topN), rank_order and the timing it is handed", () => {
    for (const timing of ["setup", "on_complete"] as const) {
      expect(addStageProgression(4, timing)).toEqual({
        sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }],
        placement: "rank_order",
        timing,
      });
    }
  });

  it("threads the topN value through to rankRange.to, not a fixed constant", () => {
    expect(addStageProgression(8, "setup").sources[0]!.take[0]).toEqual({ kind: "rankRange", from: 1, to: 8 });
  });
});

describe("addStageTiming — add stage after group, league, swiss saves setup; after knockout stays on_complete", () => {
  it("every stage kind, and no stage before it at all", () => {
    let checked = 0;
    let setup = 0;
    for (const kind of [...StageKind.options, null]) {
      expect(addStageTiming(kind), `after ${kind ?? "nothing"}`).toBe(ruled(kind));
      if (ruled(kind) === "setup") setup += 1;
      checked += 1;
    }
    console.info(`addStageTiming sweep: ${checked} previous kinds, ${setup} of them setup`);
    expect(checked, "anti-vacuity: every kind of the enum, plus none").toBe(StageKind.options.length + 1);
    expect(setup, "group, league and swiss").toBe(3);
  });

  it("the form posts the timing of the stage it follows, for every stage kind", async () => {
    let checked = 0;
    for (const previousKind of StageKind.options) {
      net.posts = [];
      const island = renderIsland(AddStageForm, { divisionId: "d1", nextSeq: 2, previousKind, onDone: vi.fn(), onError: vi.fn(), onPaywall: vi.fn(), onRefresh: vi.fn() } as never);
      click(island.tree(), en("schedule.addStage"));
      click(island.tree(), en("schedule.addStageBtn"));
      await flush();
      const body = net.posts.find((p) => p.url === "/api/v1/divisions/d1/stages")!.body;
      expect(body.progression, `after a ${previousKind}`).toEqual(addStageProgression(4, ruled(previousKind)));
      // The form's next step stays: a setup stage's Generate writes its waiting matches at once.
      expect(net.posts.map((p) => p.url), previousKind).toContain("/api/v1/stages/s9/generate");
      checked += 1;
    }
    expect(checked, "anti-vacuity").toBe(StageKind.options.length);
  });

  // With no stage at all the panel shows no Add stage form (its empty state), so the form always follows a stage.
  it("the panel hands the form the kind of the LAST stage by seq, whatever the list order", () => {
    const stage = (seq: number, kind: string) => ({ id: `s${seq}`, seq, kind, name: `Stage ${seq}`, config: {}, progression: null, status: "active" });
    const base = {
      divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div",
      fixtures: [], entrantNames: {}, activeEntrantIds: [], entrantSeeds: {}, canEdit: true, tz: "UTC", orgTz: "UTC", canExport: false, viewerPlan: "community" as const,
    };
    let checked = 0;
    for (const [stages, expected] of [
      [[stage(1, "league")], "league"],
      [[stage(2, "knockout"), stage(1, "group")], "knockout"],
      [[stage(3, "knockout"), stage(7, "swiss")], "swiss"],
    ] as const) {
      const island = renderIsland(StagesPanel, { ...base, stages } as never);
      const form = island.tree().find((el) => el.type === AddStageForm);
      expect(form, "the panel renders the Add stage form").toBeDefined();
      expect(propsOf(form!).previousKind, JSON.stringify(stages.map((s) => [s.seq, s.kind]))).toBe(expected);
      checked += 1;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });
});
