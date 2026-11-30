// W6 double elimination, app PR A, Task 14d fix 1 (sign-off screen 4a): Start refused with KO_START_NEEDS_UPDATE_DRAW says "press Update draw first",
// and the button sat 864-1370 px away (inside the Stage tools sheet at 320). The launch card's refusal now carries Update draw beside the sentence -
// the SAME Generate the stage card posts, not a second writer - and once it lands the refusal clears and Start can be pressed again.
// Driven through the real LaunchActions island and the real UpdateDrawAction island (no DOM: the hook harness), the copy bound to Spanish so the
// localised path is told from the server's English. Expected copy is the dictionary's own entries.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: () => "/o/acme/c/champs/d/open" }));

interface Answer { status: number; code: string; message: string; extra: Record<string, unknown> }
const net = vi.hoisted(() => ({
  calls: [] as { path: string; init: Record<string, unknown> | undefined }[],
  /** By path suffix: a refusal to reject with, or nothing (resolves). Consumed per call when `once`. */
  answers: new Map<string, Answer | null>(),
  /** What a Generate that lands resolves to (the wire `GenerateResult`), and an optional gate to hold it in flight. */
  generateWire: { created: 0, existing: 0 } as Record<string, unknown>,
  hold: null as null | Promise<void>,
}));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (path: string, init?: Record<string, unknown>) => {
      net.calls.push({ path, init });
      const key = path.endsWith("/start") ? "start" : path.endsWith("/generate") ? "generate" : path;
      const a = net.answers.get(key) ?? null;
      if (a) return Promise.reject(new actual.ApiV1Error(a.message, a.status, a.code, a.extra));
      if (key === "generate") return (net.hold ?? Promise.resolve()).then(() => net.generateWire);
      return Promise.resolve({ generated: 0 });
    },
  };
});

vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { plural, t } = await import("@/lib/i18n-runtime");
  const es = (await import("@/dictionaries/es/ui.json")).default as unknown as Parameters<typeof t>[0];
  const msg = (key: string, vars?: Record<string, string | number>) => t(es, key, vars);
  const msgPlural = (key: string, count: number, vars?: Record<string, string | number>) => plural(es, key, count, "es", vars);
  return { ...actual, useMsg: () => msg, useMsgPlural: () => msgPlural, useLocaleOrDefault: () => "es" as const };
});

import esUi from "@/dictionaries/es/ui.json";
import enUi from "@/dictionaries/en/ui.json";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { KNOCKOUT_REFUSALS } from "@/lib/knockout-refusals";
import { LaunchActions } from "../launch-actions";
import { StartConfirmDialog } from "../start-confirm-dialog";
import { UpdateDrawAction, updateDrawOfferFrom } from "../update-draw-action";
import { ApiV1Error } from "@/lib/client-v1";

const ES = esUi as unknown as Record<string, string>;
const EN = enUi as unknown as Record<string, string>;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const STAGE = "11111111-1111-4111-8111-111111111111";

const props = (): Parameters<typeof LaunchActions>[0] =>
  ({
    divisionId: "d1", orgSlug: "acme", compSlug: "champs", divSlug: "open", status: "setup", canEdit: true, fixtures: [], fixturesExist: true,
    entrantNames: {}, stages: [{ kind: "double_elim", progression: null, config: {} }], competitionStatus: "published", competitionVisibility: "public",
    viewerPlan: "pro", activeEntrants: 5,
  }) as never;

const refusalOf = (code: "KO_START_NEEDS_UPDATE_DRAW" | "KO_START_NEEDS_UPDATE_DRAW_FROZEN", extra: Record<string, unknown>): Answer => ({
  status: KNOCKOUT_REFUSALS[code].status, code, message: KNOCKOUT_REFUSALS[code].en, extra,
});

