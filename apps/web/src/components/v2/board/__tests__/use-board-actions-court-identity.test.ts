// P9 pass 4a item 2b. `moveCard` PATCHed `/api/v1/fixtures/{id}` with a
// `court_label` key — PatchFixture (api-v1/schemas/fixtures.ts) is `.strict()`
// and dropped that key from its shape when the cutover landed, so every drag
// 400ed instead of writing. It must key on court_id.
import { describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({
  calls: [] as { url: string; options?: { method?: string; json?: unknown } }[],
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string, options?: { method?: string; json?: unknown }) => {
      net.calls.push({ url, options });
      return Promise.resolve({ conflicts: [] });
    },
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, push: () => undefined }),
}));

import { renderIsland } from "@/components/__tests__/_hook-harness";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import type { BoardDivision, BoardFixture } from "../types";

const DIVISION = { id: "d1", name: "Open", seq: 3 } as unknown as BoardDivision;
const AT = "2026-08-05T12:00:00.000Z";

// Post-cutover shape: a real court_id, frozen null court_label — exactly
// what every fixture placed since the cutover looks like.
const ON_COURT_A = {
  id: "f1",
  division_id: "d1",
  status: "scheduled",
  scheduled_at: AT,
  court_label: null,
  court_id: "crt-a",
  schedule_locked: false,
} as unknown as BoardFixture;

const DIVISIONS = [DIVISION];

function driveHook(fixtures: BoardFixture[]) {
  let latest: BoardActions | null = null;
  renderIsland(() => {
    latest = useBoardActions(DIVISIONS, fixtures, {}, {}, true);
    return null;
  }, {});
  return () => latest as BoardActions;
}

describe("useBoardActions — court identity (P9 pass 4a)", () => {
  it("moveCard sends court_id, never court_label, on a drag", async () => {
    net.calls.length = 0;
    const actions = driveHook([ON_COURT_A]);
    await actions().moveCard("f1", AT, "crt-b");

    const patch = net.calls.find((c) => c.options?.method === "PATCH");
    expect(patch).toBeDefined();
    const json = patch!.options?.json as Record<string, unknown>;
    expect(json).not.toHaveProperty("court_label");
    expect(json.court_id).toBe("crt-b");
  });
});
