// The channel's feed on the two PAGE-fed screens (the signed-in board and the public Present screen): the competition's division door,
// the private `division:{id}` topics, and the refresh that follows them (hall TV slideshow, Task 6). It is the old board's realtime
// suite (`v2/__tests__/slideshow-realtime.test.tsx`) carried over case by case, with the cadences the plan sets: 5 s while a match
// is in play and 10 s otherwise (no push), 60 s with push, and the public screen's 45 s; plus the screen's health, which is now the
// age of the newest answer.
//
// The door module (`lib/division-realtime-auth.ts`) is REAL, fed through a stubbed `fetch`; the division client is a recorder
// whose channels a test can drive (status, broadcast). `refresh` is the screen's whole read. The old suite's two page-SSR
// token cases move with the pages (Task 8): they drive `app/slideshow/divisions/[id]/page.tsx`, which this task does not touch.
//
// Applies to another sport: N/A (no sport rules; the feed reads divisions and matches in play, not scoring).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const rt = vi.hoisted(() => {
  interface Ch {
    name: string;
    private: boolean;
    handlers: Record<string, (m?: unknown) => void>;
    status: ((s: string) => void) | null;
    unsubscribed: number;
    on: (kind: string, opts: { event: string }, fn: (m?: unknown) => void) => Ch;
    subscribe: (cb: (s: string) => void) => Ch;
    unsubscribe: () => Promise<string>;
  }
  const channels: Ch[] = [];
  const log: string[] = [];
  const families: string[] = [];
  let status = "SUBSCRIBED";
  const client = {
    realtime: {
      setAuth: async (token: string) => {
        log.push(`setAuth ${token}`);
      },
    },
    channel: (name: string, params?: { config?: { private?: boolean } }) => {
      log.push(`channel ${name} private=${params?.config?.private === true}`);
      const ch: Ch = {
        name,
        private: params?.config?.private === true,
        handlers: {},
        status: null,
        unsubscribed: 0,
        on(_k, opts, fn) {
          ch.handlers[opts.event] = fn;
          return ch;
        },
        subscribe(cb) {
          ch.status = cb;
          cb(status);
          return ch;
        },
        async unsubscribe() {
          ch.unsubscribed += 1;
          return "ok";
        },
      };
      channels.push(ch);
      return ch;
    },
  };
  return {
    channels,
    log,
    families,
    client,
    reset: (s = "SUBSCRIBED") => {
      channels.length = 0;
      log.length = 0;
      families.length = 0;
      status = s;
    },
    setStatus: (s: string) => {
      status = s;
    },
  };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: (family: string) => {
    rt.families.push(family);
    return rt.client;
  },
}));

import { renderIsland } from "@/components/__tests__/_hook-harness";
import {
  DIVISION_AUTH_BACKOFF_MS,
  DIVISION_TOKEN_REFRESH_MS,
  _resetDivisionRealtimeAuth,
  _setDivisionAuthRandom,
  acquireDivisionRealtime,
} from "@/lib/division-realtime-auth";
import { healthThresholds } from "../../core/tv-health";
import type { TvVisibility } from "../../core/use-tv-live";
import type { ChannelData } from "../types";
import {
  CHANNEL_READ_DEADLINE_MS,
  MIN_READ_GAP_MS,
  PAGE_IDLE_MS,
  PAGE_LIVE_MS,
  PUBLIC_REFRESH_MS,
  SAFETY_READ_MS,
  type ChannelFeed,
} from "../channel-clock";
import { PAGE_ANSWER_MS, usePageFeed, type PageFeedSeams } from "../use-page-feed";
import { channel, deck, onCourt, table } from "./_data";

type PageFeed = Extract<ChannelFeed, { kind: "page" }>;
const COMP = "c1";
const D1 = "d-0001";
const D2 = "d-0002";

/** The signed-in board: push where the org has it, otherwise its own cadence. */
const SIGNED_IN: PageFeed = { kind: "page", realtime: true, liveMs: PAGE_LIVE_MS, idleMs: PAGE_IDLE_MS, safetyMs: SAFETY_READ_MS };
/** The public Present screen: no push, one pace. */
const PUBLIC: PageFeed = { kind: "page", realtime: false, liveMs: PUBLIC_REFRESH_MS, idleMs: PUBLIC_REFRESH_MS, safetyMs: SAFETY_READ_MS };
const NO_PUSH: PageFeed = { ...SIGNED_IN, realtime: false };

