// W6 double elimination, app PR A, Task 11 fix round 1 (review I-1): Start (the launch card's confirm) says a double elimination's
// DE_TOO_FEW_ENTRANTS in the reader's language, from the family's own table, never the server's English sentence. The door
// (`launch-actions.tsx`) used to fall through to `err.message` for every code outside the Swiss, knockout and round-robin tables.
//
// Asserted in Spanish: the English dictionary sentence equals the server's message, so only a non-English locale tells the localised path
// from the raw one. The locale is bound by replacing `useMsg()` / `useLocaleOrDefault()`, the technique use-board-actions-swiss-refusal uses.
// Expected copy is the dictionary's own entry, read here, never the component's output. Pattern: launch-actions-rr-refusal.test.tsx.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/acme/c/champs/d/u12",
}));

const refusal = vi.hoisted(() => ({
  code: "DE_TOO_FEW_ENTRANTS",
  extra: { entrants: 1, stage_id: "s1" } as Record<string, unknown>,
  message: "A double elimination needs at least 2 entrants.",
}));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: () => Promise.reject(new actual.ApiV1Error(refusal.message, 422, refusal.code, refusal.extra)),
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
import { LaunchActions } from "../launch-actions";
import { StartConfirmDialog } from "../start-confirm-dialog";

const ES = esUi as unknown as Record<string, string>;
const EN = enUi as unknown as Record<string, string>;
const KEY = "doubleElim.refusal.DE_TOO_FEW_ENTRANTS";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const props = (): Parameters<typeof LaunchActions>[0] => ({
  divisionId: "d1",
  orgSlug: "acme",
  compSlug: "champs",
  divSlug: "u12",
  status: "scheduled",
  canEdit: true,
  fixtures: [],
  // P1 G3 (#169): Start is offered once a match exists, so the refusal is met on a drawn division.
  fixturesExist: true,
  entrantNames: {},
  stages: [{ kind: "double_elim", progression: null, config: {} }],
  competitionStatus: "published",
  competitionVisibility: "public",
  viewerPlan: "community",
  activeEntrants: 1,
} as never);

async function startAndRead(): Promise<string> {
  const island = renderIsland(LaunchActions, props());
  const button = island.tree().find((n) => propsOf(n)["data-testid"] === "launch-start-division") as ReactElement;
  await (propsOf(button).onClick as () => void)();
  await flush();
  const dialog = island.tree().find((n) => n.type === StartConfirmDialog) as ReactElement;
  (propsOf(dialog) as { onConfirm: () => void }).onConfirm();
  await flush();
  await flush();
  return island.tree().map((n) => textOf(n)).join(" ");
}

describe("W6 Start says a double elimination needs 2 entrants in the reader's language", () => {
  it("W6 DE_TOO_FEW_ENTRANTS renders the Spanish sentence, never the server's English", async () => {
    expect(ES[KEY], "premise: the Spanish copy exists").toBeTruthy();
    expect(ES[KEY], "premise: it is not the English").not.toBe(EN[KEY]);
    const text = await startAndRead();
    expect(text).toContain(ES[KEY]);
    expect(text).not.toContain(refusal.message);
  });

  it("W6 a code outside this family keeps the server's sentence (the branch is the table's alone)", async () => {
    refusal.code = "SOMETHING_ELSE";
    refusal.extra = {};
    refusal.message = "SERVER ENGLISH";
    const text = await startAndRead();
    expect(text).toContain("SERVER ENGLISH");
    expect(text).not.toContain(ES[KEY]);
  });
});
