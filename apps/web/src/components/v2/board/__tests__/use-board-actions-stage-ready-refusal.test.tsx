// P2 #314: the schedule board's Start (`schedule-board.tsx` -> `actions.act(".../start")` -> `fail()`) refused for a division with no
// stage ("division has no stages to start") or a first stage of fewer than 2 active entrants ("need at least 2 active entrants to
// generate") painted the server's developer English. Now the code / reason is said in the org's language with the next step. Asserted
// in Spanish (the locale bound by replacing `useMsg()`, as use-board-actions-double-elim-refusal does); the expected copy is the
// dictionary's own entry, read here.
import { describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({
  reject: null as null | (() => Promise<never>),
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: () => (net.reject ? net.reject() : Promise.resolve({})),
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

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
import { DIVISION_NO_STAGES, TOO_FEW_ENTRANTS_REASON } from "@/lib/stage-ready-refusal";
import esUi from "@/dictionaries/es/ui.json";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import type { BoardDivision, BoardFixture } from "../types";

const ES = esUi as unknown as Record<string, string>;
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

describe("P2 #314 useBoardActions: Start's stage refusals in the org's language", () => {
  it("no stage yet: the next step, never the server's English", async () => {
    const english = "division has no stages to start";
    net.reject = () => Promise.reject(new ApiV1Error(english, 422, DIVISION_NO_STAGES));
    expect(ES["schedule.error.noStagesToStart"], "premise: the Spanish copy exists").toBeTruthy();
    const actions = driveHook();
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().error).toBe(ES["schedule.error.noStagesToStart"]);
    expect(actions().error).not.toContain(english);
  });

  it("fewer than 2 active entrants: the next step, never the server's English", async () => {
    const english = "need at least 2 active entrants to generate";
    net.reject = () => Promise.reject(new ApiV1Error(english, 422, "STAGE_NOT_READY", { reason: TOO_FEW_ENTRANTS_REASON, entrants: 1 }));
    const actions = driveHook();
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().error).toBe(ES["schedule.error.tooFewEntrants"]);
    expect(actions().error).not.toContain(english);
  });
});
