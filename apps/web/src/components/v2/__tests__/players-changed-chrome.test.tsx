// W7a app PR B, fix round 4 (item 7): the two screens around the pad, the phone's (DeviceScorePad) and the organiser's (FixtureConsole). Each writes on its
// own (Start, Void last entry), so each says which two entrants it shows; a refusal for other players, or a re-read that names others, goes to the gate
// (players-changed-gate.test.tsx), which loads the new names. Void stands for "anything but a Start": it is the write both screens own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { DeviceScorePad } from "@/components/v2/device-score-pad";
import { FixtureConsole, type SideInfo, type SportInfo } from "@/components/v2/fixture-console";
import { ScorePad } from "@/components/v2/scorepad/registry";
import { ActivityPanel } from "@/components/v2/scorepad/v3/activity";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";

const seam = vi.hoisted(() => ({
  posts: [] as Record<string, unknown>[],
  reports: [] as { lost: boolean; unsaved?: boolean; gone?: boolean }[],
  /** The code every POST, and every GET, is refused with; null answers it. */
  refusePost: null as string | null,
  refuseGet: null as string | null,
  httpStatus: 409,
  /** Who `/state` says plays now; null is an older server, which names nobody. */
  now: null as { home: string | null; away: string | null } | null,
  status: "in_play",
}));
const report = vi.hoisted(() => (what: (typeof seam.reports)[number]) => void seam.reports.push(what));
vi.mock("@/components/v2/players-changed-gate", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/v2/players-changed-gate")>()),
  useReportPlayersChanged: () => report,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn((url: string, options?: { method?: string; json?: unknown }) => {
      const refused = options?.method === "POST" ? seam.refusePost : seam.refuseGet;
      if (options?.method === "POST") seam.posts.push(options.json as Record<string, unknown>);
      if (refused !== null) return Promise.reject(new actual.ApiV1Error("SERVER ENGLISH", seam.httpStatus, refused, {}));
      if (options?.method === "POST") return Promise.resolve({});
      if (url.includes("/events")) return Promise.resolve([SEEDED]);
      return Promise.resolve({
        status: seam.status, last_seq: 1, summary: null, state: {}, outcome: null,
        ...(seam.now === null ? {} : { home_entrant_id: seam.now.home, away_entrant_id: seam.now.away }),
      });
    }),
  };
});

const CODE = "FIXTURE_PLAYERS_CHANGED";
const SEEDED = { id: "ev-1", seq: 1, type: "core.note", payload: { text: "a" }, recorded_at: "2026-12-07T10:00:00.000Z", recorded_by: null, voids_event_id: null, device_link_id: "link-1" };
const sport: SportInfo = { key: "generic", config: {}, scorerLabel: "Scorer", positionGroups: [], roles: [], lineupSize: 0, benchMax: 0 };
const side = (id: string): SideInfo => ({ id, name: id, members: [], lineup: [] });
const state = { status: "in_play", last_seq: 1, summary: null, state: {}, outcome: null };
const pad = {
  moduleVersion: "1.0.0", resolvedConfig: {}, initialEvents: [], entitlements: {}, stageKind: null, band: 0 as const,
  identity: { recordedBy: null, deviceLinkId: "link-1" },
};

type Over = { home?: SideInfo | null; away?: SideInfo | null; initialState?: typeof state; initialEvents?: (typeof SEEDED)[] };
const SCREENS = {
  phone: (o: Over = {}) =>
    renderIsland(DeviceScorePad, {
      token: "dl_test", deviceLinkId: "link-1", sport, home: side("h"), away: side("a"), initialState: state, initialEvents: [SEEDED], rulesVersion: 0,
      fixture: { id: "f1", round_no: 1, venue: null, court_label: null, competition_name: "Cup", division_name: "Open" },
      scorePadV2: pad, ...o,
    }),
  console: (o: Over = {}) =>
    renderIsland(FixtureConsole, {
      fixture: { id: "f1", status: "in_play", scheduled_at: null, venue_name: null, court_name: null, round_no: 1 },
      sport, home: side("h"), away: side("a"), initialState: state, initialEvents: [SEEDED], canEdit: true, canOrganise: true, stageKind: null,
      scorePadV2: pad, viewerPlan: "community" as const, ...o,
    }),
};
type Island = { tree: () => ReactElement[] };

