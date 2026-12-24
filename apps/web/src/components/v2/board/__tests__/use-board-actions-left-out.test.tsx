// An auto run says why it left a match out: the proposal's own conflicts on the matches it does not list.
// Apply never sees those rows, and the check that follows a refresh does not repeat them, so the run's own
// message is where they are read. Driven through the real hook (vitest here has no DOM).
import { beforeEach, describe, expect, it, vi } from "vitest";

const net = vi.hoisted(() => ({
  applied: 0,
  autoQueue: [] as Record<string, unknown>[],
  applyQueue: [] as (() => Promise<unknown>)[],
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string) => {
      if (url.endsWith("/schedule/auto")) return Promise.resolve(net.autoQueue.shift());
      if (url.endsWith("/schedule/apply")) {
        net.applied++;
        return net.applyQueue.shift()!();
      }
      return Promise.resolve({ conflicts: [] });
    },
  };
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));

import { renderIsland } from "@/components/__tests__/_hook-harness";
import { ApiV1Error } from "@/lib/client-v1";
import { useBoardActions, type BoardActions } from "../use-board-actions";
import type { BoardDivision, BoardFixture } from "../types";

const DIVISIONS = [{ id: "d1", name: "Open", seq: 3 } as unknown as BoardDivision];
const PLAYED = {
  id: "played",
  division_id: "d1",
  status: "decided",
  scheduled_at: "2026-08-05T10:00:00.000Z",
  court_id: "c1",
  schedule_locked: false,
  home_entrant_id: "e1",
  away_entrant_id: "e2",
} as unknown as BoardFixture;
// A match locked at the start of the day: the later round the earlier ones cannot fit before (Task 23).
const LOCKED = {
  id: "locked",
  division_id: "d1",
  status: "scheduled",
  scheduled_at: "2026-08-06T09:00:00.000Z",
  court_id: "c1",
  schedule_locked: true,
  home_entrant_id: "e3",
  away_entrant_id: "e4",
} as unknown as BoardFixture;
// A second match locked later the same day: it stays where it is too, whichever of the two the run names.
const LOCKED_TOO = {
  ...LOCKED,
  id: "locked-too",
  scheduled_at: "2026-08-06T09:30:00.000Z",
  home_entrant_id: "e5",
  away_entrant_id: "e6",
} as unknown as BoardFixture;
const FIXTURES = [PLAYED, LOCKED, LOCKED_TOO];
const NAMES = { e1: "Alpha", e2: "Bravo", e3: "Charlie", e4: "Delta", e5: "Echo", e6: "Foxtrot" };
const LABELS = {};

function driveHook(tz = "UTC") {
  let latest: BoardActions | null = null;
  renderIsland(() => {
    latest = useBoardActions(DIVISIONS, FIXTURES, NAMES, LABELS, true, null, tz);
    return null;
  }, {});
  return () => latest as BoardActions;
}

const row = (id: string) => ({ fixture_id: id, scheduled_at: "2026-08-06T10:00:00.000Z", court_id: "c1" });
const proposal = (listed: string[], conflicts: unknown[]) => ({ assignments: listed.map(row), conflicts });
const applied = (n: number) => () => Promise.resolve({ applied: n, conflicts: [], seq: 4 });

const outOfOrder = (fixtureId: string) => ({
  fixture_id: fixtureId,
  code: "warn.order",
  blocking: true,
  details: { kind: "round_order_same_day", round_no: 2, other_round_no: 1, day: "2026-08-05", other_fixture_id: "played" },
});
// The reader's short date (English: day before month), and a full stop: one reason is one sentence (owner, 2026-12-22).
const ORDER_SENTENCE = "Round 2 starts before round 1 on Wed 5 Aug (with Alpha vs Bravo).";
// What the run says of a match left out behind a locked later round: the engine's own `no_slot_round_barrier`, and the app's
// word that the match it names is locked, and when.
const behindLock = (fixtureId: string, round: number, lockedAt = "2026-08-06T09:00:00.000Z") => ({
  fixture_id: fixtureId,
  code: "warn.no_slot",
  blocking: false,
  details: { kind: "no_slot_round_barrier", round_no: round, other_round_no: 3, other_fixture_id: "locked" },
  blocked_by_lock: { fixture_id: "locked", scheduled_at: lockedAt },
});
const clash = (fixtureId: string) => ({ fixture_id: fixtureId, code: "conflict.court", blocking: true });

beforeEach(() => {
  net.applied = 0;
  net.autoQueue = [];
  net.applyQueue = [];
});

