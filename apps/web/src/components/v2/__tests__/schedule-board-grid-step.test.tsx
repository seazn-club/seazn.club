// The board's rows are the ORGANISER'S row size, not the solver's lattice (exact times, Task 6).
//
// This file used to pin the opposite: that the board segmented the day on `gridStepMinutes` (the solver's own `gcd(match, gap)`), so a
// 30/10 board drew 10-minute rows. That tied what the organiser SEES to what the solver SEARCHES, and a hand-set 09:07 could not be drawn
// at 09:07. Rows are now 5, 10, 15 or 30 minutes (15 by default, remembered on the device) and every match is drawn at its real minute
// (`board/minute-layout.ts`), whatever the solver's step is. What stays pinned here is the wiring that only the board can break: what it
// hands `BoardGrid`, that a malformed stored config still draws a grid, and that a fine grid stays readable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import { dayKey } from "@/lib/schedule-board";
import { timeLabel } from "@/lib/day-label";
import type { BoardDivision, BoardFixture, BoardStage } from "../board/types";
import { cardBox, rowPxFor, type RowMinutes } from "../board/minute-layout";

const nav = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn(), search: "" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: nav.refresh, replace: nav.replace, push: nav.push }),
  usePathname: () => "/o/acme/c/champs/d/u12/schedule",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

// `useLocale`/`usePlural` THROW outside a DictProvider and the island harness
// has no provider tree; `useMsg` already falls back to the real English
// catalog, which is the production path. `usePlural` (#pins-ui) mirrors that
// same fallback.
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

vi.mock("@/lib/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/analytics")>();
  return { ...actual, track: vi.fn() };
});

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: () => Promise.resolve({ conflicts: [] }) };
});

import { ScheduleBoard } from "../schedule-board";
import { BoardGrid } from "../board/board-grid";

const dict = en as unknown as Dict;
const MIN = 60_000;
const DAY_ISO = "2026-08-01T12:00:00.000Z";
const DAY = dayKey(DAY_ISO, "UTC");

const DIVISIONS: BoardDivision[] = [
  { id: "d1", name: "Under 12s", slug: "u12", status: "active", seq: 4, schedule_locked: false },
];
const STAGES: BoardStage[] = [
  { id: "s-d1", division_id: "d1", name: "Round robin", kind: "round_robin", ordinal: 1 },
] as unknown as BoardStage[];

const fixture = (id: string, scheduledAt: string | null): BoardFixture =>
  ({
    id,
    stage_id: "s-d1",
    division_id: "d1",
    round_no: 1,
    seq_in_round: 1,
    home_entrant_id: "e1",
    away_entrant_id: "e2",
    scheduled_at: scheduledAt,
    venue: null,
    court_label: "Court 1",
    status: "scheduled",
    schedule_source: "auto",
    schedule_locked: false,
    outcome: null,
  }) as unknown as BoardFixture;

/** The board's own config, built from one pair of numbers. */
function boards(matchMinutes: number, gapMinutes: number) {
  const settings = {
    division_id: "d1",
    tz: "UTC",
    orgTz: "UTC",
    config: {
      startAt: DAY_ISO,
      matchMinutes,
      gapMinutes,
      courts: ["Court 1"],
      perEntrantMinRest: 0,
      blackouts: [],
      sessionWindows: [],
    },
  } as unknown as Parameters<typeof ScheduleBoard>[0]["settings"];
  return { settings };
}

function baseProps(
  settings: Parameters<typeof ScheduleBoard>[0]["settings"],
  fixtureAt: string = DAY_ISO,
): Parameters<typeof ScheduleBoard>[0] {
  return {
    divisions: DIVISIONS,
    stages: STAGES,
    fixtures: [fixture("f1", fixtureAt)],
    entrantNames: { e1: "Alpha", e2: "Bravo" },
    activeEntrantCounts: { d1: 4 },
    feedLabels: {},
    settings,
    canEdit: true,
    constraintsAllowed: true,
    canManage: true,
    aiAllowed: false,
    currency: "usd",
    competitionStart: "2026-08-01",
    competitionEnd: "2026-12-31",
    viewerPlan: "community",
    realtimeCompetitionId: "c1",
  } as Parameters<typeof ScheduleBoard>[0];
}

