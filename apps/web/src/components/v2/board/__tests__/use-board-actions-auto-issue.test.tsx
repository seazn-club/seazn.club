// BUG 8: an auto run that cannot run says so beside the button. The refusal is kept apart from `error`/`notice` (which
// render at the top of the board) as `autoIssue`, and the next thing the organiser does clears it. Driven through the
// real hook (vitest here has no DOM).
import { beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({
  auto: [] as (() => Promise<unknown>)[],
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string) => {
      if (url.endsWith("/schedule/auto")) return net.auto.shift()!();
      if (url.endsWith("/schedule/apply")) return Promise.resolve({ applied: 1, conflicts: [], seq: 4 });
      return Promise.resolve({ conflicts: [], seq: 4 });
    },
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

import { renderIsland } from "@/components/__tests__/_hook-harness";
import { ApiV1Error } from "@/lib/client-v1";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import type { BoardDivision, BoardFixture } from "../types";

const DIVISIONS = [{ id: "d1", name: "Open", seq: 3 } as unknown as BoardDivision];
const FIXTURES = [
  {
    id: "f1",
    division_id: "d1",
    status: "scheduled",
    scheduled_at: "2026-08-05T10:00:00.000Z",
    court_id: "c1",
    schedule_locked: false,
    home_entrant_id: "e1",
    away_entrant_id: "e2",
  } as unknown as BoardFixture,
];
const NAMES = { e1: "Alpha", e2: "Bravo" };
const LABELS = {};

function driveHook() {
  let latest: BoardActions | null = null;
  renderIsland(() => {
    latest = useBoardActions(DIVISIONS, FIXTURES, NAMES, LABELS, true);
    return null;
  }, {});
  return () => latest as BoardActions;
}

const refusal = (extra: Record<string, unknown>) => () =>
  Promise.reject(new ApiV1Error("No configured court matches the required tags", 422, "NO_MATCHING_COURT", extra));
const places = () =>
  Promise.resolve({ assignments: [{ fixture_id: "f1", scheduled_at: "2026-08-06T10:00:00.000Z", court_id: "c1" }], conflicts: [] });
const nothing = () => Promise.resolve({ assignments: [], conflicts: [] });

beforeEach(() => {
  net.auto = [];
});

describe("autoRun reports a run that cannot happen as autoIssue", () => {
  it.each([
    ["no court", { requiredTags: [], candidateCount: 0 }, "noCourts"],
    ["tags", { requiredTags: ["clay"], candidateCount: 0 }, "courtTags"],
    ["a round's tags", { requiredTags: [], candidateCount: 0, fixtureId: "f1" }, "roundCourtTags"],
    ["closed courts", { candidateCount: 0, from: "2030-08-01", to: "2030-08-01" }, "courtsClosed"],
  ])("NO_MATCHING_COURT (%s)", async (_n, extra, kind) => {
    net.auto = [refusal(extra)];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue?.kind).toBe(kind);
    // The server's English sentence reaches neither line.
    expect(actions().error).toBeNull();
    expect(actions().notice).toBeNull();
  });

  it("any other refusal stays on the error line and is not an autoIssue", async () => {
    net.auto = [() => Promise.reject(new ApiV1Error("Something else is wrong", 422, "CAPACITY_IMPOSSIBLE", {}))];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue).toBeNull();
    expect(actions().error).not.toBeNull();
  });

  it("an empty proposal with nothing left out says there is nothing to schedule", async () => {
    net.auto = [nothing];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue).toEqual({ kind: "empty", text: expect.stringContaining("Generate fixtures") });
    expect(actions().error).toBeNull();
    expect(actions().notice).toBeNull();
  });

  it("a run that places something raises no autoIssue", async () => {
    net.auto = [places];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue).toBeNull();
    expect(actions().notice).toBe("Placed 1 fixture(s).");
  });

  it("a second run that succeeds clears the first run's issue", async () => {
    net.auto = [refusal({ requiredTags: [], candidateCount: 0 }), places];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue?.kind).toBe("noCourts");
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue).toBeNull();
  });

  it("another board action clears it too", async () => {
    net.auto = [refusal({ requiredTags: [], candidateCount: 0 })];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().autoIssue).not.toBeNull();
    await actions().moveCard("f1", "2026-08-05T12:00:00.000Z", "c1");
    expect(actions().autoIssue).toBeNull();
  });
});
