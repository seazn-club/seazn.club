// BUG 8: the reason an auto run could not happen is rendered beside the Auto-schedule button, announced
// (role="alert") and with a way to the courts; the run's confirm button is a neutral primary, not a red one. Driven
// through the real board with the shared hook harness (no DOM).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import type { BoardDivision, BoardFixture, BoardStage } from "../board/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => undefined, replace: () => undefined, push: () => undefined }),
  usePathname: () => "/o/acme/c/c1/schedule",
  useParams: () => ({ orgSlug: "acme" }),
  useSearchParams: () => new URLSearchParams(""),
}));

vi.mock("@/components/i18n/dict-provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/i18n/dict-provider")>();
  const { plural: pluralRuntime } = await import("@/lib/i18n-runtime");
  const { messages } = await import("@/lib/messages");
  return {
    ...actual,
    useLocale: () => "en" as const,
    usePlural:
      () =>
      (key: string, count: number, vars?: Record<string, string | number>) =>
        pluralRuntime(messages, key, count, "en", vars),
  };
});

vi.mock("@/lib/analytics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/analytics")>()),
  track: vi.fn(),
}));

const net = vi.hoisted(() => ({ auto: null as null | (() => Promise<unknown>) }));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: (url: string) => {
      if (url.endsWith("/schedule/auto")) return net.auto!();
      return Promise.resolve({ conflicts: [], applied: 0, seq: 4 });
    },
  };
});

import { ApiV1Error } from "@/lib/client-v1";
import { ScheduleBoard } from "../schedule-board";
import { AutoIssueNote } from "../board/auto-issue-note";

const DIVISIONS: BoardDivision[] = [
  { id: "d1", name: "Under 12s", slug: "u12", status: "active", seq: 4, schedule_locked: false },
];
const STAGES = [{ id: "s1", division_id: "d1", name: "League", kind: "round_robin", ordinal: 1 }] as unknown as BoardStage[];
const FIXTURES = [
  {
    id: "f1",
    stage_id: "s1",
    division_id: "d1",
    round_no: 1,
    seq_in_round: 1,
    home_entrant_id: "e1",
    away_entrant_id: "e2",
    scheduled_at: null,
    venue: null,
    status: "scheduled",
    schedule_source: "manual",
    schedule_locked: false,
    outcome: null,
  } as unknown as BoardFixture,
];
const SETTINGS = {
  tz: "Europe/London",
  config: {
    startAt: "2026-08-01T09:00:00.000Z",
    endAt: "2026-08-01T18:00:00.000Z",
    matchMinutes: 60,
    gapMinutes: 0,
    courts: [],
    perEntrantMinRest: 0,
    blackouts: [],
    sessionWindows: [],
  },
} as unknown as Parameters<typeof ScheduleBoard>[0]["settings"];

const props = (venueCap: string) =>
  ({
    divisions: DIVISIONS,
    stages: STAGES,
    fixtures: FIXTURES,
    entrantNames: { e1: "Alpha", e2: "Bravo" },
    activeEntrantCounts: { d1: 2 },
    feedLabels: {},
    settings: SETTINGS,
    canEdit: true,
    constraintsAllowed: true,
    competitionStart: "2026-08-01",
    competitionEnd: "2026-08-02",
    officialsWithBlackout: 0,
    venueCap,
  }) as unknown as Parameters<typeof ScheduleBoard>[0];

const store = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) },
  matchMedia: () => ({ matches: false }),
  location: { search: "" },
});

// AutoIssueNote is hookless, so it is called to see what it draws (the harness renders one level deep).
const expandNote = (tree: ReactElement[]): ReactElement[] =>
  tree.flatMap((n) => (n.type === AutoIssueNote ? [n, ...walk(AutoIssueNote(n.props as Parameters<typeof AutoIssueNote>[0]))] : [n]));
const byTestId = (tree: ReactElement[], id: string) => expandNote(tree).find((n) => propsOf(n)["data-testid"] === id);

async function runAuto(island: { tree: () => ReactElement[] }) {
  await (propsOf(byTestId(island.tree(), "schedule-auto")!).onClick as () => void)();
  const dialog = island.tree().find((n) => propsOf(n).testId === "schedule-rebuild")!;
  await (propsOf(dialog).onConfirm as () => Promise<void> | void)();
  await new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  net.auto = () => Promise.resolve({ assignments: [], conflicts: [] });
});

describe("the board shows why an auto run could not happen", () => {
  it("renders nothing of it before a run", () => {
    const island = renderIsland(ScheduleBoard, props("Court"));
    expect(byTestId(island.tree(), "schedule-auto-issue")).toBeUndefined();
  });

  it("beside the button, announced, with a link to the courts, in the sport's word", async () => {
    net.auto = () =>
      Promise.reject(new ApiV1Error("raw server english", 422, "NO_MATCHING_COURT", { requiredTags: [], candidateCount: 0 }));
    const island = renderIsland(ScheduleBoard, props("Pitch"));
    await runAuto(island);

    const tree = island.tree();
    const issue = byTestId(tree, "schedule-auto-issue")!;
    expect(issue).toBeDefined();
    expect(propsOf(issue).role).toBe("alert");
    expect(textOf(issue)).toContain("no pitches to use");
    expect(textOf(issue)).not.toContain("raw server english");
    const link = walk(issue).find((n) => typeof propsOf(n).href === "string")!;
    expect(propsOf(link).href).toBe("/o/acme/directory?tab=venues");
    expect(textOf(link)).toContain("Add pitches");

    // Beside the button, not at the top: it follows the action bar in document order.
    const order = expandNote(tree).map((n) => propsOf(n)["data-testid"]);
    expect(order.indexOf("schedule-auto-issue")).toBeGreaterThan(order.indexOf("schedule-action-bar"));
  });

  it("an empty proposal is announced there too, with no court link", async () => {
    const island = renderIsland(ScheduleBoard, props("Court"));
    await runAuto(island);
    const issue = byTestId(island.tree(), "schedule-auto-issue")!;
    expect(textOf(issue)).toContain("Nothing to schedule for this stage");
    expect(walk(issue).some((n) => typeof propsOf(n).href === "string")).toBe(false);
  });

  it("the run's confirm button is a neutral primary", async () => {
    const island = renderIsland(ScheduleBoard, props("Court"));
    await (propsOf(byTestId(island.tree(), "schedule-auto")!).onClick as () => void)();
    const dialog = island.tree().find((n) => propsOf(n).testId === "schedule-rebuild")!;
    expect(propsOf(dialog).confirmVariant).toBe("primary");
  });
});