const localStore = new Map<string, string>();
vi.stubGlobal("window", {
  localStorage: {
    getItem: (k: string) => localStore.get(k) ?? null,
    setItem: (k: string, v: string) => void localStore.set(k, v),
  },
  matchMedia: () => ({ matches: false }),
  get location() {
    return { search: nav.search };
  },
});

const gridOf = (tree: ReactElement[]): ReactElement => {
  const el = tree.find((node) => node.type === BoardGrid);
  if (!el) throw new Error("the board rendered no BoardGrid");
  return el;
};

/** What the BOARD actually handed `BoardGrid` — read off its props, not recomputed here. */
function renderedBoard(matchMinutes: number, gapMinutes: number, fixtureAt: string = DAY_ISO) {
  const { settings } = boards(matchMinutes, gapMinutes);
  const props = propsOf(gridOf(renderIsland(ScheduleBoard, baseProps(settings, fixtureAt)).tree()));
  return {
    rowMinutes: props.rowMinutes as number,
    rows: props.slots as number[],
    matchMinutes: props.matchMinutes as number,
  };
}

beforeEach(() => {
  localStore.clear();
  nav.search = "";
});

describe("the board draws rows of the organiser's size", () => {
  it("draws 15-minute rows by default, spaced exactly 15 minutes apart, whatever the solver's step is", () => {
    // 30/10: the solver's lattice is 10 minutes. The grid is 15.
    const { rowMinutes, rows } = renderedBoard(30, 10);
    expect(rowMinutes).toBe(15);
    expect(rows.length).toBeGreaterThan(2);
    expect(new Set(rows.slice(1).map((t, i) => t - rows[i]!))).toEqual(new Set([15 * MIN]));
  });

  it("hands BoardGrid the match's real duration, not the row size", () => {
    const { matchMinutes, rowMinutes } = renderedBoard(30, 10);
    expect(matchMinutes).toBe(30);
    expect(rowMinutes).toBe(15);
  });

  it("stops the grid at the end of the day for a late match: 23:50 for 20 minutes is drawn up to midnight and no further", () => {
    const { rows, rowMinutes } = renderedBoard(20, 0, "2026-08-01T23:50:00.000Z");
    // The last row ends exactly at the day's end (00:00 the next day, in UTC here), not at the match's own end 00:10.
    expect(rows[rows.length - 1]! + rowMinutes * MIN).toBe(Date.parse("2026-08-02T00:00:00.000Z"));
  });

  it("keeps drawing a board when the stored config holds a malformed number", () => {
    // `matchMinutes` comes out of a JSONB blob. A NaN there once made `daySlots` return zero rows: an empty grid over a scheduled board.
    const { rows, matchMinutes } = renderedBoard(Number.NaN, 10);
    expect(rows.length).toBeGreaterThan(0);
    expect(Number.isFinite(matchMinutes)).toBe(true);
  });
});

describe("the board draws a card at its own stage's match length", () => {
  const FINAL = "s-final";
  const withFinal = (stageMatchMinutes: Record<string, number> | undefined) => {
    const { settings } = boards(10, 0);
    (settings.config as { stageMatchMinutes?: Record<string, number> }).stageMatchMinutes = stageMatchMinutes;
    const props = baseProps(settings);
    props.stages = [...STAGES, { id: FINAL, division_id: "d1", name: "Final", kind: "knockout", ordinal: 2 } as unknown as BoardStage];
    props.fixtures = [fixture("f-group", DAY_ISO), { ...fixture("f-final", DAY_ISO), stage_id: FINAL, court_label: "Court 2" }];
    return propsOf(gridOf(renderIsland(ScheduleBoard, props).tree()));
  };
  /** The card's height as the grid would draw it: the board's own `lengthOf` through the grid's own `cardBox`. */
  const heightOf = (grid: Record<string, unknown>, id: string): number => {
    const slots = grid.slots as number[];
    const rowMinutes = grid.rowMinutes as RowMinutes;
    const box = cardBox({
      startMs: Date.parse(DAY_ISO),
      matchMinutes: (grid.lengthOf as (id: string) => number)(id),
      gridFromMs: slots[0]!,
      gridToMs: slots[slots.length - 1]! + rowMinutes * MIN,
      rowMinutes,
      rowPx: rowPxFor(rowMinutes),
    });
    return box!.heightPx;
  };

  it("draws the stage with 20 minutes twice as tall as the stage on the division's 10", () => {
    const grid = withFinal({ [FINAL]: 20 });
    expect(heightOf(grid, "f-final")).toBeCloseTo(2 * heightOf(grid, "f-group"), 6);
  });

  it("draws both at the division's length when no stage has one of its own", () => {
    const grid = withFinal(undefined);
    expect(heightOf(grid, "f-final")).toBeCloseTo(heightOf(grid, "f-group"), 6);
    expect(heightOf(grid, "f-group")).toBeGreaterThan(0);
  });
});

