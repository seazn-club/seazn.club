// One accidental double press recorded two scores: the guard judged a press by when the page got round to it, not by when it was made, so a
// page busy for 250 ms between the two let the second through, and two deliberate presses handled together counted as one. Controlled clocks
// throughout, and a stand-in for the browser that does what one does with a press: the pointer comes up, then the click runs its
// handler with `window.event` set, each event stamped on the `performance.now()` clock however late it is handled.
//
// The times are proven on one sport (generic, and football's tiles for the whole pad): the guard never reads the sport for those. What it leaves
// out of the comparison does differ by sport, and is proven here through each pad that has such a field; pressed-fields.test.ts walks them all.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EngineError, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { builtinModules } from "@seazn/engine/sports";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import type { SideInfo } from "@/components/v2/fixture-console";
import { messages, type MessageKey } from "@/lib/messages";
import { t as tRuntime } from "@/lib/i18n-runtime";
import { resolveModuleClient } from "../module-client";
import { HOLD_MS } from "../queue";
import type { QueueStore } from "../queue-store";
import { lineupPairFrom } from "../registry";
import { deviceLinkTransport } from "../transport";
import { usePadPipeline, type UsePadPipelineParams, type UsePadPipelineResult } from "../use-pad-pipeline";
import { GuidedSheet, type GuidedSheetProps } from "../v3/guided-sheet";
import { ChoiceDock, DetailDock, type ChoiceDockProps, type DetailDockProps } from "../v3/detail-dock";
import { ActionFormList, type ActionFormListProps } from "../v3/action-form";
import { EndingPrompt } from "../v3/ending-prompt";
import { PadClockBar, PadHostV3, type PadHostV3Props } from "../v3/pad-host";
import { FreshPanel, TapGuard } from "../v3/phone/tap-guard";
import { resolvePad } from "../v3/registry";
import { Scorebug, type ScorebugProps } from "../v3/scorebug";
import { SwapSheet, type SwapSheetProps } from "../v3/swap-sheet";
import { TileGrid, type TileGridProps } from "../v3/tile-grid";
import { ballSeq, cricketLineups, tiedWithSuperOver } from "../v3/__tests__/_cricket-fold";
import { footballCfg, lineupsFor } from "../v3/__tests__/_football-fold";
import { hockey, icehockey, lineupsFor as periodLineups, periodCfg } from "../v3/__tests__/_period-fold";

/** How long the phone's storage takes to write an entry. */
const storage = vi.hoisted(() => ({ writeMs: 0 }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../queue-store")>();
  const stores = new Map<string, QueueStore>();
  const slow = (store: QueueStore): QueueStore => ({
    ...store,
    put: async (e) => {
      if (storage.writeMs > 0) await new Promise((resolve) => setTimeout(resolve, storage.writeMs));
      return store.put(e);
    },
  });
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, slow(actual.memoryQueueStore())), stores.get(name)!) };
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

/** What the page draws after a press, and after time has gone by. */
const drawn = new Set<() => void>();
const draw = () => drawn.forEach((f) => f());
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(0);
  draw();
  await vi.advanceTimersByTimeAsync(ms);
  draw();
};
const now = () => performance.now();

type Fire = { stamp?: number; detail?: number; pointerId?: number };
/**
 * The page. `press` is a whole finger or mouse press made at `madeAt` and handled now, `finger` its first half, `click` its second. Both halves
 * carry the pointer's id, as browsers send them; Safari before 18.2 sends the click without one.
 */