let answer = 0;
/** The next answer's `generatedAt`: it moves with every real render of the channel's data. */
const stamp = (): string => {
  answer += 1;
  return new Date(Date.parse("2026-12-08T10:00:00.000Z") + answer * 1000).toISOString();
};
/** A channel read as the server returns it: a new `generatedAt` per answer. */
const dataOf = (ids: string[], over: Partial<ChannelData> = {}, live = false): ChannelData =>
  channel(
    ids.map((id) => deck(id, [table("s1")])),
    live ? [onCourt("f1", ids[0] ?? "d")] : [],
    { competitionId: COMP, generatedAt: stamp(), ...over },
  );

const door = { calls: [] as string[], answers: [] as { status: number; token?: string; divisionIds?: string[] }[], served: 0 };
function doorAnswers(...answers: typeof door.answers) {
  door.calls = [];
  door.served = 0;
  door.answers = answers;
}
async function fetchDoor(input: unknown) {
  door.calls.push(String(input));
  const a = door.answers[Math.min(door.served, door.answers.length - 1)]!;
  door.served += 1;
  if (a.status !== 200) return new Response(JSON.stringify({ ok: false }), { status: a.status });
  return new Response(JSON.stringify({ ok: true, data: { token: a.token, divisionIds: a.divisionIds, expiresAt: 0, url: "u", apikey: "k" } }), {
    status: 200,
  });
}

type P = { feed: PageFeed; data: ChannelData; refresh: () => void; seams?: PageFeedSeams };
function Probe({ feed, data, refresh, seams }: P) {
  const health = usePageFeed(feed, data, refresh, seams);
  return <i data-health={health} />;
}
const refreshes = { count: 0 };
/** The server behind `refresh` (`router.refresh()`, which hands back no promise): each refresh LANDS `takes` ms after it was asked, as
 *  a new `generatedAt` (Infinity: it never lands), or as the page the screen already had (`same`: the public page's cache). `most` is
 *  the most refreshes that were ever waiting for their answer at once: Next queues them one behind another, so each one waiting adds
 *  to the page's work. */
const server = { takes: 0, same: false, waiting: 0, most: 0 };
function mount(over: Partial<P> = {}) {
  const vis = { hidden: false, listeners: new Set<() => void>() };
  const visibility: TvVisibility = {
    hidden: () => vis.hidden,
    subscribe: (cb) => {
      vis.listeners.add(cb);
      return () => vis.listeners.delete(cb);
    },
  };
  const landings = new Set<ReturnType<typeof setTimeout>>();
  let latest!: P;
  const asked = () => {
    refreshes.count += 1;
    server.waiting += 1;
    server.most = Math.max(server.most, server.waiting);
    if (!Number.isFinite(server.takes)) return;
    const landing = setTimeout(() => {
      landings.delete(landing);
      server.waiting -= 1;
      latest = { ...latest, data: server.same ? latest.data : { ...latest.data, generatedAt: stamp() } };
      island.rerender(latest);
    }, server.takes);
    landings.add(landing);
  };
  latest = { feed: SIGNED_IN, data: dataOf([D1, D2]), refresh: asked, seams: { visibility }, ...over };
  const island = renderIsland<P>(Probe, latest, undefined, { hydrate: true });
  return {
    tree: island.tree,
    /** The props the screen was last rendered with, a landed refresh's data included. */
    get props() {
      return latest;
    },
    rerender: (next: P) => {
      latest = next;
      island.rerender(next);
    },
    unmount: () => {
      landings.forEach(clearTimeout);
      landings.clear();
      island.unmount();
    },
    health: () => (island.tree()[0]!.props as Record<string, string>)["data-health"]!,
    setHidden: (hidden: boolean) => {
      vis.hidden = hidden;
      for (const cb of [...vis.listeners]) cb();
    },
    /** A broadcast on the first division's channel (the screen must have joined it). */
    push: () => rt.channels[0]!.handlers.state_changed!(),
  };
}
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const settle = () => advance(0);