async function pressStart(island: { tree: () => ReactElement[] }) {
  const button = island.tree().find((n) => propsOf(n)["data-testid"] === "launch-start-division") as ReactElement;
  expect(button, "the Start button").toBeDefined();
  (propsOf(button).onClick as () => void)();
  await flush();
  const dialog = island.tree().find((n) => n.type === StartConfirmDialog) as ReactElement;
  (propsOf(dialog).onConfirm as () => void)();
  await flush();
  await flush();
}
const redLines = (tree: ReactElement[]): string[] =>
  tree.filter((n) => n.type === "span" && String(propsOf(n).className ?? "").includes("text-red-600")).map((n) => textOf(n));
const actionOf = (tree: ReactElement[]): ReactElement | undefined => tree.find((n) => n.type === UpdateDrawAction);

beforeEach(() => {
  net.calls.length = 0;
  net.answers.clear();
  net.generateWire = { created: 0, existing: 0 };
  net.hold = null;
  router.refresh.mockClear();
});

describe("W6 the Start refusal carries Update draw", () => {
  it("W6 KO_START_NEEDS_UPDATE_DRAW naming a stage: the sentence in Spanish AND the Update draw action for that stage", async () => {
    expect(ES["knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"], "premise: the Spanish sentence exists and differs").not.toBe(EN["knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"]);
    net.answers.set("start", refusalOf("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE }));
    const island = renderIsland(LaunchActions, props());
    await pressStart(island);
    expect(redLines(island.tree())).toEqual([ES["knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"]]);
    const action = actionOf(island.tree());
    expect(action, "the Update draw action sits beside the sentence").toBeDefined();
    expect(propsOf(action!).stageId, "for the stage the refusal names").toBe(STAGE);
  });

  it("W6 negative pairs: the frozen variant, a refusal naming no stage, and any other refusal carry no action", async () => {
    const cases: [string, Answer][] = [
      ["the FROZEN variant (Update draw is refused while frozen; its sentence says unfreeze first)", refusalOf("KO_START_NEEDS_UPDATE_DRAW_FROZEN", { stageId: STAGE })],
      ["a refusal that names no stage", refusalOf("KO_START_NEEDS_UPDATE_DRAW", {})],
      ["a refusal whose stage is not a string", refusalOf("KO_START_NEEDS_UPDATE_DRAW", { stageId: 7 })],
      ["another knockout refusal", { status: 409, code: "KO_REDRAW_WOULD_CLEAR_SETUP", message: "x", extra: { stageId: STAGE, attachments: {} } }],
    ];
    let checked = 0;
    for (const [why, answer] of cases) {
      net.answers.set("start", answer);
      const island = renderIsland(LaunchActions, props());
      await pressStart(island);
      expect(redLines(island.tree()).length, `${why}: a red line is drawn`).toBe(1);
      expect(actionOf(island.tree()), why).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("W6 the sequence: Update draw landing clears the refusal, says so, re-reads the page, and Start can be pressed again", async () => {
    net.answers.set("start", refusalOf("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE }));
    const island = renderIsland(LaunchActions, props());
    await pressStart(island);
    const action = actionOf(island.tree())!;
    net.answers.delete("start"); // the organiser's Update draw changed the world: Start now goes through
    router.refresh.mockClear();
    (propsOf(action).onDone as (notice: string) => void)("The bracket was redrawn (the stage card's own notice).");
    await flush();
    expect(redLines(island.tree()), "the refusal is gone").toEqual([]);
    expect(actionOf(island.tree()), "and so is its action").toBeUndefined();
    const done = island.tree().find((n) => propsOf(n)["data-testid"] === "launch-update-draw-done") as ReactElement;
    expect(textOf(done), "a green line carries the redraw's notice, then what to do next (Spanish)").toBe(
      `The bracket was redrawn (the stage card's own notice). ${ES["launch.updateDrawDone"]}`,
    );
    expect(router.refresh, "the page re-reads").toHaveBeenCalledTimes(1);
    const start = island.tree().find((n) => propsOf(n)["data-testid"] === "launch-start-division") as ReactElement;
    expect(propsOf(start).disabled, "Start is pressable").toBeFalsy();
    net.calls.length = 0;
    await pressStart(island);
    expect(net.calls.map((c) => c.path), "a second Start posts, and lands").toEqual(["/api/v1/divisions/d1/start"]);
    expect(redLines(island.tree())).toEqual([]);
    expect(island.tree().some((n) => propsOf(n)["data-testid"] === "launch-update-draw-done"), "the green line goes once Start is pressed").toBe(false);
  });

  it("W6 a second refusal after the first was answered offers the action again", async () => {
    net.answers.set("start", refusalOf("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE }));
    const island = renderIsland(LaunchActions, props());
    await pressStart(island);
    (propsOf(actionOf(island.tree())!).onDone as (notice: string) => void)("notice");
    await flush();
    await pressStart(island); // refused again: the roster moved once more
    expect(propsOf(actionOf(island.tree())!).stageId).toBe(STAGE);
    expect(redLines(island.tree())).toEqual([ES["knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"]]);
  });
});

describe("W6 UpdateDrawAction is the stage card's Generate, not a second writer", () => {
  it("W6 it posts the stage's /generate with the empty body, and calls onDone with the card's notice when it lands", async () => {
    const onDone = vi.fn();
    const island = renderIsland(UpdateDrawAction, { stageId: STAGE, onDone } as never);
    const button = island.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw") as ReactElement;
    expect(textOf(button), "the card's own label (Spanish)").toBe(ES["schedule.updateDraw"]);
    await (propsOf(button).onClick as () => Promise<void>)();
    await flush();
    expect(net.calls).toEqual([{ path: `/api/v1/stages/${STAGE}/generate`, init: { method: "POST", json: {} } }]);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(typeof onDone.mock.calls[0]![0], "onDone is handed the notice text").toBe("string");
  });

  // I1: the Generate's answer is the notice. A `regenerated` reconcile with slots and cleared ranks is the case Start refuses a redraw FOR.
  it("W6 I1: a redraw's answer becomes the stage card's notice - what was redrawn, the slots, the cleared ranks, printed sheets (Spanish)", async () => {
    net.generateWire = {
      created: 14, existing: 6,
      reconcile: { kind: "regenerated", placed: [], vacated: [], vacated_seats: 0, slots: { kept: 2, freed: 3, unscheduled: 4 }, pins_cleared: 2 },
    };
    const onDone = vi.fn();
    const island = renderIsland(UpdateDrawAction, { stageId: STAGE, onDone } as never);
    const button = island.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw") as ReactElement;
    await (propsOf(button).onClick as () => Promise<void>)();
    await flush();
    const notice = onDone.mock.calls[0]![0] as string;
    // Taken from the dictionary, not from the code under test.
    const slots = ES["progression.rosterDrift.rebuiltSlots"]!.replace("{kept}", "2").replace("{freed}", "3").replace("{unscheduled}", "4");
    expect(notice).toContain(ES["schedule.notice.reconcileRedrawn"]);
    expect(notice, "the slots the redraw freed").toContain(slots);
    expect(notice, "the manual ranks it cleared").toContain("2");
    expect(notice, "printed sheets stop working").toContain(ES["progression.rosterDrift.sheetsStop"]);
    expect(notice, "premise: the Spanish notice is not the English one").not.toContain(EN["schedule.notice.reconcileRedrawn"]);
  });

  it("W6 I1: an in-place answer says who was placed, and the quiet no-op still says something (never an empty notice)", async () => {
    for (const [why, wire] of [
      ["in place", { created: 1, existing: 6, reconcile: { kind: "in_place", placed: ["e9"], vacated: [], vacated_seats: 0 } }],
      ["a no-op", { created: 0, existing: 6, reconcile: { kind: "noop", placed: [], vacated: [], vacated_seats: 0 } }],
    ] as const) {
      net.generateWire = wire as unknown as Record<string, unknown>;
      const onDone = vi.fn();
      const island = renderIsland(UpdateDrawAction, { stageId: STAGE, onDone } as never);
      const button = island.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw") as ReactElement;
      await (propsOf(button).onClick as () => Promise<void>)();
      await flush();
      expect((onDone.mock.calls[0]![0] as string).length, `${why}: a notice`).toBeGreaterThan(0);
    }
  });

  it("W6 M3: the action reports in flight and finished, and is disabled itself while the redraw is in flight", async () => {
    let release!: () => void;
    net.hold = new Promise<void>((resolve) => { release = resolve; });
    const busy = vi.fn();
    const island = renderIsland(UpdateDrawAction, { stageId: STAGE, onDone: vi.fn(), onBusyChange: busy } as never);
    const button = () => island.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw") as ReactElement;
    const pressed = (propsOf(button()).onClick as () => Promise<void>)();
    await flush();
    expect(busy.mock.calls, "in flight").toEqual([[true]]);
    expect(propsOf(button()).disabled, "the button holds while in flight").toBe(true);
    release();
    await pressed;
    await flush();
    expect(busy.mock.calls, "and finished").toEqual([[true], [false]]);
    expect(propsOf(button()).disabled).toBeFalsy();
  });

  it("W6 M3: the launch card holds Start while its inline Update draw is in flight, and frees it when it ends", async () => {
    net.answers.set("start", refusalOf("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE }));
    const island = renderIsland(LaunchActions, props());
    await pressStart(island);
    const start = () => island.tree().find((n) => propsOf(n)["data-testid"] === "launch-start-division") as ReactElement;
    expect(propsOf(start()).disabled, "premise: Start is pressable before").toBeFalsy();
    (propsOf(actionOf(island.tree())!).onBusyChange as (b: boolean) => void)(true);
    await flush();
    expect(propsOf(start()).disabled, "Start waits for the redraw").toBe(true);
    (propsOf(actionOf(island.tree())!).onBusyChange as (b: boolean) => void)(false);
    await flush();
    expect(propsOf(start()).disabled, "and is back once it ends").toBeFalsy();
  });

  it("W6 a refused Update draw says why under the button, in Spanish, and does not call onDone", async () => {
    net.answers.set("generate", { status: 409, code: "KO_REDRAW_WOULD_CLEAR_SETUP", message: KNOCKOUT_REFUSALS.KO_REDRAW_WOULD_CLEAR_SETUP.en, extra: { attachments: {} } });
    const onDone = vi.fn();
    const busy = vi.fn();
    const island = renderIsland(UpdateDrawAction, { stageId: STAGE, onDone, onBusyChange: busy } as never);
    const button = island.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw") as ReactElement;
    await (propsOf(button).onClick as () => Promise<void>)();
    await flush();
    expect(onDone).not.toHaveBeenCalled();
    expect(busy.mock.calls, "a refused redraw still frees Start (in flight, then finished)").toEqual([[true], [false]]);
    const err = island.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw-error") as ReactElement;
    expect(textOf(err)).toBe(ES["knockout.refusal.KO_REDRAW_WOULD_CLEAR_SETUP"]);
    expect(textOf(err)).not.toBe(KNOCKOUT_REFUSALS.KO_REDRAW_WOULD_CLEAR_SETUP.en);
  });

  it("W6 updateDrawOfferFrom reads only the plain refusal that names a stage", () => {
    const mk = (code: string, extra: Record<string, unknown>) => new ApiV1Error("m", 409, code, extra);
    expect(updateDrawOfferFrom(mk("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE }))).toEqual({ stageId: STAGE });
    expect(updateDrawOfferFrom(mk("KO_START_NEEDS_UPDATE_DRAW_FROZEN", { stageId: STAGE }))).toBeNull();
    expect(updateDrawOfferFrom(mk("KO_START_NEEDS_UPDATE_DRAW", { stageId: "" }))).toBeNull();
    expect(updateDrawOfferFrom(mk("KO_START_NEEDS_UPDATE_DRAW", {}))).toBeNull();
    expect(updateDrawOfferFrom(new Error("x"))).toBeNull();
    expect(updateDrawOfferFrom(null)).toBeNull();
  });
});
