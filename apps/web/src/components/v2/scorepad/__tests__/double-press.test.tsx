// One accidental double press recorded two scores: the guard judged a press by when the page got round to it, not by when it was made, so a
// page busy for 250 ms between the two let the second through, and two deliberate presses handled together counted as one. Controlled clocks
// throughout, and a stand-in for the browser that does what one does with a press: the pointer comes up, then the click runs its
// handler with `window.event` set, each event stamped on the `performance.now()` clock however late it is handled.
//
// Single sport (generic, and football's tiles for the whole pad): the guard compares two entries and their times, and never reads the sport.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement, ReactNode } from "react";
import type { EventEnvelope } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../module-client";
import { HOLD_MS } from "../queue";
import type { QueueStore } from "../queue-store";
import { lineupPairFrom } from "../registry";
import { deviceLinkTransport } from "../transport";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";
import { PadHostV3, type PadHostV3Props } from "../v3/pad-host";
import { resolvePad } from "../v3/registry";
import { TileGrid, type TileGridProps } from "../v3/tile-grid";
import { footballCfg } from "../v3/__tests__/_football-fold";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: (status: (s: string) => void) => (status("SUBSCRIBED"), channel), unsubscribe: () => {} };
      return channel;
    },
  }),
}));
// The real fold, answered with the same object for the same events (players-changed-host.test.tsx says why).
vi.mock("../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../module-client")>();
  const seen = new Map<string, ReturnType<typeof actual.foldClientFacts>>();
  return {
    ...actual,
    foldClientFacts: (...args: Parameters<typeof actual.foldClientFacts>) => {
      const key = JSON.stringify([(args[0] as { key?: string }).key, args[1], args[2], args[3]]);
      if (!seen.has(key)) seen.set(key, actual.foldClientFacts(...args));
      return seen.get(key)!;
    },
  };
});

const en = (key: MessageKey, params?: Record<string, string | number>) => tRuntime(messages, key, params);
const HOME = "11111111-1111-4111-8111-111111111111";
const AWAY = "22222222-2222-4222-8222-222222222222";
const side = (id: string): SideInfo => ({ id, name: id === HOME ? "Riverside" : "Summit", members: [], lineup: [] });
const START: EventEnvelope = { id: "e-1", fixtureId: "fx-1", seq: 1, type: "core.start", payload: {}, recordedAt: "2026-12-23T10:00:00.000Z", recordedBy: null };

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const now = () => performance.now();

type Fire = { stamp?: number; detail?: number };
/** The page. `press` is a whole finger or mouse press made at `madeAt` and handled now, `finger` its first half, `click` its second. */
function browser() {
  const page = Object.assign(new EventTarget(), { event: undefined as Event | undefined });
  vi.stubGlobal("window", page);
  const fire = (type: string, { stamp = now(), detail = 0 }: Fire, handler: () => void = () => {}) => {
    const event = new Event(type);
    Object.defineProperties(event, { timeStamp: { value: stamp }, detail: { value: detail } });
    page.event = event;
    try {
      page.dispatchEvent(event);
      handler();
    } finally {
      page.event = undefined;
    }
  };
  return {
    press(madeAt: number, handler: () => void, clickStamp = madeAt) {
      fire("pointerup", { stamp: madeAt });
      fire("click", { stamp: clickStamp, detail: 1 }, handler);
    },
    finger: (madeAt: number) => fire("pointerup", { stamp: madeAt }),
    click: (handler: () => void, opts: Fire = {}) => fire("click", opts, handler),
  };
}

let n = 0;
const undo: (() => void)[] = [];
let page: ReturnType<typeof browser>;
beforeEach(async () => {
  vi.useFakeTimers();
  page = browser();
  await pass(10_000); // a page that has been open for a while, so no press falls at the clock's zero
});
afterEach(() => {
  for (const f of undo.splice(0)) f();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === "POST") throw new TypeError("offline"); // every entry stays in the queue, so what was recorded can be counted
  const data = String(input).endsWith("/state") ? { status: "in_play", last_seq: 1, state: null, summary: null, outcome: null } : [];
  return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
}) as typeof fetch;