describe("BoardGrid stays readable as the rows get finer", () => {
  const render = (rowMinutes: 5 | 10 | 15 | 30, rows: number, fixtures: BoardFixture[] = []) =>
    renderToStaticMarkup(
      <DictProvider dict={dict} locale="en">
        <BoardGrid
          day={DAY}
          tz="UTC"
          slots={Array.from({ length: rows }, (_, i) => Date.parse(DAY_ISO) + i * rowMinutes * MIN)}
          rowMinutes={rowMinutes}
          courts={["Court 1"]}
          fixtures={fixtures}
          divisionNames={{ d1: "Under 12s" }}
          entrantNames={{ e1: "Alpha", e2: "Bravo" }}
          feedLabels={{}}
          fixtureTitles={{}}
          roundCodes={new Map()}
          conflictsByFixture={{}}
          canEdit
          multi={false}
          pickedId={null}
          onPick={() => {}}
          onPlace={() => {}}
          onDropCard={() => {}}
          onTogglePin={() => {}}
          venueCap="Court"
          highlightId={null}
        />
      </DictProvider>,
    );

  it("gives a finer row a shorter height, and a coarser one a taller one", () => {
    // Each row's height is set inline (the card geometry is arithmetic on it), one figure per row size.
    const heightOf = (html: string) => Number(/data-slot="[^"]+" style="height:(\d+)px"/.exec(html)?.[1]);
    const heights = ([5, 10, 15, 30] as const).map((r) => heightOf(render(r, 6)));
    expect(heights.every((h) => Number.isFinite(h) && h >= 24)).toBe(true); // never under the 24px target floor
    expect([...heights].sort((a, b) => a - b)).toEqual(heights); // finer is never taller
    expect(new Set(heights).size).toBe(4);
  });

  it("bounds the grid's height and pins the header inside it", () => {
    // 14 hours of 5-minute rows is 168 rows. Unbounded, the page itself grows and the court headers scroll off the top, which is the
    // one thing a courts x time grid cannot afford.
    const fine = render(5, 36);
    expect(fine).toContain("overflow-y-auto");
    expect(fine).toContain("max-h-[70vh]");
    expect(fine).toContain("sticky top-0");
  });

  it("mutes the between-times but never a row holding a match", () => {
    // At 10-minute rows every row carries a label, which buries the anchors, so the off-half-hour ones recede. The row an organiser is
    // actually reading a card against must not be one of them.
    const at = Date.parse(DAY_ISO) + 10 * MIN;
    const fine = render(10, 12, [fixture("f9", new Date(at).toISOString())]);
    // The occupied row is dark despite being 10 minutes past the hour...
    expect(fine).toMatch(new RegExp(`text-slate-500">${timeLabel(at, "UTC")}`));
    // ...while its empty neighbour, equally off the half-hour, is muted.
    expect(fine).toMatch(new RegExp(`text-slate-300">${timeLabel(at + 10 * MIN, "UTC")}`));
    // And the anchor itself is always dark.
    expect(fine).toMatch(new RegExp(`text-slate-500">${timeLabel(Date.parse(DAY_ISO), "UTC")}`));
  });
});