const ENV = process.env.NEXT_PUBLIC_SUPABASE_URL;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-08T10:00:00.000Z") });
  vi.stubGlobal("fetch", fetchDoor);
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co";
  _resetDivisionRealtimeAuth();
  // The backoff's jitter at its middle: every wait is exactly its rung.
  _setDivisionAuthRandom(() => 0.5);
  rt.reset();
  refreshes.count = 0;
  Object.assign(server, { takes: 0, same: false, waiting: 0, most: 0 });
  answer = 0;
  doorAnswers({ status: 200, token: "door-token-1", divisionIds: [D1, D2] });
});
afterEach(() => {
  _resetDivisionRealtimeAuth();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (ENV === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  else process.env.NEXT_PUBLIC_SUPABASE_URL = ENV;
});

describe("how often the page is read", () => {
  it("5 s while a match is in play and 10 s otherwise without push; public stays 45 s either way (to the millisecond)", async () => {
    let checked = 0;
    for (const [name, feed, live, ms] of [
      ["no push, idle", NO_PUSH, false, 10_000],
      ["no push, in play", NO_PUSH, true, 5_000],
      ["public, idle", PUBLIC, false, 45_000],
      ["public, in play", PUBLIC, true, 45_000],
    ] as const) {
      refreshes.count = 0;
      const screen = mount({ feed, data: dataOf([D1], {}, live) });
      await advance(ms - 1);
      expect(refreshes.count, `${name}: early`).toBe(0);
      await advance(1);
      expect(refreshes.count, `${name}: on time`).toBe(1);
      await advance(ms);
      expect(refreshes.count, `${name}: and again`).toBe(2);
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the pace follows the data: a match going live quickens the poll, and ending slows it", async () => {
    const screen = mount({ feed: NO_PUSH, data: dataOf([D1]) });
    await advance(PAGE_IDLE_MS);
    expect(refreshes.count).toBe(1);
    screen.rerender({ ...screen.props, data: dataOf([D1], {}, true) });
    await advance(PAGE_LIVE_MS);
    expect(refreshes.count).toBe(2);
    screen.rerender({ ...screen.props, data: dataOf([D1]) });
    await advance(PAGE_LIVE_MS);
    expect(refreshes.count, "idle again: not at 5 s").toBe(2);
    await advance(PAGE_IDLE_MS - PAGE_LIVE_MS);
    expect(refreshes.count).toBe(3);
    screen.unmount();
  });

  it("with push up the safety read is 60 s: nothing at the board's own pace, one refresh at 60 s", async () => {
    const screen = mount();
    await settle();
    expect(rt.channels).toHaveLength(2);
    await advance(SAFETY_READ_MS - 1);
    expect(refreshes.count, "the board's own poll ran on top of push").toBe(0);
    await advance(1);
    expect(refreshes.count).toBe(1);
    screen.unmount();
  });

  it("the page's refresh function changing identity (an inline arrow, every render) never restarts the poll or rejoins", async () => {
    const screen = mount({ feed: NO_PUSH });
    await advance(PAGE_IDLE_MS - 1);
    const next = vi.fn();
    screen.rerender({ ...screen.props, refresh: next });
    await advance(1);
    expect([refreshes.count, next.mock.calls.length], "the newest function is the one called, on the original schedule").toEqual([0, 1]);
    screen.unmount();
  });
});

describe("the division door and private topics (the old board's cases)", () => {
  it("a 200: the competition's door, setAuth first, one PRIVATE channel per division on the division client", async () => {
    mount();
    await settle();
    expect(door.calls).toEqual([`/api/v1/public/competitions/${COMP}/realtime-token`]);
    expect(rt.log[0]).toBe("setAuth door-token-1");
    expect(rt.log.slice(1).sort()).toEqual([`channel division:${D1} private=true`, `channel division:${D2} private=true`]);
    expect(new Set(rt.families)).toEqual(new Set(["division"]));
  });

  for (const status of [403, 404]) {
    it(`a ${status}: no setAuth, no channel, and the screen refreshes on its own poll`, async () => {
      doorAnswers({ status });
      mount();
      await settle();
      expect(door.calls).toHaveLength(1);
      expect(rt.log).toEqual([]);
      expect(rt.channels).toHaveLength(0);
      await advance(PAGE_IDLE_MS);
      expect(refreshes.count).toBe(1);
    });
  }

  it("a 503 at boot: the screen polls, the door is asked again at the first rung, and the topics join", async () => {
    doorAnswers({ status: 503 }, { status: 200, token: "door-token-late", divisionIds: [D1, D2] });
    mount();
    await settle();
    expect(door.calls).toHaveLength(1);
    expect(rt.channels).toHaveLength(0);
    await advance(DIVISION_AUTH_BACKOFF_MS[0] - 1);
    expect(door.calls).toHaveLength(1);
    await advance(1);
    expect(door.calls).toHaveLength(2);
    expect(rt.log[0]).toBe("setAuth door-token-late");
    expect(rt.channels).toHaveLength(2);
  });

  it("unmounted while the door is down: the retries stop", async () => {
    doorAnswers({ status: 503 });
    const screen = mount();
    await advance(DIVISION_AUTH_BACKOFF_MS[0]);
    const asked = door.calls.length;
    expect(asked).toBeGreaterThan(1);
    screen.unmount();
    await advance(DIVISION_AUTH_BACKOFF_MS.reduce((a, b) => a + b, 0) * 2);
    expect(door.calls).toHaveLength(asked);
  });

  it("realtime false asks the door nothing and polls at its own pace (positive pair)", async () => {
    mount({ feed: NO_PUSH });
    await advance(PAGE_IDLE_MS);
    expect(door.calls).toEqual([]);
    expect(refreshes.count).toBe(1);
  });

  it("the empty case: a competition with no divisions asks the door nothing and joins nothing", async () => {
    mount({ data: dataOf([]) });
    await advance(PAGE_IDLE_MS);
    expect(door.calls).toEqual([]);
    expect(rt.channels).toHaveLength(0);
    expect(refreshes.count).toBe(1);
  });

  it("both broadcast events refresh the screen, debounced into one refresh", async () => {
    mount();
    await settle();
    const ch = rt.channels[0]!;
    expect(Object.keys(ch.handlers).sort()).toEqual(["schedule_changed", "state_changed"]);
    ch.handlers.state_changed!();
    ch.handlers.schedule_changed!();
    await advance(999);
    expect(refreshes.count).toBe(0);
    await advance(1);
    expect(refreshes.count).toBe(1);
  });

  it("a push after the refresh function changed calls the NEWEST one", async () => {
    const screen = mount();
    await settle();
    const next = vi.fn();
    screen.rerender({ ...screen.props, refresh: next });
    rt.channels[0]!.handlers.state_changed!();
    await advance(1_000);
    expect([refreshes.count, next.mock.calls.length]).toEqual([0, 1]);
  });

  it("a division the token does not cover gets no channel (the poll covers it)", async () => {
    doorAnswers({ status: 200, token: "t", divisionIds: [D1] });
    mount();
    await settle();
    expect(rt.channels.map((c) => c.name)).toEqual([`division:${D1}`]);
  });

  it("a refresh that hands down the same divisions (a new array, a new refresh function) neither rejoins nor re-asks the door", async () => {
    const screen = mount();
    await settle();
    screen.rerender({ feed: { ...SIGNED_IN }, data: dataOf([D1, D2]), refresh: () => {} });
    await settle();
    expect(rt.channels).toHaveLength(2);
    expect(rt.channels.every((c) => c.unsubscribed === 0)).toBe(true);
    expect(door.calls).toHaveLength(1);
  });

  it("a CHANGED division set rejoins on the token already held: no second door call", async () => {
    const screen = mount({ data: dataOf([D1]) });
    await settle();
    screen.rerender({ ...screen.props, data: dataOf([D1, D2]) });
    await settle();
    expect(door.calls).toHaveLength(1);
    expect(rt.channels.filter((c) => c.unsubscribed === 0).map((c) => c.name).sort()).toEqual([`division:${D1}`, `division:${D2}`]);
  });

  it("CHANNEL_ERROR re-fetches the door after the backoff, and the screen rejoins on the fresh token", async () => {
    rt.setStatus("CHANNEL_ERROR");
    doorAnswers({ status: 200, token: "door-token-1", divisionIds: [D1] }, { status: 200, token: "door-token-2", divisionIds: [D1] });
    mount({ data: dataOf([D1]) });
    await settle();
    expect(door.calls).toHaveLength(1);

    rt.setStatus("SUBSCRIBED");
    await advance(DIVISION_AUTH_BACKOFF_MS[0]);
    await settle();
    expect(door.calls).toHaveLength(2);
    expect(rt.channels.map((c) => [c.name, c.unsubscribed])).toEqual([
      [`division:${D1}`, 1],
      [`division:${D1}`, 0],
    ]);
    expect(rt.log.indexOf("setAuth door-token-2")).toBeLessThan(rt.log.lastIndexOf(`channel division:${D1} private=true`));
  });

  it("the 50-minute refresh keeps the channels (nothing is left or rejoined)", async () => {
    doorAnswers({ status: 200, token: "door-token-1", divisionIds: [D1, D2] }, { status: 200, token: "door-token-2", divisionIds: [D1, D2] });
    mount();
    await settle();
    await advance(DIVISION_TOKEN_REFRESH_MS);
    expect(door.calls).toHaveLength(2);
    expect(rt.channels).toHaveLength(2);
    expect(rt.channels.every((c) => c.unsubscribed === 0)).toBe(true);
  });

  it("unmount lets every channel go, asks the door nothing more and leaves no timer", async () => {
    const screen = mount();
    await settle();
    screen.unmount();
    expect(rt.channels.every((c) => c.unsubscribed === 1)).toBe(true);
    await advance(2 * DIVISION_TOKEN_REFRESH_MS);
    expect(door.calls).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("unmounted before the door answers: the late session is handed back, and another competition can hold the client", async () => {
    const screen = mount();
    screen.unmount(); // the door's answer is still on its way
    await settle();
    expect(door.calls, "premise: the door was asked").toHaveLength(1);
    expect(rt.channels).toHaveLength(0);

    await advance(DIVISION_TOKEN_REFRESH_MS);
    expect(door.calls, "a refresh ran for a screen that has gone").toHaveLength(1);
    doorAnswers({ status: 200, token: "door-token-next", divisionIds: [D1] });
    expect(await acquireDivisionRealtime("c-0002")).not.toBeNull();
  });

  it("a channel that fails after SUBSCRIBED puts the screen back on its own pace while the door refuses to renew", async () => {
    doorAnswers({ status: 200, token: "door-token-1", divisionIds: [D1, D2] }, { status: 429 });
    mount();
    await settle();
    expect(rt.channels.map((c) => c.name)).toEqual([`division:${D1}`, `division:${D2}`]);

    // Premise: push is up, so nothing refreshes at the board's own pace.
    await advance(PAGE_IDLE_MS);
    expect(refreshes.count).toBe(0);
    // One channel fails; the door's renewal is refused (429), so nothing rejoins it.
    rt.channels[0]!.status!("CHANNEL_ERROR");
    await advance(PAGE_IDLE_MS - 1);
    expect(refreshes.count).toBe(0);
    await advance(1);
    expect(door.calls.length, "premise: the renewal was asked and refused").toBeGreaterThanOrEqual(2);
    expect(rt.channels, "premise: nothing rejoined").toHaveLength(2);
    expect(refreshes.count, "back on the 10 s poll with a dead channel").toBe(1);
  });
});

describe("a slow page never piles refreshes up (Next runs them one behind another)", () => {
  it("a match in play on a board without push, on a page that takes 12 s to render: one refresh at a time, the next asked once the last has landed", async () => {
    server.takes = 12_000;
    const screen = mount({ feed: NO_PUSH, data: dataOf([D1], {}, true) });
    await advance(40_000);
    // Asked on the 5 s tick at 5 s (landed 17 s), at 20 s (landed 32 s) and at 35 s; the ticks between find one still waiting.
    expect(refreshes.count).toBe(3);
    expect(server.most, "refreshes waiting at once").toBe(1);
    screen.unmount();
  });

  it("a server that never answers is asked again once the channel read's own deadline has passed, and not before", async () => {
    // The ticks line up with the deadline, so the boundary is exact.
    expect(CHANNEL_READ_DEADLINE_MS % PAGE_IDLE_MS, "premise: a tick falls on the deadline").toBe(0);
    server.takes = Infinity;
    const screen = mount({ feed: NO_PUSH });
    await advance(PAGE_IDLE_MS);
    expect(refreshes.count).toBe(1);
    await advance(CHANNEL_READ_DEADLINE_MS - 1);
    expect(refreshes.count, "three ticks went by with the first still unanswered").toBe(1);
    await advance(1);
    expect(refreshes.count, "the tick on the deadline asks again").toBe(2);
    await advance(CHANNEL_READ_DEADLINE_MS);
    expect(refreshes.count, "and again one deadline later").toBe(3);
    screen.unmount();
  });

  it("the public screen's cached page (the same generatedAt handed back) is asked again on its next 45 s tick, not held for good", async () => {
    // The ask must lapse before the next tick, or a cached answer would silence the screen.
    expect(PUBLIC_REFRESH_MS, "premise: the deadline is shorter than the public pace").toBeGreaterThanOrEqual(CHANNEL_READ_DEADLINE_MS);
    server.same = true;
    const screen = mount({ feed: PUBLIC });
    let checked = 0;
    for (const asked of [1, 2, 3]) {
      await advance(PUBLIC_REFRESH_MS);
      expect(refreshes.count, `tick ${asked}`).toBe(asked);
      checked++;
    }
    expect(checked).toBe(3);
    screen.unmount();
  });

  it("the device's clock being set (a day forward, a day back) neither frees an unanswered refresh early nor holds it past the deadline", async () => {
    let checked = 0;
    for (const step of [86_400_000, -86_400_000]) {
      refreshes.count = 0;
      server.takes = Infinity;
      const screen = mount({ feed: NO_PUSH });
      await advance(PAGE_IDLE_MS);
      expect(refreshes.count).toBe(1);
      vi.setSystemTime(Date.now() + step);
      await advance(CHANNEL_READ_DEADLINE_MS - 1);
      expect(refreshes.count, `clock moved ${step} ms: still inside the deadline`).toBe(1);
      await advance(1);
      expect(refreshes.count, `clock moved ${step} ms: on the deadline`).toBe(2);
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("coming back to a visible tab while a refresh is still waiting does not ask another", async () => {
    server.takes = Infinity;
    const screen = mount({ feed: NO_PUSH });
    await advance(PAGE_IDLE_MS);
    expect(refreshes.count).toBe(1);
    screen.setHidden(true);
    await advance(2_000);
    screen.setHidden(false);
    await settle();
    expect(refreshes.count).toBe(1);
    screen.unmount();
  });
});

describe("push reads (private topics)", () => {
  const joined = async () => {
    const screen = mount();
    await settle();
    expect(rt.channels, "premise: the screen joined").toHaveLength(2);
    return screen;
  };

  it("two pushes inside the minimum gap are two reads, the second held until the gap has passed", async () => {
    server.takes = 100;
    const screen = await joined();
    screen.push();
    await advance(1_000);
    expect(refreshes.count, "debounced into one read").toBe(1);
    await advance(200);
    screen.push();
    // Debounced to 2.2 s, but a read began at 1 s: the next may not begin before 1 s + the gap.
    await advance(MIN_READ_GAP_MS + 1_000 - 1_200 - 1);
    expect(refreshes.count, "held for the gap").toBe(1);
    await advance(1);
    expect(refreshes.count, "read when the gap is up").toBe(2);
    screen.unmount();
  });

  it("a push while a refresh is still waiting makes ONE more read, the moment that one lands, and none before", async () => {
    server.takes = 6_000;
    const screen = await joined();
    screen.push();
    await advance(1_000);
    expect(refreshes.count).toBe(1); // lands at 7 s
    await advance(2_000);
    screen.push();
    screen.push();
    await advance(3_999);
    expect(refreshes.count, "t = 6.999 s: the first is still being rendered").toBe(1);
    await advance(1);
    expect(refreshes.count, "t = 7 s: it landed, the pushes made one more read").toBe(2);
    await advance(CHANNEL_READ_DEADLINE_MS);
    expect(refreshes.count, "nothing is owed after that").toBe(2);
    expect(server.most, "refreshes waiting at once").toBe(1);
    screen.unmount();
  });

  it("the device's clock being set does not move a push's reads: a day forward does not free a waiting read, a day back does not hold the gap for ever", async () => {
    let checked = 0;
    for (const { step, takes, reads, why } of [
      { step: 86_400_000, takes: Infinity, reads: 1, why: "the first is still unanswered: the push is owed, not asked" },
      { step: -86_400_000, takes: 500, reads: 2, why: "the first landed long ago: the push reads after the gap" },
    ]) {
      refreshes.count = 0;
      server.takes = takes;
      rt.reset();
      _resetDivisionRealtimeAuth();
      const screen = await joined();
      screen.push();
      await advance(1_000);
      expect(refreshes.count, "premise: the first read").toBe(1);
      await advance(1_000);
      vi.setSystemTime(Date.now() + step);
      screen.push();
      await advance(1_000);
      expect(refreshes.count, `clock moved ${step} ms: ${why}`).toBe(reads);
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a read held for the minimum gap leaves with the screen", async () => {
    server.takes = 100;
    const screen = await joined();
    screen.push();
    await advance(1_000);
    await advance(200);
    screen.push();
    await advance(1_300);
    expect(refreshes.count, "premise: the second read is still held for the gap").toBe(1);
    screen.unmount();
    expect(vi.getTimerCount(), "no timer left").toBe(0);
    await advance(10_000);
    expect(refreshes.count).toBe(1);
  });

  it("a push every half second for 7 s still refreshes: the debounce gives way at its longest wait", async () => {
    server.takes = 50;
    const screen = await joined();
    for (let i = 0; i < 14; i++) {
      screen.push();
      await advance(500);
    }
    expect(refreshes.count, "reads at 3 s and 6 s of the burst, not none").toBe(2);
    screen.push();
    screen.unmount();
    expect(vi.getTimerCount(), "a read waiting on its debounce leaves with the screen").toBe(0);
  });
});

describe("a hidden tab", () => {
  it("is not polled: nothing is read while it is hidden, one read the moment it is back, then the pace goes on from there", async () => {
    const screen = mount({ feed: NO_PUSH });
    await advance(PAGE_IDLE_MS);
    expect(refreshes.count).toBe(1);
    screen.setHidden(true);
    await advance(10 * PAGE_IDLE_MS);
    expect(refreshes.count, "ten ticks hidden").toBe(1);
    screen.setHidden(false);
    await settle();
    expect(refreshes.count, "at once").toBe(2);
    await advance(PAGE_IDLE_MS - 1);
    expect(refreshes.count).toBe(2);
    await advance(1);
    expect(refreshes.count, "the poll is running again").toBe(3);
    screen.unmount();
  });

  it("is not read for a push that came while it was hidden, but is read once when it is back (not twice)", async () => {
    const screen = mount();
    await settle();
    screen.setHidden(true);
    screen.push();
    await advance(5_000);
    expect(refreshes.count).toBe(0);
    screen.setHidden(false);
    await settle();
    expect(refreshes.count).toBe(1);
    await advance(MIN_READ_GAP_MS + 2_000);
    expect(refreshes.count, "the push is not read a second time").toBe(1);
    screen.unmount();
  });

  it("a push waiting out its debounce when the tab is hidden is dropped: nothing is read in the background, and the next burst is debounced afresh", async () => {
    const screen = mount();
    await settle();
    screen.push();
    await advance(500);
    screen.setHidden(true);
    await advance(5_000);
    expect(refreshes.count).toBe(0);
    screen.setHidden(false);
    await settle();
    expect(refreshes.count, "the read on coming back").toBe(1);
    await advance(5_000);
    // The burst that was cut short at 0.5 s is over: this push is the first of a new one, read a debounce after it.
    screen.push();
    await advance(999);
    expect(refreshes.count, "debounced").toBe(1);
    await advance(1);
    expect(refreshes.count).toBe(2);
    screen.unmount();
  });

  it("a read held for the minimum gap is dropped when the tab is hidden", async () => {
    server.takes = 100;
    const screen = mount();
    await settle();
    screen.push();
    await advance(1_000);
    expect(refreshes.count).toBe(1);
    await advance(200);
    screen.push(); // debounced to 2.2 s, then held for the gap until 3 s
    await advance(1_300);
    screen.setHidden(true);
    await advance(5_000);
    expect(refreshes.count, "nothing at 3 s, hidden").toBe(1);
    screen.setHidden(false);
    await settle();
    expect(refreshes.count, "one read on coming back").toBe(2);
    await advance(MIN_READ_GAP_MS + 5_000);
    expect(refreshes.count).toBe(2);
    screen.unmount();
  });

  it("a read owed to a waiting one is dropped when the tab is hidden: it landing in the background reads nothing", async () => {
    server.takes = 6_000;
    const screen = mount();
    await settle();
    screen.push();
    await advance(1_000);
    expect(refreshes.count).toBe(1); // lands at 7 s
    await advance(2_000);
    screen.push(); // one is still waiting at 4 s, so one more is owed when it lands
    await advance(2_000);
    screen.setHidden(true);
    await advance(3_000); // landed at 7 s, while hidden
    expect(refreshes.count, "nothing read in the background").toBe(1);
    screen.setHidden(false);
    await settle();
    expect(refreshes.count, "one read on coming back, not two").toBe(2);
    await advance(MIN_READ_GAP_MS + 1_000);
    expect(refreshes.count).toBe(2);
    screen.unmount();
  });

  it("a screen that is visible when it starts reads nothing at once (positive pair)", async () => {
    const screen = mount({ feed: NO_PUSH });
    await settle();
    expect(refreshes.count).toBe(0);
    screen.unmount();
  });
});

describe("health: the age of the newest answer", () => {
  // No refresh in these cases is answered: the screen's health is judged on the answer it has.
  beforeEach(() => {
    server.takes = Infinity;
  });
  /** The screen as each kind of feed sets it up, and the pace its answers come at. */
  const SCREENS: { name: string; feed: PageFeed; cadence: number }[] = [
    { name: "signed in, no push, nothing in play", feed: NO_PUSH, cadence: PAGE_IDLE_MS },
    { name: "signed in, push up", feed: SIGNED_IN, cadence: SAFETY_READ_MS },
    { name: "public", feed: PUBLIC, cadence: PUBLIC_REFRESH_MS },
  ];

  it("goes stale then offline when no new answer arrives, and back to live on one, at each feed's own thresholds", async () => {
    let checked = 0;
    for (const s of SCREENS) {
      vi.setSystemTime(Date.parse("2026-12-08T10:00:00.000Z"));
      const { staleMs, offlineMs } = healthThresholds(s.cadence);
      const stale = staleMs + PAGE_ANSWER_MS;
      const offline = offlineMs + PAGE_ANSWER_MS;
      const screen = mount({ feed: s.feed });
      await settle();
      expect(screen.health(), `${s.name}: at the start`).toBe("live");
      await advance(stale - 1);
      expect(screen.health(), `${s.name}: just before stale`).toBe("live");
      await advance(1);
      expect(screen.health(), `${s.name}: stale`).toBe("stale");
      await advance(offline - stale - 1);
      expect(screen.health(), `${s.name}: just before offline`).toBe("stale");
      await advance(1);
      expect(screen.health(), `${s.name}: offline`).toBe("offline");
      // A refresh that returns the SAME answer is no proof of life.
      screen.rerender({ ...screen.props, data: { ...screen.props.data } });
      await advance(1_000);
      expect(screen.health(), `${s.name}: the same generatedAt again`).toBe("offline");
      // A new answer is, and its own clock starts afresh.
      const fresh = dataOf([D1, D2]);
      screen.rerender({ ...screen.props, data: fresh });
      await settle();
      expect(screen.health(), `${s.name}: a new answer`).toBe("live");
      await advance(stale - 1);
      expect(screen.health(), `${s.name}: the new answer's own clock`).toBe("live");
      await advance(1);
      expect(screen.health(), `${s.name}: and stale again`).toBe("stale");
      screen.unmount();
      expect(vi.getTimerCount(), `${s.name}: nothing left running`).toBe(0);
      checked++;
    }
    expect(checked).toBe(SCREENS.length);
  });

  it("the device's clock being set (a day forward, a day back) does not move the verdict: the age is measured on a monotonic clock", async () => {
    let checked = 0;
    for (const step of [86_400_000, -86_400_000]) {
      const { staleMs, offlineMs } = healthThresholds(PAGE_IDLE_MS);
      const stale = staleMs + PAGE_ANSWER_MS;
      const offline = offlineMs + PAGE_ANSWER_MS;
      const screen = mount({ feed: NO_PUSH });
      await advance(1_000);
      vi.setSystemTime(Date.now() + step);
      await advance(stale - 1_000 - 1);
      expect(screen.health(), `clock moved ${step} ms: just before stale`).toBe("live");
      await advance(1);
      expect(screen.health(), `clock moved ${step} ms: stale on time`).toBe("stale");
      await advance(offline - stale - 1);
      expect(screen.health(), `clock moved ${step} ms: just before offline`).toBe("stale");
      await advance(1);
      expect(screen.health(), `clock moved ${step} ms: offline on time`).toBe("offline");
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a healthy public screen is never stale: its answers come on its own 45 s pace, and the cached page's first new answer lands inside the grace", async () => {
    const screen = mount({ feed: PUBLIC });
    let checked = 0;
    // The page is cached for 30 s on the server, so a refresh at 45 s may still get the old page and the new one only at 90 s.
    for (const at of [PUBLIC_REFRESH_MS, 2 * PUBLIC_REFRESH_MS]) {
      await advance(at - (checked === 0 ? 0 : PUBLIC_REFRESH_MS));
      expect(screen.health()).toBe("live");
      checked++;
    }
    screen.rerender({ ...screen.props, data: dataOf([D1, D2]) });
    await settle();
    expect(checked).toBe(2);
    expect(screen.health()).toBe("live");
    screen.unmount();
  });
});