/** The pipeline alone, on the generic module. */
async function mountPipeline() {
  const generic = resolveModuleClient("generic", builtinModules.find((m) => m.key === "generic")!.version);
  let latest!: UsePadPipelineResult;
  const params: UsePadPipelineParams = {
    fixtureId: "fx-1",
    module: generic,
    cfg: generic.configSchema.parse({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false }),
    lineups: lineupPairFrom(side(HOME), side(AWAY)),
    identity: { recordedBy: null, deviceLinkId: "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn }),
    auth: { kind: "device_link", token: "dl_secret" },
    streamFetchFn: (async () => new Response(JSON.stringify({ ok: true, data: { token: "t", channel: "c" } }))) as unknown as typeof fetch,
    streamConnector: { connect: (p) => (p.onStatus(true), { unsubscribe() {} }) },
    initialEvents: [START, { ...START, id: "e-2", seq: 2, type: "generic.score", payload: { by: HOME, points: 5 } }],
    queueDbName: `double-press-${++n}`,
  };
  const island = renderIsland((p: { p: UsePadPipelineParams }) => ((latest = usePadPipeline(p.p)), null), { p: params });
  undo.push(() => island.unmount());
  await pass(0);
  const score = (points = 1) => ({ by: HOME, points });
  return {
    scores: () => latest.events.filter((e) => e.type === "generic.score").length - 1, // less the one it opened with
    refusal: () => latest.lastRejection?.code ?? null,
    by: {
      submit: (points?: number) => void latest.submit("generic.score", score(points)),
      submitHeld: (points?: number) => void latest.submitHeld("generic.score", score(points), HOLD_MS, () => {}),
      submitCorrection: (points?: number) => void latest.submitCorrection("generic.score", score(points), "e-2", HOLD_MS, () => {}),
    },
  };
}

describe.each(["submit", "submitHeld", "submitCorrection"] as const)("a press is judged by when it was made: %s", (door) => {
  it("a double press whose second half is handled 400 ms late is one entry, and says so", async () => {
    const pad = await mountPipeline();
    const first = now();
    page.press(first, pad.by[door]);
    await pass(400); // the page is busy; the second press was made 80 ms after the first
    page.press(first + 80, pad.by[door]);
    expect([pad.scores(), pad.refusal()]).toEqual([1, "DOUBLE_SUBMIT"]);
  });

  it("two deliberate presses 400 ms apart, handled in the same moment, are two entries", async () => {
    const pad = await mountPipeline();
    const first = now();
    await pass(900);
    page.press(first, pad.by[door]);
    page.press(first + 400, pad.by[door]);
    expect([pad.scores(), pad.refusal()]).toEqual([2, null]);
  });

  it("a normal double press is one entry, and two different entries close together are both recorded", async () => {
    const pad = await mountPipeline();
    page.press(now(), pad.by[door]);
    await pass(80);
    page.press(now(), pad.by[door]);
    expect([pad.scores(), pad.refusal()]).toEqual([1, "DOUBLE_SUBMIT"]);
    page.press(now(), () => pad.by[door](2));
    expect([pad.scores(), pad.refusal()]).toEqual([2, null]);
  });
});

describe("the clock a press is judged on", () => {
  it("an entry with no press behind it is judged by when it is made, never by an earlier press", async () => {
    const pad = await mountPipeline();
    page.press(now(), pad.by.submitHeld);
    await pass(400);
    pad.by.submitHeld(); // a timer's: 400 ms after the press, so its own entry
    expect([pad.scores(), pad.refusal()]).toEqual([2, null]);
    await pass(80);
    pad.by.submitHeld(); // 80 ms after that one
    expect([pad.scores(), pad.refusal()]).toEqual([2, "DOUBLE_SUBMIT"]);
  });

  // Safari on iPhone and iPad stamps a tap's click when the page gets to it. Only the pointer's own events say when the finger was there.
  it("a click stamped when it was handled is judged by its finger's own time", async () => {
    const pad = await mountPipeline();
    const first = now();
    page.press(first, pad.by.submitHeld, now());
    await pass(400);
    page.press(first + 80, pad.by.submitHeld, now());
    expect([pad.scores(), pad.refusal()], "a double press").toEqual([1, "DOUBLE_SUBMIT"]);
    await pass(400);
    page.press(now(), pad.by.submitHeld, now());
    expect([pad.scores(), pad.refusal()], "then a deliberate one").toEqual([2, null]);
  });

  it("two deliberate presses whose fingers' events all come before both clicks are two entries", async () => {
    const pad = await mountPipeline();
    const first = now();
    await pass(900);
    page.finger(first);
    page.finger(first + 400);
    page.click(pad.by.submitHeld, { stamp: first, detail: 1 });
    page.click(pad.by.submitHeld, { stamp: first + 400, detail: 1 });
    expect([pad.scores(), pad.refusal()]).toEqual([2, null]);
  });

  it("a keyboard's click is judged by its own time, not by the last finger's", async () => {
    const pad = await mountPipeline();
    page.press(now(), pad.by.submitHeld);
    await pass(100);
    page.finger(now()); // a tap beside the tiles
    await pass(5_000);
    page.click(pad.by.submitHeld);
    expect([pad.scores(), pad.refusal()]).toEqual([2, null]);
  });

  it("a finger's time is one click's only: a screen reader's clicks after it have none of their own", async () => {
    const pad = await mountPipeline();
    page.finger(now());
    await pass(50);
    page.click(pad.by.submitHeld, { detail: 1 });
    await pass(400);
    page.click(pad.by.submitHeld, { detail: 1 });
    expect([pad.scores(), pad.refusal()]).toEqual([2, null]);
  });

  it.each([
    ["zero", () => 0],
    ["the time of day", () => Date.now()],
    ["a clock far behind", () => now() - 5_000],
  ])("a click stamped %s neither locks the pad nor lets a double press through", async (_name, stamp) => {
    const pad = await mountPipeline();
    pad.by.submitHeld(); // the last entry is on the page's own clock
    for (const entries of [2, 3]) {
      await pass(400);
      page.click(pad.by.submitHeld, { stamp: stamp(), detail: 1 });
      expect([pad.scores(), pad.refusal()], "a deliberate press").toEqual([entries, null]);
      await pass(80);
      page.click(pad.by.submitHeld, { stamp: stamp(), detail: 1 });
      expect([pad.scores(), pad.refusal()], "a double press").toEqual([entries, "DOUBLE_SUBMIT"]);
    }
  });
});

describe("through the whole pad", () => {
  async function mountPad() {
    const sport = resolveModuleClient("football", builtinModules.find((m) => m.key === "football")!.version);
    const props: PadHostV3Props = {
      module: sport,
      cfg: sport.configSchema.parse(footballCfg()),
      stageKind: null,
      canOrganise: false,
      entrantNames: { home: "Riverside", away: "Summit" },
      sideWords: {},
      fixtureId: "fx-1",
      lineups: lineupPairFrom(side(HOME), side(AWAY)),
      identity: { recordedBy: null, deviceLinkId: "dl-1" },
      transport: deviceLinkTransport("dl_secret", { fetchFn }),
      entitlements: {},
      initialEvents: [START],
      queueDbName: `double-press-${++n}`,
      skin: resolvePad("football", (key, vars) => en(key as MessageKey, vars)),
      auth: { kind: "device_link", token: "dl_secret" },
      onEvents: (events) => void (shown = events),
    };
    let shown: readonly EventEnvelope[] = [];
    const island = renderIsland(PadHostV3, props);
    undo.push(() => island.unmount());
    await pass(0);
    /** What the home goal tile's own button does when clicked, as drawn now. */
    const goalButton = () => {
      const grid = island.tree().find((e) => e.type === TileGrid)!;
      const tile = walk(TileGrid(propsOf(grid) as unknown as TileGridProps)).find((e) => (propsOf(e).tile as { id: string } | undefined)?.id === "goal-home")!;
      const button = (tile.type as (props: unknown) => ReactNode)(tile.props) as ReactElement;
      expect([button.type, propsOf(button)["data-tile-id"]], "rig: the tile's button").toEqual(["button", "goal-home"]);
      return propsOf(button).onClick as () => void;
    };
    return { click: () => goalButton()(), goals: () => shown.filter((e) => e.type === "football.goal").length, text: () => island.text() };
  }
  const REFUSED = en("scorepad.rejection.fallback");

  it("a double press on a goal tile, the second handled 400 ms late, is one goal, and the scorer is told", async () => {
    const pad = await mountPad();
    const first = now();
    page.press(first, pad.click);
    await pass(400);
    expect([pad.goals(), pad.text().includes(REFUSED)], "rig: the first goal is in").toEqual([1, false]);
    page.press(first + 80, pad.click);
    await pass(0);
    expect([pad.goals(), pad.text().includes(REFUSED)]).toEqual([1, true]);
  });

  it("two deliberate presses on it, 400 ms apart and handled together, are two goals", async () => {
    const pad = await mountPad();
    const first = now();
    await pass(900);
    page.press(first, pad.click);
    page.press(first + 400, pad.click);
    await pass(0);
    expect([pad.goals(), pad.text().includes(REFUSED)]).toEqual([2, false]);
  });
});
