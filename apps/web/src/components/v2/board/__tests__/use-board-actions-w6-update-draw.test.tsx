// W6 double elimination, app PR A, Task 14d fix 1 (sign-off screen 4a), the schedule board's Start door: `actions.act(".../start")` refused with
// KO_START_NEEDS_UPDATE_DRAW names the stage so the board can draw Update draw beside the red line (`schedule-board.tsx`), and `updateDrawDone` is
// what that button calls once the stage card's own Generate landed. Driven through the real hook (hook harness), Spanish copy bound by replacing
// `useMsg()` as use-board-actions-double-elim-refusal does. Expected copy is the dictionary's own entry.
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const net = vi.hoisted(() => ({ reject: null as null | (() => Promise<never>) }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: () => (net.reject ? net.reject() : Promise.resolve({})) };
});
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { plural, t } = await import("@/lib/i18n-runtime");
  const es = (await import("@/dictionaries/es/ui.json")).default as unknown as Parameters<typeof t>[0];
  const msg = (key: string, vars?: Record<string, string | number>) => t(es, key, vars);
  const msgPlural = (key: string, count: number, vars?: Record<string, string | number>) => plural(es, key, count, "es", vars);
  return { ...actual, useMsg: () => msg, useMsgPlural: () => msgPlural };
});

import { renderIsland } from "@/components/__tests__/_hook-harness";
import { ApiV1Error } from "@/lib/client-v1";
import { KNOCKOUT_REFUSALS } from "@/lib/knockout-refusals";
import esUi from "@/dictionaries/es/ui.json";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import type { BoardDivision, BoardFixture } from "../types";

const ES = esUi as unknown as Record<string, string>;
const STAGE = "22222222-2222-4222-8222-222222222222";
const DIVISIONS = [{ id: "d1", name: "Open", seq: 1 } as unknown as BoardDivision];
const FIXTURES: BoardFixture[] = [];

function driveHook() {
  let latest: BoardActions | null = null;
  renderIsland(() => {
    latest = useBoardActions(DIVISIONS, FIXTURES, {}, {}, true);
    return null;
  }, {});
  return () => latest as BoardActions;
}
const refuse = (code: keyof typeof KNOCKOUT_REFUSALS, extra: Record<string, unknown>) => {
  const row = KNOCKOUT_REFUSALS[code];
  net.reject = () => Promise.reject(new ApiV1Error(row.en, row.status, code, extra));
};

describe("W6 useBoardActions: the board's Start refused because the draw needs updating", () => {
  it("W6 says it in Spanish and names the stage whose Update draw is the remedy", async () => {
    refuse("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE });
    const actions = driveHook();
    expect(actions().updateDraw, "premise: nothing offered before the refusal").toBeNull();
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().error).toBe(ES["knockout.refusal.KO_START_NEEDS_UPDATE_DRAW"]);
    expect(actions().updateDraw).toEqual({ stageId: STAGE });
  });

  it("W6 negative pairs: the frozen variant, no stage named, and other refusals offer nothing", async () => {
    const cases: [string, () => void][] = [
      ["the frozen variant", () => refuse("KO_START_NEEDS_UPDATE_DRAW_FROZEN", { stageId: STAGE })],
      ["no stage named", () => refuse("KO_START_NEEDS_UPDATE_DRAW", {})],
      ["another knockout refusal", () => refuse("KO_REDRAW_WOULD_CLEAR_SETUP", { stageId: STAGE, attachments: {} })],
    ];
    let checked = 0;
    for (const [why, arm] of cases) {
      arm();
      const actions = driveHook();
      await actions().act("/api/v1/divisions/d1/start", "started");
      expect(actions().error, `${why}: a red line`).toBeTruthy();
      expect(actions().updateDraw, why).toBeNull();
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("W6 the sequence: updateDrawDone clears the refusal and the offer, says so, and re-reads the page; a later unrelated failure offers nothing", async () => {
    refuse("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE });
    const actions = driveHook();
    await actions().act("/api/v1/divisions/d1/start", "started");
    router.refresh.mockClear();
    // The notice the stage card's own Generate answer reads as (I1) leads; what to do next follows.
    actions().updateDrawDone("The bracket was redrawn (the stage card's own notice).");
    expect(actions().error, "the red line goes").toBeNull();
    expect(actions().updateDraw, "and so does the offer").toBeNull();
    expect(actions().notice).toBe(`The bracket was redrawn (the stage card's own notice). ${ES["launch.updateDrawDone"]}`);
    expect(router.refresh).toHaveBeenCalledTimes(1);

    // a second refusal re-offers it; an unrelated failure after that does not keep a stale remedy beside a different red line
    refuse("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE });
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().updateDraw).toEqual({ stageId: STAGE });
    net.reject = () => Promise.reject(new ApiV1Error("division has no stages to start", 422, "SOMETHING_ELSE"));
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().error).toBe("division has no stages to start");
    expect(actions().updateDraw, "the stale remedy is gone").toBeNull();
  });

  it("W6 a failure from ANOTHER board action (not Start) clears the offered Update draw - `fail` owns that, not only `act`", async () => {
    refuse("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE });
    const actions = driveHook();
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().updateDraw, "premise: the offer is up").toEqual({ stageId: STAGE });
    net.reject = () => Promise.reject(new ApiV1Error("moved by someone else", 422, "SOMETHING_ELSE"));
    await actions().togglePin({ id: "f1", division_id: "d1", schedule_locked: false } as unknown as BoardFixture);
    expect(actions().error, "premise: the pin failed with its own red line").toBe("moved by someone else");
    expect(actions().updateDraw, "the Update draw beside Start's old refusal is gone").toBeNull();
  });

  it("W6 M3: updateDrawBusy holds the board's busy flag (every control, Start included) for the length of the inline redraw", async () => {
    refuse("KO_START_NEEDS_UPDATE_DRAW", { stageId: STAGE });
    const actions = driveHook();
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().busy, "premise: idle after the refusal").toBe(false);
    actions().updateDrawBusy(true);
    expect(actions().busy, "held while the inline Update draw is in flight").toBe(true);
    actions().updateDrawBusy(false);
    expect(actions().busy).toBe(false);
  });

  it("W6 wiring: the board draws the action under the red line, from the hook's own offer", () => {
    // `schedule-board.tsx` is far too large to mount without a DOM; the join between the hook's `updateDraw` and the drawn button is read from its source.
    const src = readFileSync(join(process.cwd(), "src/components/v2/schedule-board.tsx"), "utf8");
    const tag = /actions\.error && actions\.updateDraw && \(\s*<UpdateDrawAction([^>]*)\/>/.exec(src)?.[1] ?? "";
    expect(tag, "the action is drawn under the red line, from the hook's own offer").not.toBe("");
    expect(tag).toContain("stageId={actions.updateDraw.stageId}");
    expect(tag).toContain("onBusyChange={actions.updateDrawBusy}");
    expect(tag).toContain("onDone={actions.updateDrawDone}");
    // The browser join is driven by e2e/w6-double-elim-app-a.spec.ts through `board-start-division`.
  });
});