/** "Void last entry": the one titled button, in the phone's own markup and in the console's activity footer. */
async function voidLast(island: Island) {
  const tree = island.tree();
  const panel = tree.find((e) => e.type === ActivityPanel);
  const all = [...tree, ...(panel ? walk(propsOf(panel).footer as ReactElement) : [])];
  const button = all.find((e) => e.type === "button" && propsOf(e).title !== undefined);
  if (!button) throw new Error("Void last entry not found");
  (propsOf(button).onClick as () => void)();
  await vi.advanceTimersByTimeAsync(1000);
}
/** A match not started: the screen's own Start. */
async function start(mount: (o: Over) => Island) {
  const island = mount({ initialState: { ...state, status: "scheduled", last_seq: 0 }, initialEvents: [] });
  const button = island.tree().find((e) => propsOf(e)["data-testid"] === "score-start-match");
  if (!button) throw new Error("Start match not found");
  (propsOf(button).onClick as () => void)();
  await vi.advanceTimersByTimeAsync(1000);
}
/** The pad under the screen reports a change, which is what makes the screen read the match again. */
async function reread(island: Island) {
  (propsOf(island.tree().find((e) => e.type === ScorePad)!).onEvents as (e: unknown[]) => void)([]);
  await vi.advanceTimersByTimeAsync(1000);
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(seam, { posts: [], reports: [], refusePost: null, refuseGet: null, httpStatus: 409, now: null, status: "in_play" });
});
afterEach(() => void vi.useRealTimers());

describe.each(Object.keys(SCREENS) as (keyof typeof SCREENS)[])("the %s", (which) => {
  const mount = SCREENS[which];

  it("says which two it shows with every write of its own", async () => {
    await voidLast(mount());
    await start(mount);
    const shown = { home: "h", away: "a" };
    expect(seam.posts.map((p) => [p.type, p.sides])).toEqual([["core.void", shown], ["core.start", shown]]);
    expect(seam.reports).toEqual([]);
  });

  it("a Start refused for other players lost nothing: it is pressed again under the new names", async () => {
    seam.refusePost = CODE;
    await start(mount);
    expect([seam.posts.length, seam.reports]).toEqual([1, [{ lost: false }]]);
  });

  it("a void refused for other players is reported as not saved, with no score to enter again, and is not sent again", async () => {
    seam.refusePost = CODE;
    await voidLast(mount());
    expect([seam.posts.length, seam.reports]).toEqual([1, [{ lost: false, unsaved: true }]]);
  });

  it("another refusal reports nothing", async () => {
    seam.refusePost = "SEQ_CONFLICT";
    await voidLast(mount());
    expect([seam.posts.length > 0, seam.reports]).toEqual([true, []]);
  });

  it("a re-read that names others is reported, in either seat or the same two swapped; the same two, or an older server's answer, is not", async () => {
    const told: [string, number][] = [];
    for (const [name, now] of [
      ["home", { home: "x", away: "a" }], ["away", { home: "h", away: "x" }], ["swapped", { home: "a", away: "h" }], ["emptied", { home: "h", away: null }],
      ["same", { home: "h", away: "a" }], ["older server", null],
    ] as const) {
      seam.reports.length = 0;
      seam.now = now;
      await reread(mount());
      expect(seam.reports.every((r) => !r.lost), name).toBe(true);
      told.push([name, Math.min(seam.reports.length, 1)]);
    }
    expect(told).toEqual([["home", 1], ["away", 1], ["swapped", 1], ["emptied", 1], ["same", 0], ["older server", 0]]);
  });
});

describe("the phone on a mexicano match a redraw took away", () => {
  it("is told by the refusal of its own re-read, and stays a working screen", async () => {
    seam.refuseGet = CODE;
    const island = SCREENS.phone();
    await reread(island);
    expect(seam.reports).toEqual([{ lost: false }]);
    expect(island.tree().some((e) => e.type === ScorePad), "not the dead-link screen").toBe(true);
  });
});

describe("the console on a mexicano match a redraw took away, or whose round was undone", () => {
  beforeEach(() => Object.assign(seam, { httpStatus: 404 }));

  it("its own re-read asks for what has replaced the match", async () => {
    seam.refuseGet = "NOT_FOUND";
    await reread(SCREENS.console());
    expect(seam.reports).toEqual([{ lost: false, gone: true }]);
  });

  it("so does its own write, with what the write was", async () => {
    seam.refusePost = "NOT_FOUND";
    await start(SCREENS.console);
    await voidLast(SCREENS.console());
    expect([seam.posts.length, seam.reports]).toEqual([2, [{ lost: false, gone: true }, { lost: false, unsaved: true, gone: true }]]);
  });

  it("a read that failed another way asks for nothing", async () => {
    Object.assign(seam, { refuseGet: "INTERNAL", httpStatus: 500 });
    await reread(SCREENS.console());
    expect(seam.reports).toEqual([]);
  });
});

describe("a match with a seat not filled yet", () => {
  it("the console's write names no sides; the phone offers none", async () => {
    await voidLast(SCREENS.console({ away: null }));
    expect([seam.posts.length, seam.posts[0]!.sides]).toEqual([1, undefined]);
    await expect(voidLast(SCREENS.phone({ away: null }))).rejects.toThrow("Void last entry not found");
  });
});