describe("autoRun says why matches were left out", () => {
  it("a proposal that places nothing gives its reasons, not 'nothing to schedule'", async () => {
    net.autoQueue = [proposal([], [outOfOrder("f1"), outOfOrder("f2")])];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    // Said beside the button (BUG 8), not on the board's top error line.
    expect(actions().autoIssue).toEqual({ kind: "empty", text: `2 matches were left out of this run. ${ORDER_SENTENCE}` });
    expect(actions().error).toBeNull();
    expect(actions().notice).toBeNull();
    expect(net.applied).toBe(0);
  });

  it("matches left out behind a locked match say which one is locked and when, once, and do not count that match", async () => {
    // The run lists no row for the locked match (it stays where it is) but has conflicts of its own on it.
    net.autoQueue = [proposal(["f9"], [behindLock("f1", 1), behindLock("f2", 2), clash("locked")])];
    net.applyQueue = [applied(1)];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().error).toBe(
      "2 matches were left out of this run. Charlie vs Delta is locked on Thu 6 Aug at 09:00, and the rounds have to be played in order, so the earlier rounds cannot all fit. Unlock it, or move it, then press Auto-schedule again.",
    );
  });

  it("with two locked matches, the one the run does not name is not counted among those left out either", async () => {
    net.autoQueue = [proposal(["f9"], [behindLock("f1", 1), behindLock("f2", 2), clash("locked"), clash("locked-too")])];
    net.applyQueue = [applied(1)];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().error).toBe(
      "2 matches were left out of this run. Charlie vs Delta is locked on Thu 6 Aug at 09:00, and the rounds have to be played in order, so the earlier rounds cannot all fit. Unlock it, or move it, then press Auto-schedule again.",
    );
  });

  it("says the locked match's day and time in the organisation's zone", async () => {
    // 22:00 UTC on Thursday is 03:30 on Friday in Kolkata (+05:30): both the day and the time must move.
    net.autoQueue = [proposal(["f9"], [behindLock("f1", 1, "2026-08-06T22:00:00.000Z")])];
    net.applyQueue = [applied(1)];
    const actions = driveHook("Asia/Kolkata");
    await actions().autoRun("s1", "d1", false);
    expect(actions().error).toBe(
      "1 match was left out of this run. Charlie vs Delta is locked on Fri 7 Aug at 03:30, and the rounds have to be played in order, so the earlier rounds cannot all fit. Unlock it, or move it, then press Auto-schedule again.",
    );
  });

  it("with nothing left out and nothing to place, it still says there is nothing to schedule", async () => {
    net.autoQueue = [proposal([], [])];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    const { default: en } = await import("@/dictionaries/en/ui.json");
    expect(actions().autoIssue).toEqual({ kind: "empty", text: (en as Record<string, string>)["board.action.nothingStage"] });
    expect(actions().notice).toBeNull();
    expect(actions().error).toBeNull();
  });

  // A held-only proposal applies and moves nothing; a partial one moves some. Both left matches out.
  it.each([0, 5])("a proposal that places only some (apply moved %i) reports the others beside the count", async (n) => {
    net.autoQueue = [proposal(["held"], [outOfOrder("f1"), clash("held")])];
    net.applyQueue = [applied(n)];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().notice).toBe(`Placed ${n} fixtures.`);
    // The listed row's own warning is not a left-out match.
    expect(actions().error).toBe(`1 match was left out of this run. ${ORDER_SENTENCE}`);
  });

  it.each([
    [1, 1, "Placed 1 fixture — 1 warning."],
    [2, 3, "Placed 2 fixtures — 3 warnings."],
  ])("the notice counts in the singular and the plural: %i placed, %i warnings", async (placed, warnings, said) => {
    net.autoQueue = [proposal(["f1"], [])];
    net.applyQueue = [
      () => Promise.resolve({ applied: placed, conflicts: Array.from({ length: warnings }, () => clash("f1")), seq: 4 }),
    ];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().notice).toBe(said);
  });

  it("a proposal that lists every match it speaks of raises no error", async () => {
    net.autoQueue = [proposal(["f1"], [clash("f1")])];
    net.applyQueue = [applied(1)];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(actions().error).toBeNull();
  });

  it("counts matches rather than refusals, and quotes at most three different reasons, one per line, counting the rest", async () => {
    const codes = ["conflict.court", "warn.rest", "warn.person_overlap", "warn.window", "warn.blackout"];
    net.autoQueue = [
      proposal(
        [],
        codes.flatMap((code) => [
          { fixture_id: code, code, blocking: true },
          { fixture_id: code, code, blocking: true },
        ]),
      ),
    ];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    const { default: en } = await import("@/dictionaries/en/ui.json");
    const said = (code: string) => (en as Record<string, string>)[`board.conflictHelp.${code}`]!;
    expect(codes.slice(0, 4).map(said).every((s) => typeof s === "string" && s.length > 0)).toBe(true);
    expect(actions().autoIssue).toEqual({
      kind: "empty",
      text: ["5 matches were left out of this run:", ...codes.slice(0, 3).map((c) => `• ${said(c)}`), "…and 2 more reasons"].join("\n"),
    });
  });

  it("after a stale apply, reports what the proposal that was applied left out", async () => {
    net.autoQueue = [proposal(["held"], [outOfOrder("f1")]), proposal(["held", "f1"], [])];
    net.applyQueue = [
      () => Promise.reject(new ApiV1Error("stale", 409, "SEQ_CONFLICT", { current_seq: 9 })),
      applied(1),
    ];
    const actions = driveHook();
    await actions().autoRun("s1", "d1", false);
    expect(net.applied).toBe(2);
    expect(actions().error).toBeNull();
  });
});