function browser() {
  const page = Object.assign(new EventTarget(), { event: undefined as Event | undefined });
  vi.stubGlobal("window", page);
  let pointers = 0;
  const fire = (type: string, { stamp = now(), detail = 0, pointerId }: Fire, handler: () => void = () => {}) => {
    const event = new Event(type);
    Object.defineProperties(event, { timeStamp: { value: stamp }, detail: { value: detail }, ...(pointerId === undefined ? {} : { pointerId: { value: pointerId } }) });
    page.event = event;
    try {
      page.dispatchEvent(event);
      handler();
    } finally {
      page.event = undefined;
    }
    draw();
  };
  return {
    press(madeAt: number, handler: () => void, clickStamp = madeAt) {
      const pointerId = this.finger(madeAt);
      fire("click", { stamp: clickStamp, detail: 1, pointerId }, handler);
    },
    /** Returns the pointer's id: a new one each time, as a touch has. */
    finger(madeAt: number, pointerId = ++pointers + 1): number {
      fire("pointerup", { stamp: madeAt, pointerId });
      return pointerId;
    },
    click: (handler: () => void, opts: Fire = {}) => fire("click", opts, handler),
    /** Anything else the page handles. */
    other: (type: string, handler: () => void, opts: Fire = {}) => fire(type, opts, handler),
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
  drawn.clear();
  storage.writeMs = 0;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Every entry stays in the queue unless told otherwise, so what was recorded can be counted. */
const offline = (): Response => {
  throw new TypeError("offline");
};
const answering = (post: () => Response | Promise<Response>) => (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (init?.method === "POST") return post();
  const data = String(input).endsWith("/state") ? { status: "in_play", last_seq: 1, state: null, summary: null, outcome: null } : [];
  return new Response(JSON.stringify({ ok: true, data }), { status: 200 });
}) as typeof fetch;
const fetchFn = answering(offline);
const refusing = (): Response => new Response(JSON.stringify({ ok: false, error: { code: "VALIDATION", message: "raw" } }), { status: 422 });

/** The pipeline alone, on the generic module unless told otherwise. */
async function mountPipeline(on: Partial<UsePadPipelineParams> = {}) {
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
    ...on,
  };
  const island = renderIsland((p: { p: UsePadPipelineParams }) => ((latest = usePadPipeline(p.p)), null), { p: params });
  undo.push(() => island.unmount());
  await pass(0);
  const score = (points = 1) => ({ by: HOME, points });
  return {
    pipeline: () => latest,
    scores: () => latest.events.filter((e) => e.type === "generic.score").length - 1, // less the one it opened with
    refusal: () => latest.lastRejection?.code ?? null,
    by: {
      submit: (points?: number) => void latest.submit("generic.score", score(points)),
      submitHeld: (points?: number) => void latest.submitHeld("generic.score", score(points), HOLD_MS, () => {}),
      submitCorrection: (points?: number) => void latest.submitCorrection("generic.score", score(points), "e-2", HOLD_MS, () => {}),
      claimPress: () => void latest.claimPress("take-back"),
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

describe("a lost entry stays reported", () => {
  it.each(["submit", "submitHeld", "submitCorrection", "claimPress"] as const)("a double press never takes the server's refusal down: %s", async (door) => {
    let answers = 0;
    const once = () => (answers++ === 0 ? refusing() : offline());
    const pad = await mountPipeline({ transport: deviceLinkTransport("dl_secret", { fetchFn: answering(once) }) });
    page.press(now(), () => pad.by.submit(9));
    await pass(400);
    expect(pad.refusal(), "rig: the server refused an entry").toBe("VALIDATION");
    for (const gap of [80, 400]) {
      page.press(now(), pad.by[door]);
      await pass(gap);
      expect(pad.refusal()).toBe("VALIDATION");
    }
    pad.pipeline().dismissRejection();
    await pass(0);
    expect(pad.refusal(), "until the scorer dismisses it").toBeNull();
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

  // A page busy from before the first tap until after the second: Safari hands it both fingers, and only then the two clicks.
  it.each([
    ["a double press", 80, 900, 1, "DOUBLE_SUBMIT"],
    ["two deliberate presses", 400, 200, 2, null],
  ])("both fingers before both clicks, each click stamped when it is handled: %s", async (_name, gap, busyAfter, entries, refusal) => {
    const pad = await mountPipeline();
    const first = now();
    await pass(gap + busyAfter);
    const fingers = [page.finger(first), page.finger(first + gap)];
    for (const pointerId of fingers) page.click(pad.by.submitHeld, { detail: 1, pointerId });
    expect([pad.scores(), pad.refusal()]).toEqual([entries, refusal]);
  });

  // Where a click cannot be told to be one finger's, the two presses are judged by when they were handled, which is all the guard did before it
  // read the press's own time. So no order of events may turn an answer that rule had right into a wrong one.
  it.each([
    ["each touch has its own id", "own"],
    ["every press has the same id, as a mouse's", "shared"],
    ["the click has no id, as in Safari before 18.2", "none"],
  ] as const)("no order of events is judged worse than by the time of handling: %s", async (_name, ids) => {
    /** What the page handles, and when, in ms from the first press; `gap` is how far apart the two presses were made. */
    const orders: Record<string, (gap: number) => (readonly [what: "finger1" | "click1" | "finger2" | "click2", at: number])[]> = {
      "at once": (gap) => [["finger1", 0], ["click1", 5], ["finger2", gap], ["click2", gap + 5]],
      "the second late": (gap) => [["finger1", 0], ["click1", 5], ["finger2", gap + 400], ["click2", gap + 400]],
      "the first late": (gap) => [["finger1", 0], ["click1", gap - 10], ["finger2", gap], ["click2", gap + 5]],
      "both late, in turn": (gap) => [["finger1", gap + 900], ["click1", gap + 900], ["finger2", gap + 900], ["click2", gap + 900]],
      "both late, fingers first": (gap) => [["finger1", gap + 900], ["finger2", gap + 900], ["click1", gap + 900], ["click2", gap + 900]],
      "both late, fingers first, slow between": (gap) => [["finger1", gap + 900], ["finger2", gap + 900], ["click1", gap + 900], ["click2", gap + 1_300]],
      "fingers at once, clicks late": (gap) => [["finger1", 0], ["finger2", gap], ["click1", gap + 300], ["click2", gap + 300]],
    };
    const pad = await mountPipeline();
    const wrong: string[] = [];
    const seen = { checked: 0, handledRight: 0, handledWrong: 0, putRight: 0 };
    for (const [order, plan] of Object.entries(orders)) {
      for (const [gap, truth] of [[80, 1], [400, 2]] as const) {
        // A finger whose press made no click: a long press, or a tap beside the tiles.
        for (const stray of ["none", "before the first", "before the second"]) {
          await pass(20_000); // a new pair, long after the last
          pad.pipeline().dismissRejection();
          const start = now();
          const had = pad.scores();
          const id: Record<string, number> = {};
          const finger = (madeAt: number) => page.finger(madeAt, ids === "shared" ? 1 : undefined);
          for (const [what, at] of plan(gap)) {
            await pass(start + at - now());
            const which = what.at(-1)!;
            if (what.startsWith("finger")) {
              if (stray === (which === "1" ? "before the first" : "before the second")) finger(start + (which === "1" ? -600 : gap / 2));
              id[which] = finger(start + (which === "1" ? 0 : gap));
            } else {
              page.click(pad.by.submitHeld, { detail: 1, ...(ids === "none" ? {} : { pointerId: id[which] }) });
            }
          }
          const handled = Object.fromEntries(plan(gap));
          const byHandling = handled.click2! - handled.click1! < 250 ? 1 : 2;
          const entries = pad.scores() - had;
          seen.checked += 1;
          seen[byHandling === truth ? "handledRight" : "handledWrong"] += 1;
          if (byHandling !== truth && entries === truth) seen.putRight += 1;
          if (entries !== truth && (byHandling === truth || ids === "own")) wrong.push(`${order}, ${gap} ms apart, stray finger: ${stray}: ${entries}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toMatchObject({ checked: 42, handledRight: 24, handledWrong: 18 });
    expect(seen.putRight, "the late press the guard was changed for").toBeGreaterThan(0);
  });

  // A right click, a drag off a button, a long press: the pointer comes up and no click follows.
  it.each([
    ["every press has the same id, as a mouse's", { pointerId: 1 }],
    ["the click has no id, as in Safari before 18.2", {}],
  ])("a press that made no click spoils none of the presses 3 s and more after it: %s", async (_name, id) => {
    const pad = await mountPipeline();
    const press = (madeAt: number) => {
      page.finger(madeAt, 1);
      page.click(pad.by.submitHeld, { detail: 1, ...id });
    };
    page.finger(now(), 1);
    for (const entries of [1, 2, 3]) {
      await pass(3_000);
      const first = now();
      press(first);
      await pass(400);
      press(first + 80);
      expect([pad.scores(), pad.refusal()]).toEqual([entries, "DOUBLE_SUBMIT"]);
    }
  });

  it("a click that records nothing has its own finger too: a double press right after it is still one entry", async () => {
    const pad = await mountPipeline();
    const press = (madeAt: number, handler: () => void) => {
      page.finger(madeAt, 1);
      page.click(handler, { detail: 1, pointerId: 1 });
    };
    press(now(), () => {}); // it opens a sheet
    await pass(500);
    const first = now();
    press(first, pad.by.submitHeld);
    await pass(400);
    press(first + 80, pad.by.submitHeld);
    expect([pad.scores(), pad.refusal()]).toEqual([1, "DOUBLE_SUBMIT"]);
  });

  it("an entry made while the page handles something that is no click is judged by when it is made, not by that event's time", async () => {
    const pad = await mountPipeline();
    const first = now();
    page.press(first, pad.by.submitHeld);
    await pass(400);
    page.other("message", pad.by.submitHeld, { stamp: first + 80 });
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

type Played = readonly (readonly [type: string, payload: unknown])[];
interface PadRig {
  sport: string;
  /** The sport with rules of the test's own. */
  rules?: (sport: AnySportModule) => AnySportModule;
  cfg?: unknown;
  lineups?: LineupPair;
  /** What the match already holds after its start. */
  played?: Played;
  /** The server's answer to an entry. */
  answer?: () => Response | Promise<Response>;
  personNames?: Record<string, string>;
  /** The organiser's own pad, not a scorer's link. */
  organiser?: boolean;
}
const TWICE = en("scorepad.rejection.doublePress");

/** The whole pad, each control pressed the way its own button is: `onClick` as the pad draws it at that moment. */
async function mountPad({ sport: key, rules = (m) => m, cfg, lineups, played = [], answer = offline, personNames, organiser = false }: PadRig) {
  const sport = rules(resolveModuleClient(key, builtinModules.find((m) => m.key === key)!.version));
  const opened = played.map(([type, payload], i): EventEnvelope => ({ ...START, id: `e-${i + 2}`, seq: i + 2, type, payload }));
  let shown: readonly EventEnvelope[] = [];
  const props: PadHostV3Props = {
    module: sport,
    cfg: sport.configSchema.parse(cfg ?? {}),
    stageKind: null,
    canOrganise: organiser,
    entrantNames: { home: "Riverside", away: "Summit" },
    sideWords: {},
    fixtureId: "fx-1",
    lineups: lineups ?? lineupPairFrom(side(HOME), side(AWAY)),
    identity: { recordedBy: null, deviceLinkId: organiser ? null : "dl-1" },
    transport: deviceLinkTransport("dl_secret", { fetchFn: answering(answer) }),
    entitlements: {},
    personNames,
    initialEvents: [START, ...opened],
    queueDbName: `double-press-${++n}`,
    skin: resolvePad(key, (k, vars) => en(k as MessageKey, vars)),
    auth: { kind: "device_link", token: "dl_secret" },
    onEvents: (events) => void (shown = events),
  };
  const island = renderIsland(PadHostV3, props);
  undo.push(() => island.unmount());
  await pass(0);

  const shows = (type: unknown) => island.tree().find((e) => e.type === type);
  // The guard over each panel, as the page has it: new from the moment the page draws the panel. A press on a panel meets the glass while that
  // is up, then the guard, then the button.
  const panels = new Map<string, { inside: ReactElement[]; guard: ReturnType<typeof renderIsland<FreshProps>>; glass: { key: string | null; pane: ReturnType<typeof renderIsland<Parameters<typeof TapGuard>[0]>> } }>();
  type FreshProps = Parameters<typeof FreshPanel>[0];
  const drawPanels = () => {
    const now = new Map<string, ReactElement>();
    for (const box of island.tree()) {
      const guard = [propsOf(box).children].flat().find((c): c is ReactElement => isValidElement(c) && c.type === FreshPanel);
      if (guard !== undefined) now.set(String(propsOf(box)["data-role"]), guard);
    }
    for (const [role, old] of panels) {
      if (now.has(role)) continue;
      old.guard.unmount();
      old.glass.pane.unmount();
      panels.delete(role);
    }
    for (const [role, el] of now) {
      const old = panels.get(role);
      const guard = old?.guard ?? renderIsland(FreshPanel, el.props as FreshProps);
      if (old !== undefined) guard.rerender(el.props as FreshProps);
      const { key } = guard.tree().find((e) => e.type === TapGuard)!;
      if (old !== undefined && old.glass.key !== key) old.glass.pane.unmount();
      const glass = old !== undefined && old.glass.key === key ? old.glass : { key, pane: renderIsland(TapGuard, {}) };
      panels.set(role, { inside: walk(el), guard, glass });
    }
  };
  drawPanels();
  drawn.add(drawPanels);
  undo.push(() => panels.forEach(({ guard, glass }) => (guard.unmount(), glass.pane.unmount())));
  /** A press where `panel` draws a button, as the page hands it down. */
  const on = (panel: unknown, press: () => void) => () => {
    const over = [...panels.values()].find(({ inside }) => inside.some((e) => e.type === panel));
    if (over === undefined) return press(); // nothing stands over it
    if (over.glass.pane.tree().length > 0) return;
    let stopped = false;
    (propsOf(over.guard.tree()[0]!).onClickCapture as (event: object) => void)({ preventDefault() {}, stopPropagation: () => void (stopped = true) });
    if (!stopped) press();
  };
  const clickOf = (el: ReactElement | undefined, what: string) => {
    expect(el?.type, `rig: ${what} is a button on the pad`).toBe("button");
    return propsOf(el!).onClick as () => void;
  };
  const answerOf = (tree: ReactElement[], chip: string) => clickOf(tree.find((e) => propsOf(e)["data-testid"] === `pad-dock-chip-${chip}`), `the answer ${chip}`);
  const tileButton = (id: string) => {
    const tile = walk(TileGrid(propsOf(shows(TileGrid)!) as unknown as TileGridProps)).find((e) => (propsOf(e).tile as { id: string } | undefined)?.id === id)!;
    expect(tile, `rig: tile ${id} is on the pad`).toBeDefined();
    return (tile.type as (props: unknown) => ReactNode)(tile.props) as ReactElement;
  };
  /** Mount a child that keeps state of its own, from the props the pad hands it now. */
  const child = <P,>(component: (props: P) => ReactNode) => {
    const el = shows(component);
    expect(el, "rig: the pad draws it").toBeDefined();
    const mounted = renderIsland(component, el!.props as P);
    undo.push(() => mounted.unmount());
    return mounted;
  };
  return {
    /** What this pad added to the match. */
    made: () => shown.slice(1 + played.length).map((e) => ({ type: e.type, payload: e.payload as Record<string, unknown> })),
    /** What the pad has for the id of each of those: its own until the server answers. */
    ids: () => shown.slice(1 + played.length).map((e) => e.id),
    /** The pad says the second press of a double one was left out. */
    refused: () => island.text().includes(TWICE),
    /** The line under the score that answers a tap, and whether it looks like an error. Null when there is none. */
    line() {
      const box = island.tree().find((e) => [propsOf(e).children].flat().some((c) => c && propsOf(c as ReactElement)?.["data-role"] === "v3-rejection"));
      if (box === undefined) return null;
      const said = walk(box).find((e) => propsOf(e)["data-role"] === "v3-rejection")!;
      return { says: propsOf(said).children, red: /\bred-/.test(walk(box).map((e) => propsOf(e).className).join(" ")) };
    },
    tile: (id: string) => () => clickOf(tileButton(id), id)(),
    tileIsOff: (id: string) => propsOf(tileButton(id)).disabled === true,
    half: (which: "home" | "away") => () =>
      clickOf(child<ScorebugProps>(Scorebug).tree().find((e) => propsOf(e)["data-side"] === which), `the ${which} score`)(),
    takeBack: () => () => clickOf(island.tree().find((e) => propsOf(e)["data-role"] === "v3-ribbon-undo"), "Take back")(),
    asks: () => island.tree().some((e) => e.type === ChoiceDock),
    cancel: () => on(ChoiceDock, () => (propsOf(shows(ChoiceDock)!).onCancel as () => void)()),
    /** Answer the question the pad asks before it records anything. */
    choose: (chip: string) => on(ChoiceDock, () => answerOf(child<ChoiceDockProps>(ChoiceDock).tree(), chip)()),
    /** The questions on the screen. */
    asking: () => [ChoiceDock, DetailDock].filter((panel) => shows(panel) !== undefined),
    /** What the pad says it recorded last. */
    ribbon: () => textOf(island.tree().find((e) => propsOf(e)["data-role"] === "v3-ribbon")),
    /** The panel that asks for more about the entry on hold: one panel for as long as that entry is on hold, as on the page. */
    panel() {
      const panel = child<DetailDockProps>(DetailDock);
      const chips = () => panel.tree().filter((e) => String(propsOf(e)["data-testid"]).startsWith("pad-dock-chip-"));
      return {
        asks: () => textOf(panel.tree().find((e) => e.type === "p")),
        answer: (chip: string) => on(DetailDock, () => answerOf(panel.tree(), chip)()),
        /** Every answer it offers, in order, `*` before one that is ticked. */
        offers: () => chips().map((e) => `${propsOf(e)["aria-pressed"] === true ? "*" : ""}${String(propsOf(e)["data-testid"]).slice("pad-dock-chip-".length)}`),
        /** The page draws it again with what the pad has for it now. Until then the old answers are on the screen. */
        redraw: () => panel.rerender(shows(DetailDock)!.props as DetailDockProps),
      };
    },
    /** A sheet that is open, and its answers by their id, or by their words where they have none. */
    sheet<P>(component: (props: P) => ReactNode) {
      const sheet = child(component);
      const idOf = (e: ReactElement) => [propsOf(e)["data-choice-option-id"], propsOf(e)["data-candidate-id"], propsOf(e)["data-testid"], textOf(e)].find((id) => id !== undefined);
      return {
        looks: () => renderToStaticMarkup(sheet.tree()[0]!),
        buttons: () => sheet.tree().filter((e) => e.type === "button").map(textOf),
        people: () => sheet.tree().map((e) => propsOf(e)["data-candidate-id"]).filter((id) => id !== undefined) as string[],
        option: (id: string) => on(component, clickOf(sheet.tree().find((e) => e.type === "button" && idOf(e) === id), `the sheet's ${id}`)),
      };
    },
    clock: () => propsOf(shows(PadClockBar)!) as unknown as { onToggle(): void; onAdjust(seconds: number): void },
    /** Answer the whole of a guided sheet: what its last button records. */
    completeSheet(sheetTile: string, payload: object) {
      page.press(now(), this.tile(sheetTile));
      const { onComplete, spec } = propsOf(shows(GuidedSheet)!) as unknown as GuidedSheetProps;
      return () => onComplete({ type: spec.event, payload: { ...payload } });
    },
    /** Open a guided sheet and answer it up to its last button, which is returned unpressed. */
    async lastButton(sheetTile: string, answers: readonly string[]) {
      page.press(now(), this.tile(sheetTile));
      const { option } = this.sheet(GuidedSheet);
      for (const answer of answers.slice(0, -1)) {
        await pass(400);
        page.press(now(), option(answer));
      }
      await pass(400);
      return option(answers.at(-1)!);
    },
  };
}
type Pad = Awaited<ReturnType<typeof mountPad>>;

const football: PadRig = { sport: "football", cfg: footballCfg(), lineups: lineupsFor(footballCfg()) };

describe("through the whole pad", () => {
  it("a double press on a goal tile, the second handled 400 ms late, is one goal, and the scorer is told", async () => {
    const pad = await mountPad(football);
    const first = now();
    page.press(first, pad.tile("goal-home"));
    await pass(400);
    expect([pad.made().length, pad.refused()], "rig: the first goal is in").toEqual([1, false]);
    page.press(first + 80, pad.tile("goal-home"));
    await pass(0);
    expect([pad.made().length, pad.refused()]).toEqual([1, true]);
  });

  it("two deliberate presses on it, 400 ms apart and handled together, are two goals", async () => {
    const pad = await mountPad(football);
    const first = now();
    await pass(900);
    page.press(first, pad.tile("goal-home"));
    page.press(first + 400, pad.tile("goal-home"));
    await pass(0);
    expect([pad.made().length, pad.refused()]).toEqual([2, false]);
  });
});

describe("what the pad says of a double press", () => {
  // The first press worked. "Couldn't be recorded" sent the scorer to press again, which after Take back or Start undoes something else.
  it.each([
    ["a goal", (pad: Pad) => pad.tile("goal-home")],
    ["Take back", (pad: Pad) => pad.takeBack()],
    ["Start", (pad: Pad) => () => pad.clock().onToggle()],
  ])("%s: it counted once, said calmly, and the next tap takes the line down", async (_name, control) => {
    const pad = await mountPad(football);
    for (const goal of ["goal-home", "goal-away"]) {
      page.press(now(), pad.tile(goal));
      await pass(400);
    }
    page.press(now(), control(pad));
    await pass(80);
    expect(pad.line(), "rig: the first press is not answered with a line").toBeNull();
    page.press(now(), control(pad));
    await pass(0);
    expect(pad.line()).toEqual({ says: TWICE, red: false });
    await pass(400);
    page.press(now(), pad.tile("goal-away"));
    await pass(0);
    expect(pad.line()).toBeNull();
  });

  it("an entry the server refused is still said in red", async () => {
    const pad = await mountPad({ ...football, answer: refusing });
    page.press(now(), pad.tile("goal-home"));
    await pass(HOLD_MS + 1_000);
    expect(pad.line()).toEqual({ says: en("scorepad.refusal.invalid"), red: true });
  });

  it("a tap an open question refused is said in its place", async () => {
    const pad = await mountPad({ sport: "hockey" });
    for (const gap of [80, 400]) {
      page.press(now(), pad.tile("advance"));
      await pass(gap);
    }
    expect(pad.line(), "rig: a double press").toEqual({ says: TWICE, red: false });
    page.press(now(), pad.tile("goal-home"));
    await pass(400);
    expect(pad.asks(), "rig: the goal asks its question").toBe(true);
    page.press(now(), pad.tile("goal-away"));
    await pass(0);
    expect(pad.line()).toEqual({ says: en("pad.dock.choice.blocked"), red: true });
  });
});

// The pad fills some fields of an entry in by itself: the next ball's number, the batters who crossed, the next server, the next period. The
// second tap of a double press carries the NEXT value of each, so the two never compared equal and both were recorded.
const H = (i: number) => `H-${i}`;
const A = (i: number) => `A-${i}`;
const singles: LineupPair = {
  home: { entrantId: "H", slots: [{ personId: H(1), slot: "starting", orderNo: 1 }] },
  away: { entrantId: "A", slots: [{ personId: A(1), slot: "starting", orderNo: 1 }] },
};
/** A beach pair in serving order: indoors the pad names no server at all. */
const beach: PadRig = {
  sport: "volleyball",
  cfg: { bestOf: 3, setTo: 21, finalSetTo: 15, records: { timeouts: true, sanctions: true, substitutions: false, expedite: false } },
  lineups: Object.fromEntries(
    Object.entries({ home: "H", away: "A" }).map(([key, id]) => [
      key,
      { entrantId: id, slots: [1, 2].map((i) => ({ personId: `${id}-${i}`, slot: "starting" as const, orderNo: i, pairOrder: i })) },
    ]),
  ) as unknown as LineupPair,
  played: [["volleyball.rally", { wonBy: "H", serving: "H" }]],
};
const atTheCrease = { striker: H(1), nonStriker: H(2), bowler: A(11) };
/** `n` dots of the first over: one is enough for the pad to know who bats and who bowls. */
const dots = (count: number): Played => {
  const ball = ballSeq();
  return Array.from({ length: count }, () => ball("cricket.ball", atTheCrease));
};
/** Both innings tied without a run, then the super over's first ball. */
const superOver = (): Played => {
  const over = (type: string, who: typeof atTheCrease, count: number) => {
    const ball = ballSeq();
    return Array.from({ length: count }, () => ball(type, who));
  };
  const chase = { striker: A(1), nonStriker: A(2), bowler: H(11) };
  return [...over("cricket.ball", atTheCrease, 6), ...over("cricket.ball", chase, 6), ...over("cricket.superover.ball", { ...chase, bowler: H(10) }, 1)];
};
const cricket: PadRig = { sport: "cricket", lineups: cricketLineups(), played: dots(1) };

interface Tap {
  name: string;
  rig: PadRig;
  same: (pad: Pad) => () => void;
  /** Another control, pressed right after. */
  other: (pad: Pad) => () => void;
  /** The fields the pad moves by itself between the two taps: without them the case proves nothing. */
  moves: string[];
}
const TAPS: Tap[] = [
  { name: "cricket, a 4", rig: cricket, same: (p) => p.tile("run4"), other: (p) => p.tile("run1"), moves: ["ballInOver"] },
  { name: "cricket, a single, which swaps the batters", rig: cricket, same: (p) => p.tile("run1"), other: (p) => p.tile("run4"), moves: ["ballInOver", "nonStriker", "striker"] },
  { name: "cricket, a dot", rig: cricket, same: (p) => p.tile("run0"), other: (p) => p.tile("run1"), moves: ["ballInOver"] },
  { name: "cricket, 5 penalty runs", rig: cricket, same: (p) => p.tile("extra-penalty"), other: (p) => p.tile("run0"), moves: ["ballInOver"] },
  {
    name: "cricket, a super over's 4",
    rig: { ...cricket, cfg: tiedWithSuperOver(), played: superOver() },
    same: (p) => p.tile("run4"),
    other: (p) => p.tile("run1"),
    moves: ["ballInOver"],
  },
  {
    name: "badminton, a rally the receiver wins",
    rig: { sport: "badminton", lineups: singles, played: [["badminton.rally", { wonBy: "H" }]] },
    same: (p) => p.half("away"),
    other: (p) => p.half("home"),
    moves: ["server"],
  },
  {
    name: "table tennis, the second of a server's two points",
    rig: { sport: "tabletennis", lineups: singles, played: [["tabletennis.rally", { wonBy: "H", serving: "H" }]] },
    same: (p) => p.half("home"),
    other: (p) => p.half("away"),
    moves: ["server"],
  },
  {
    name: "tennis, the point that ends a game",
    rig: { sport: "tennis", lineups: singles, played: [1, 2, 3].map(() => ["tennis.point", { by: "H" }] as const) },
    same: (p) => p.half("home"),
    other: (p) => p.half("away"),
    moves: ["server"],
  },
  {
    name: "beach volleyball, a side-out",
    rig: beach,
    same: (p) => p.half("away"),
    other: (p) => p.half("home"),
    moves: ["server"],
  },
  { name: "hockey, the whistle", rig: { sport: "hockey" }, same: (p) => p.tile("advance"), other: (p) => p.tile("goal-home"), moves: ["at", "to"] },
  { name: "ice hockey, the whistle", rig: { sport: "icehockey" }, same: (p) => p.tile("advance"), other: (p) => p.tile("goal-home"), moves: ["at", "to"] },
];
/** The fields two entries differ in. */
const differ = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();

describe.each(TAPS)("a double tap on a control whose entry moves on by itself: $name", ({ rig, same, other, moves }) => {
  it("counts once, and the scorer is told", async () => {
    const pad = await mountPad(rig);
    page.press(now(), same(pad));
    await pass(80);
    expect([pad.made().length, pad.refused()], "rig: the first tap is in").toEqual([1, false]);
    page.press(now(), same(pad));
    await pass(0);
    expect([pad.made().length, pad.refused()]).toEqual([1, true]);
  });

  it("two taps made 400 ms apart both count, each with what the pad filled in at that moment", async () => {
    const pad = await mountPad(rig);
    page.press(now(), same(pad));
    await pass(400);
    page.press(now(), same(pad));
    await pass(0);
    const [first, second] = pad.made();
    expect([pad.made().length, pad.refused()]).toEqual([2, false]);
    expect(differ(first!.payload, second!.payload), "what is recorded is unchanged: the second names the next one").toEqual(moves);
  });

  it("another control pressed right after it counts too", async () => {
    const pad = await mountPad(rig);
    page.press(now(), same(pad));
    await pass(80);
    page.press(now(), other(pad));
    await pass(0);
    // Hockey asks what kind of goal it was before it records one: the tap was taken, and nothing was refused.
    const asked = rig.sport === "hockey";
    expect([pad.made().length, pad.refused()]).toEqual([asked ? 1 : 2, false]);
  });
});

describe("a correction is never taken for a double tap", () => {
  it("two Corrects close together that differ only in who served are both made: there the scorer chose every field", async () => {
    const badminton = resolveModuleClient("badminton", builtinModules.find((m) => m.key === "badminton")!.version);
    const rally = (seq: number): EventEnvelope => ({ ...START, id: `e-${seq}`, seq, type: "badminton.rally", payload: { wonBy: "H" } });
    const pad = await mountPipeline({ module: badminton, cfg: badminton.configSchema.parse({}), lineups: singles, initialEvents: [START, rally(2), rally(3)] });
    const correct = (server: string, replaces: string) => () =>
      void pad.pipeline().submitCorrection("badminton.rally", { wonBy: "H", server }, replaces, HOLD_MS, () => {});
    page.press(now(), correct(H(1), "e-2"));
    await pass(80);
    page.press(now(), correct(A(1), "e-3"));
    const replaced = pad.pipeline().events.filter((e) => e.type === "core.void").map((e) => e.voids);
    expect([replaced, pad.refusal()]).toEqual([["e-2", "e-3"], null]);
  });
});

describe("cricket at the end of an over", () => {
  it.each(["run0", "run1"])("a double tap on the over's last ball counts once: the tiles wait for the next bowler (%s)", async (tile) => {
    const pad = await mountPad({ ...cricket, played: dots(5) });
    page.press(now(), pad.tile(tile));
    await pass(80);
    expect([pad.made().length, pad.tileIsOff(tile)], "the button is off, so the browser gives the second tap to nothing").toEqual([1, true]);
  });
});

describe("Take back", () => {
  /** A goal whose hold is over, and a second one still on hold: the one a scorer is taking back. */
  async function twoGoals() {
    const pad = await mountPad(football);
    page.press(now(), pad.tile("goal-home"));
    await pass(HOLD_MS + 1_000);
    page.press(now(), pad.tile("goal-away"));
    await pass(400);
    expect(pad.made().map((e) => e.type), "rig: both are in").toEqual(["football.goal", "football.goal"]);
    const [kept] = pad.made();
    return { pad, kept };
  }

  it.each([
    ["handled at once", 80],
    ["the second handled 400 ms late", 480],
  ])("a double tap takes back the last entry only, and the scorer is told: %s", async (_name, handledAfter) => {
    const { pad, kept } = await twoGoals();
    const first = now();
    page.press(first, pad.takeBack());
    await pass(handledAfter);
    expect([pad.made(), pad.refused()], "rig: the first tap took the second goal back").toEqual([[kept], false]);
    page.press(first + 80, pad.takeBack());
    await pass(0);
    expect([pad.made(), pad.refused()]).toEqual([[kept], true]);
  });

  it("a second Take back 350 ms after the first takes back the entry before it too", async () => {
    const { pad } = await twoGoals();
    page.press(now(), pad.takeBack());
    await pass(350);
    page.press(now(), pad.takeBack());
    await pass(0);
    expect([pad.made().map((e) => e.type), pad.refused()]).toEqual([["football.goal", "core.void"], false]);
  });

  it("a double tap while the pad asks a question closes the question, and leaves the entry before it", async () => {
    const pad = await mountPad({ sport: "hockey" });
    page.press(now(), pad.tile("advance"));
    await pass(HOLD_MS + 1_000);
    const before = pad.made();
    page.press(now(), pad.tile("goal-home"));
    await pass(400);
    expect([before.length, pad.asks()], "rig: one entry, then a question").toEqual([1, true]);
    page.press(now(), pad.takeBack());
    await pass(80);
    page.press(now(), pad.takeBack());
    await pass(0);
    expect([pad.made(), pad.asks(), pad.refused()]).toEqual([before, false, true]);
  });
});

// 80 ms between any two: faster than a person, and what a browser test does. The two presses of one button are not a double press all the same.
describe("something else pressed in between", () => {
  it("Take back takes back the entry the press in between made", async () => {
    const pad = await mountPad(football);
    page.press(now(), pad.tile("goal-home"));
    await pass(400);
    for (const [control, entries] of [["back", 0], ["goal", 1], ["back", 0]] as const) {
      page.press(now(), control === "back" ? pad.takeBack() : pad.tile("goal-home"));
      await pass(80);
      expect([pad.made().length, pad.refused()]).toEqual([entries, false]);
    }
  });
});

// A button that bounces. The second press was refused, so it is not something else pressed between the first and the third.
describe("three presses 80 ms apart", () => {
  const twiceMore = async (press: () => void) => {
    for (let i = 0; i < 2; i++) {
      await pass(80);
      page.press(now(), press);
    }
    await pass(0);
  };

  it("Take back takes back one entry", async () => {
    const pad = await mountPad(football);
    for (const [tile, wait] of [["goal-home", HOLD_MS + 1_000], ["goal-away", HOLD_MS + 1_000], ["goal-home", 400]] as const) {
      page.press(now(), pad.tile(tile));
      await pass(wait);
    }
    const before = pad.made();
    expect(before.map((e) => e.type), "rig: three goals, the last still on hold").toEqual(["football.goal", "football.goal", "football.goal"]);
    page.press(now(), pad.takeBack());
    await twiceMore(() => pad.takeBack()());
    expect([pad.made(), pad.refused()]).toEqual([before.slice(0, 2), true]);
  });

  it("Start starts the clock", async () => {
    const pad = await mountPad(football);
    page.press(now(), () => pad.clock().onToggle());
    await twiceMore(() => pad.clock().onToggle());
    expect([pad.made().map((e) => e.payload.running), pad.refused()]).toEqual([[true], true]);
  });

  // Cancel's own button goes with the question. Take back closes a question too, and is still there for the two that follow either.
  it.each(["Cancel", "Take back"])("%s closes the question, and leaves the entry before it", async (first) => {
    const pad = await mountPad({ sport: "hockey" });
    page.press(now(), pad.tile("advance"));
    await pass(HOLD_MS + 1_000);
    const before = pad.made();
    page.press(now(), pad.tile("goal-home"));
    await pass(400);
    expect([before.length, pad.asks()], "rig: one entry, then a question").toEqual([1, true]);
    page.press(now(), first === "Cancel" ? pad.cancel() : pad.takeBack());
    await twiceMore(() => pad.takeBack()());
    expect([pad.made(), pad.asks(), pad.refused()]).toEqual([before, false, true]);
  });
});

// The guard's half only: these press again a button the sheet has already taken away. In a browser the second tap lands on whatever is drawn there
// next, which is not what they show.
describe("the last button of a guided entry, handled twice", () => {
  it.each([
    ["cricket, a wide", cricket, "wide", ["1"]],
    ["cricket, a no ball with a single off the bat", cricket, "extra-noball", ["bat:1"]],
    ["cricket, a wicket", cricket, "wicket", ["bowled", H(3)]],
    ["football, a card", football, "card-home", ["yellow", "dissent"]],
  ] as [string, PadRig, string, string[]][])("makes one entry, and the scorer is told: %s", async (_name, rig, tile, answers) => {
    const pad = await mountPad(rig);
    const last = await pad.lastButton(tile, answers);
    page.press(now(), last);
    await pass(80);
    page.press(now(), last);
    await pass(0);
    expect([pad.made().length, pad.refused()]).toEqual([1, true]);
  });
});

describe("with the match clock running", () => {
  /** A pad whose clock was started `sinceStart` ms ago. */
  async function running(rig: PadRig, sinceStart: number) {
    const pad = await mountPad(rig);
    page.press(now(), () => pad.clock().onToggle());
    await pass(sinceStart);
    const before = pad.made().length;
    expect(before, "rig: starting the clock is an entry").toBe(1);
    return { pad, made: () => pad.made().slice(before) };
  }

  it.each([
    ["football", football],
    ["ice hockey", { sport: "icehockey" }],
  ] as [string, PadRig][])("a double tap on a goal across a second's edge is one goal: %s", async (_name, rig) => {
    const { pad, made } = await running(rig, 1_950);
    page.press(now(), pad.tile("goal-home"));
    await pass(80);
    page.press(now(), pad.tile("goal-home"));
    await pass(0);
    expect([made().length, pad.refused()]).toEqual([1, true]);
    await pass(400);
    page.press(now(), pad.tile("goal-home"));
    await pass(0);
    const at = made().map((e) => (e.payload.at as { elapsed: number }).elapsed);
    expect([at, pad.refused()], "the next goal is its own, at its own second").toEqual([[1, 2], false]);
  });

  it("a double tap on a card's last button across a second's edge is one card", async () => {
    const { pad, made } = await running(football, 1_150);
    const last = await pad.lastButton("card-home", ["yellow", "dissent"]); // two answers 400 ms apart: 1,950 ms on the clock
    page.press(now(), last);
    await pass(80);
    page.press(now(), last);
    await pass(0);
    expect([made().length, pad.refused()]).toEqual([1, true]);
  });

  it.each([
    ["a double tap on Start starts it, and the scorer is told", 80, [true], true],
    ["Start, then Pause 350 ms later, are both recorded", 350, [true, false], false],
  ])("%s", async (_name, gap, running, refused) => {
    const pad = await mountPad(football);
    page.press(now(), () => pad.clock().onToggle());
    await pass(gap);
    page.press(now(), () => pad.clock().onToggle());
    await pass(0);
    expect([pad.made().map((e) => e.payload.running), pad.refused()]).toEqual([running, refused]);
  });

  // The clock's own entry: there `at` IS what the scorer pressed, and + is tapped quickly on purpose.
  it("two quick taps on the clock's own + are both recorded", async () => {
    const { pad, made } = await running(football, 1_000);
    page.press(now(), () => pad.clock().onAdjust(60));
    await pass(80);
    page.press(now(), () => pad.clock().onAdjust(60));
    await pass(0);
    const at = made().map((e) => (e.payload.at as { elapsed: number }).elapsed);
    expect([at, pad.refused()]).toEqual([[61, 121], false]);
  });
});

// The panel that asks who scored. An answer changes the entry on hold, and with it what the panel asks next, under the same thumb.
describe("answers about an entry on hold", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  });
  const ice: PadRig = { sport: "icehockey", cfg: periodCfg(icehockey as AnySportModule), lineups: periodLineups(icehockey as AnySportModule, periodCfg(icehockey as AnySportModule)) };
  const field: PadRig = { sport: "hockey", cfg: periodCfg(hockey as AnySportModule), lineups: periodLineups(hockey as AnySportModule, periodCfg(hockey as AnySportModule)) };
  const last = (pad: Pad) => pad.made().at(-1)!.payload;

  /** A goal for the home side, on hold, and its panel. */
  async function goalOnHold(rig: PadRig) {
    const pad = await mountPad(rig);
    page.press(now(), pad.tile("goal-home"));
    await pass(400);
    return { pad, panel: pad.panel() };
  }

  it("the last line names the scorer as soon as he is picked, with nothing sent", async () => {
    const posted = vi.fn(offline);
    const { pad, panel } = await goalOnHold({ ...football, personNames: { "H-p9": "J. Silva" }, answer: posted });
    const before = pad.ribbon();
    page.press(now(), panel.answer("scorer:H-p9"));
    await pass(0);
    expect(before, "rig: nobody is named yet").not.toContain("J. Silva");
    expect([pad.ribbon().includes("J. Silva"), last(pad), posted.mock.calls.length]).toEqual([true, { by: "H", scorer: "H-p9" }, 0]);
    await pass(HOLD_MS - 401);
    expect(posted, "on hold to the end").not.toHaveBeenCalled();
    await pass(1);
    expect(posted, "and it goes out when it would have").toHaveBeenCalledTimes(1);
  });

  // One press, two answers: the panel had moved on under the thumb, and the second half of the press named somebody who did nothing.
  it.each([
    ["football, the scorer and then an assist", football, "scorer:H-p9", "assist:H-p10", { by: "H", scorer: "H-p9" }, { by: "H", scorer: "H-p9", assist: "H-p10" }],
    ["football, Own goal and then a scorer", football, "ownGoal", "scorer:A-p1", { by: "A", ownGoal: true }, { by: "A", ownGoal: true, scorer: "A-p1" }],
    ["ice hockey, Own goal and then a name", ice, "ownGoal", "person:A-p1", { by: "A", kind: "og" }, { by: "A", kind: "og", person: "A-p1" }],
  ] as [string, PadRig, string, string, object, object][])("a double press on an answer is one answer, and the scorer is told: %s", async (_name, rig, first, next, once, both) => {
    const { pad, panel } = await goalOnHold(rig);
    page.press(now(), panel.answer(first));
    await pass(80);
    panel.redraw();
    page.press(now(), panel.answer(next));
    await pass(0);
    expect([last(pad), pad.refused()]).toEqual([once, true]);
    await pass(400);
    panel.redraw();
    expect(panel.offers(), "it is not ticked").toContain(next);
    page.press(now(), panel.answer(next));
    await pass(0);
    expect([last(pad), pad.refused()], "pressed on purpose, it counts, and nothing says otherwise").toEqual([both, false]);
  });

  // Hockey asks for a goal's type before it records the goal, and for the player after.
  // The player's panel comes up under the second press, which it takes for no answer: nothing was dropped, so nothing is said.
  it("a double press on a goal's type is one answer too", async () => {
    const pad = await mountPad(field);
    page.press(now(), pad.tile("goal-home"));
    await pass(400);
    page.press(now(), pad.choose("kind:fg"));
    await pass(80);
    const panel = pad.panel();
    page.press(now(), panel.answer("person:H-p1"));
    await pass(0);
    expect([last(pad), pad.refused()]).toEqual([{ by: "H", kind: "fg" }, false]);
    await pass(400);
    page.press(now(), panel.answer("person:H-p1"));
    await pass(0);
    expect(last(pad)).toEqual({ by: "H", kind: "fg", person: "H-p1" });
  });

  // Three quick presses on a slow phone. The second one lands where there is nothing to press, and the third where the next question has come up.
  describe("a third quick press is judged by the first", () => {
    const NOTHING_THERE = () => {};

    it("football: the second lands on Own goal, ticked by now, and the third on a name", async () => {
      const { pad, panel } = await goalOnHold(football);
      storage.writeMs = 120;
      page.press(now(), panel.answer("ownGoal"));
      await pass(90);
      panel.redraw();
      expect(panel.offers(), "rig: ticked, and not written yet").toContain("*ownGoal");
      page.press(now(), NOTHING_THERE);
      await pass(90);
      panel.redraw();
      page.press(now(), panel.answer("scorer:A-p1"));
      await pass(400);
      expect([last(pad), pad.refused()]).toEqual([{ by: "A", ownGoal: true }, true]);
      page.press(now(), panel.answer("scorer:A-p1"));
      await pass(400);
      expect([last(pad), pad.refused()], "on purpose").toEqual([{ by: "A", ownGoal: true, scorer: "A-p1" }, false]);
    });

    it("hockey: the second lands between the goal's type and the player, and the third on a name", async () => {
      const pad = await mountPad(field);
      page.press(now(), pad.tile("goal-home"));
      await pass(400);
      storage.writeMs = 120;
      page.press(now(), pad.choose("kind:pc"));
      await pass(90);
      expect(pad.asking(), "rig: neither question is on the screen").toEqual([]);
      page.press(now(), NOTHING_THERE);
      await pass(90);
      const panel = pad.panel();
      page.press(now(), panel.answer("person:H-p1"));
      await pass(400);
      expect([last(pad), pad.refused()]).toEqual([{ by: "H", kind: "pc" }, false]);
      page.press(now(), panel.answer("person:H-p1"));
      await pass(400);
      expect([last(pad), pad.refused()], "on purpose").toEqual([{ by: "H", kind: "pc", person: "H-p1" }, false]);
    });
  });

  it("a double press while the first answer is being written: the scorer is told all the same", async () => {
    const { pad, panel } = await goalOnHold(football);
    storage.writeMs = 200;
    page.press(now(), panel.answer("ownGoal"));
    await pass(100);
    page.press(now(), panel.answer("penalty"));
    await pass(400);
    expect([last(pad), pad.refused()]).toEqual([{ by: "A", ownGoal: true }, true]);
  });

  // The phone is slow to write the first answer, so the old ones are still on the screen. They belong to the entry as it was: Own goal has turned the
  // goal to the other team, and a Power play pressed then gave that team the goal, with no word to the scorer.
  it.each([
    ["ice hockey, Power play after Own goal", ice, "ownGoal", "kind:pp", { by: "A", kind: "og" }],
    ["football, a scorer of the team tapped after Own goal", football, "ownGoal", "scorer:H-p9", { by: "A", ownGoal: true }],
    ["football, another scorer", football, "scorer:H-p9", "scorer:H-p10", { by: "H", scorer: "H-p9" }],
  ] as [string, PadRig, string, string, object][])("an answer pressed while the one before it is being written does nothing: %s", async (_name, rig, first, stale, once) => {
    const { pad, panel } = await goalOnHold(rig);
    storage.writeMs = 600;
    page.press(now(), panel.answer(first));
    await pass(400);
    page.press(now(), panel.answer(stale));
    await pass(1_600);
    expect(last(pad)).toEqual(once);
    // The panel works again once it is drawn for the entry as it is now.
    storage.writeMs = 0;
    panel.redraw();
    const next = panel.offers().find((id) => /^(scorer|assist|person):/.test(id))!;
    page.press(now(), panel.answer(next));
    await pass(0);
    const [field, who] = next.split(":");
    expect(last(pad)).toEqual({ ...once, [field!]: who });
  });

  // A press that is dropped while an answer is being written is no answer, so the next press on the same name is not its double: it was
  // refused as one, and the name counted zero times under "Counted once."
  it("a name pressed twice, once while the answer before it is written and once after, counts once", async () => {
    const { pad, panel } = await goalOnHold(football);
    storage.writeMs = 600;
    const first = now();
    page.press(first, panel.answer("penalty"));
    await pass(560);
    page.press(now(), panel.answer("scorer:H-p9"));
    await pass(80);
    panel.redraw();
    expect([now() - first, last(pad)], "rig: written, and nobody is named").toEqual([640, { by: "H", penalty: true }]);
    page.press(now(), panel.answer("scorer:H-p9"));
    await pass(700);
    expect([last(pad), pad.refused()]).toEqual([{ by: "H", penalty: true, scorer: "H-p9" }, false]);
  });

  it("an answer dropped while the one before it is written is never dropped in silence", async () => {
    const { pad, panel } = await goalOnHold(football);
    storage.writeMs = 600;
    page.press(now(), panel.answer("scorer:H-p9"));
    await pass(400);
    expect(pad.refused(), "rig: nothing is said yet").toBe(false);
    page.press(now(), panel.answer("scorer:H-p10"));
    await pass(0);
    expect(pad.refused()).toBe(true);
    await pass(800);
    expect(last(pad)).toEqual({ by: "H", scorer: "H-p9" });
  });

  // The answer is in the match at once, and the match is what the list is made of: a man just sent off is no longer on the pitch, and one just shown a
  // card has one already.
  it.each([
    ["football, a yellow card", football, "card-home", { by: "H", color: "yellow", reason: "dissent" }],
    ["football, a red card", football, "card-home", { by: "H", color: "red", reason: "dissent" }],
    ["hockey, a green card", field, "suspension-home", { by: "H", class: "green" }],
    ["ice hockey, a minor penalty", ice, "suspension-home", { by: "H", class: "minor" }],
  ] as [string, PadRig, string, object][])("the player picked stays in the list he was picked from, ticked, under the same question: %s", async (_name, rig, tile, card) => {
    const pad = await mountPad(rig);
    page.press(now(), pad.completeSheet(tile, card));
    await pass(400);
    const panel = pad.panel();
    const [asks, offered] = [panel.asks(), panel.offers()];
    expect(offered, "rig: he can be picked").toContain("person:H-p3");
    page.press(now(), panel.answer("person:H-p3"));
    await pass(0);
    panel.redraw();
    expect(last(pad)).toMatchObject({ ...card, person: "H-p3" });
    expect([panel.asks(), panel.offers()]).toEqual([asks, offered.map((id) => (id === "person:H-p3" ? `*${id}` : id))]);
  });

  // No sport does this today: they ask first (hockey's type). The panel must not take the pad down with it.
  it("an entry the rules take only with its answer: the panel stays, and asks the next question", async () => {
    const strict: PadRig = {
      ...football,
      rules: (m) => ({
        ...m,
        apply: (state, event, ctx) => {
          const goal = event.type === "football.goal" ? (event.payload as { scorer?: string }) : null;
          if (goal !== null && goal.scorer === undefined) throw new EngineError("INVALID_EVENT", "who scored?");
          return m.apply(state, event, ctx);
        },
      }),
    };
    const { pad, panel } = await goalOnHold(strict);
    page.press(now(), panel.answer("scorer:H-p9"));
    await pass(0);
    panel.redraw();
    expect(last(pad)).toEqual({ by: "H", scorer: "H-p9" });
    expect(panel.offers()).toContain("assist:H-p10");
  });
});

// A panel comes up under a thumb that is still tapping: the second tap of a quick double on Goal scored the goal for whoever's name was drawn there. At
// every width, and whatever the panel, a press made before it had stood for DOUBLE_TAP_MS (300) answers nothing.
describe("a press on a panel that has just come up", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", (f: () => void) => setTimeout(f, 0));
    vi.stubGlobal("cancelAnimationFrame", clearTimeout);
  });
  const hockeyRig: PadRig = { sport: "hockey", cfg: periodCfg(hockey as AnySportModule), lineups: periodLineups(hockey as AnySportModule, periodCfg(hockey as AnySportModule)) };
  /** A sport whose own declaration names a sanction that ends the match: the pad asks for the ending at once. */
  const strict = builtinModules.find((m) => (m.sanctionEnding?.endLevels.length ?? 0) > 0)!;
  const ending: PadRig = { sport: strict.key, played: [[strict.sanctionEnding!.eventType, { by: HOME, level: strict.sanctionEnding!.endLevels[0] }]] };
  const tap = async (press: () => void) => {
    page.press(now(), press);
    await pass(0);
  };

  /** Opens the panel with its last press, and gives a button on it, and what is on the pad. */
  type Open = (pad: Pad) => Promise<{ press: () => void; seen?: () => string }>;
  const swapSheet: Open = async (pad) => {
    await tap(pad.tile("sub-home"));
    const sheet = pad.sheet<SwapSheetProps>(SwapSheet);
    return { press: sheet.option(sheet.people()[0]!), seen: sheet.looks };
  };
  const cardSheet: Open = async (pad) => {
    await tap(pad.tile("card-home"));
    const sheet = pad.sheet<GuidedSheetProps>(GuidedSheet);
    return { press: sheet.option("yellow"), seen: sheet.looks };
  };
  const PANELS: [string, PadRig, Open][] = [
    ["who scored, after Goal", football, async (pad) => {
      await tap(pad.tile("goal-home"));
      return { press: pad.panel().answer("scorer:H-p9") };
    }],
    ["the kind of goal, before it is recorded", hockeyRig, async (pad) => {
      await tap(pad.tile("goal-home"));
      return { press: pad.choose("kind:fg") };
    }],
    ["who scored, after the kind of goal", hockeyRig, async (pad) => {
      await tap(pad.tile("goal-home"));
      await pass(400);
      await tap(pad.choose("kind:fg"));
      return { press: pad.panel().answer("person:H-p1") };
    }],
    ["the first question of a card", football, cardSheet],
    ["the second question of a card", football, async (pad) => {
      await tap(pad.tile("card-home"));
      const sheet = pad.sheet<GuidedSheetProps>(GuidedSheet);
      await pass(400);
      await tap(sheet.option("yellow"));
      return { press: sheet.option("dissent"), seen: sheet.looks };
    }],
    ["the first question of a card again, its tile pressed again at the second", football, async (pad) => {
      await tap(pad.tile("card-home"));
      const begun = pad.sheet<GuidedSheetProps>(GuidedSheet);
      await pass(400);
      await tap(begun.option("yellow"));
      await pass(400);
      return cardSheet(pad);
    }],
    ["who comes off", football, swapSheet],
    ["who comes on", football, async (pad) => {
      await tap(pad.tile("sub-home"));
      const sheet = pad.sheet<SwapSheetProps>(SwapSheet);
      await pass(400);
      await tap(sheet.option(sheet.people()[0]!));
      return { press: sheet.option(sheet.people()[0]!), seen: sheet.looks };
    }],
    ["a form that takes its row's place in More", football, async (pad) => {
      await tap(pad.tile("more"));
      const sheet = pad.sheet<ActionFormListProps>(ActionFormList);
      const row = sheet.buttons().indexOf("Shot");
      await pass(400);
      await tap(sheet.option("Shot"));
      return { press: sheet.option(sheet.buttons()[row]!), seen: sheet.looks };
    }],
    ["the sheet a sport opens from More, in the list's place", cricket, async (pad) => {
      await tap(pad.tile("more"));
      await pass(400);
      await tap(pad.sheet<ActionFormListProps>(ActionFormList).option("Change bowler"));
      const sheet = pad.sheet<GuidedSheetProps>(GuidedSheet);
      return { press: sheet.option(sheet.people()[0]!), seen: sheet.looks };
    }],
    ["the ending a sanction owes", ending, async (pad) => ({ press: pad.sheet(EndingPrompt).option("pad-ending-record") })],
  ];

  describe.each(PANELS)("%s", (_name, rig, open) => {
    /** The panel, just up, and whether a press of it has done something since. */
    async function fresh() {
      const pad = await mountPad(rig);
      const { press, seen = () => "" } = await open(pad);
      const is = () => JSON.stringify([pad.made(), seen()]);
      const was = is();
      return { pad, press, up: now(), did: () => is() !== was };
    }

    it("the second half of a double tap does nothing, and nothing is said of it; the next press counts", async () => {
      const { pad, press, did } = await fresh();
      await pass(80);
      page.press(now(), press);
      await pass(0);
      expect([did(), pad.refused()]).toEqual([false, false]);
      await pass(230); // 310 ms after the panel came up, and the press before did not make it wait longer
      page.press(now(), press);
      await pass(0);
      expect([did(), pad.refused()]).toEqual([true, false]);
    });

    it("made 80 ms after it came up and handled 500 ms after, by a busy page: nothing either", async () => {
      const { pad, press, up, did } = await fresh();
      await pass(500);
      page.press(up + 80, press);
      await pass(0);
      expect([did(), pad.refused()]).toEqual([false, false]);
      page.press(now(), press);
      await pass(0);
      expect(did(), "a press made now counts").toBe(true);
    });

    it("a tap that does not say when it was made: the glass over the panel takes it", async () => {
      const { press, did } = await fresh();
      await pass(80);
      page.click(press, { detail: 1 });
      await pass(0);
      expect(did()).toBe(false);
      await pass(230);
      page.click(press, { detail: 1 });
      await pass(0);
      expect(did()).toBe(true);
    });
  });

  it("every time it comes up: for the next goal, and for one tapped again after Take back", async () => {
    const pad = await mountPad(football);
    const scorers = () => pad.made().map((e) => e.payload.scorer);
    for (const [round, before] of [["the first", []], ["the second", ["H-p9"]]] as const) {
      await tap(pad.tile("goal-home"));
      await pass(80);
      await tap(pad.panel().answer("scorer:H-p9"));
      expect(scorers(), round).toEqual([...before, undefined]);
      await pass(400);
      await tap(pad.panel().answer("scorer:H-p9"));
      expect(scorers(), round).toEqual([...before, "H-p9"]);
      await pass(400);
    }
    await tap(pad.takeBack());
    await pass(400);
    await tap(pad.tile("goal-home"));
    await pass(80);
    await tap(pad.panel().answer("scorer:H-p9"));
    expect(scorers(), "after Take back").toEqual(["H-p9", undefined]);
  });

  // The sheet records the card and the ending together. With the ending taken back (the organiser may) while the card is still on its way, the question is up over a
  // card that has an id of the pad's own, and the server's answer brings the row's.
  it("the ending a sanction owes is no new question when the server has the card: a press on it right then counts", async () => {
    let posts = 0;
    const saved = () => new Response(JSON.stringify({ ok: true, data: { seq: 2, state_summary: null, outcome: null, status: "in_play", event_id: "row-2" } }), { status: 201 });
    const answer = () => (posts++ === 0 ? new Promise<Response>((reply) => setTimeout(() => reply(saved()), 2_000)) : offline());
    const pad = await mountPad({ sport: strict.key, organiser: true, answer });
    const { eventType, endLevels } = strict.sanctionEnding!;
    page.press(now(), pad.completeSheet("sanction-home", { by: HOME, level: endLevels[0] }));
    await pass(HOLD_MS + 500);
    await tap(pad.takeBack());
    await pass(1_000);
    const types = () => pad.made().map((e) => e.type);
    expect([posts, types(), pad.ids()[0] === "row-2"], "rig: the ending is taken back, and the card is not saved yet").toEqual([1, [eventType, "core.forfeit", "core.void"], false]);
    pad.sheet(EndingPrompt);
    await pass(600);
    expect(pad.ids()[0], "rig: and now it is").toBe("row-2");
    page.press(now(), pad.sheet(EndingPrompt).option("pad-ending-record"));
    await pass(0);
    expect(types()).toEqual([eventType, "core.forfeit", "core.void", "core.forfeit"]);
  });

  it("Cancel is one of its buttons: not under a double tap on Goal, and then as ever", async () => {
    const pad = await mountPad({ sport: "hockey" });
    await tap(pad.tile("goal-home"));
    await pass(80);
    await tap(pad.cancel());
    expect(pad.asks()).toBe(true);
    await pass(230);
    await tap(pad.cancel());
    expect([pad.asks(), pad.made()]).toEqual([false, []]);
  });
});
