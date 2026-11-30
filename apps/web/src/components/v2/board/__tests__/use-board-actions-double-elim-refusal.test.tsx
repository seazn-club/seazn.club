// W6 double elimination, app PR A, Task 11 fix round 1 (review I-1): the schedule board's Start (`schedule-board.tsx` ->
// `actions.act(".../start")` -> `fail()`) refused because a double elimination holds fewer than 2 entrants. The server's sentence is English
// wire text; before the family's branch `fail()`'s generic branch painted it verbatim in every locale. Asserted in Spanish (the English
// dictionary sentence equals the server's message), the locale bound by replacing `useMsg()`, as use-board-actions-swiss-refusal does.
// Expected copy is the dictionary's own entry, read here. Single-sport by nature: the refusal's details are numbers; no sport field reaches
// the board.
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
import { DOUBLE_ELIM_REFUSALS } from "@/lib/double-elim-refusals";
import esUi from "@/dictionaries/es/ui.json";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import type { BoardDivision, BoardFixture } from "../types";

const ES = esUi as unknown as Record<string, string>;

// Stable, module-level references: the hook resets its overrides on a new `fixtures` reference.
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

describe("W6 useBoardActions: the board's Start refused for a double elimination under 2 entrants", () => {
  it("W6 says it in the org's language, never the server's English", async () => {
    const english = DOUBLE_ELIM_REFUSALS.DE_TOO_FEW_ENTRANTS.en;
    net.reject = () => Promise.reject(new ApiV1Error(english, 422, "DE_TOO_FEW_ENTRANTS", { entrants: 1, stage_id: "s1" }));
    expect(ES["doubleElim.refusal.DE_TOO_FEW_ENTRANTS"], "premise: the Spanish copy exists").toBeTruthy();

    const actions = driveHook();
    const refused = await actions().act("/api/v1/divisions/d1/start", "started");

    expect(refused, "a named refusal is not a gate question").toBeNull();
    expect(actions().error).toBe(ES["doubleElim.refusal.DE_TOO_FEW_ENTRANTS"]);
    expect(actions().error).not.toContain(english);
  });

  it("W6 the negative pair: another code keeps the generic branch (its own friendly message)", async () => {
    net.reject = () => Promise.reject(new ApiV1Error("division has no stages to start", 422, "SOMETHING_ELSE"));
    const actions = driveHook();
    await actions().act("/api/v1/divisions/d1/start", "started");
    expect(actions().error).toBe("division has no stages to start");
    expect(actions().error).not.toBe(ES["doubleElim.refusal.DE_TOO_FEW_ENTRANTS"]);
  });
});
