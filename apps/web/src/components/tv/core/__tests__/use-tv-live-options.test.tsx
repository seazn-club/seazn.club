// The three options the hall TV channel adds to the TV screens' live hook (hall TV slideshow, Task 6): `safetyMs` (a read now and
// then while push is healthy), `minGapMs` (reads never start closer together) and `deadlineMs` (how long a read may take: a channel
// read builds decks, and may take far longer than a court's). The numbers come from the plan's Global Constraints (a safety read
// every 60 s), the dispatch (the channel's deadline well above the court screens' 8 s) and the server's own deck limit. The court
// screens pass none of the three, and `use-court-live.test.tsx` holds what they do without them; each case here has its twin
// without the option, so the difference is the option's.
// Sport: the transport is sport-free (it reads `state` and `nextRefreshAt` only).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { ChannelEvents } from "@/components/overlay/live/overlay-live-transport";
import { STALE_AFTER_MS } from "../tv-health";
import type { TvTarget } from "../tv-transport";
import { IDLE_POLL_MS, READ_DEADLINE_MS, READ_RETRY_MS, useTvLive, type TvLiveDeps, type TvLiveOptions } from "../use-tv-live";
import { intervalLedger } from "./_live-rig";

type View = { state: string; nextRefreshAt: string | null; n: number };

const NOW = Date.parse("2026-12-08T10:00:00.000Z");
const SAFETY = 60_000;
const GAP = 2_000;
const TARGET: TvTarget = { kind: "divisions", competitionId: "c1", divisionIds: ["d1"] };
const targetOf = (): TvTarget => TARGET;
const liveOf = () => false;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function fakes() {
  const server = { n: 0, fail: false, takesMs: 0 };
  const starts: number[] = [];
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const read = vi.fn(async (_code: string, signal?: AbortSignal) => {
    starts.push(Date.now() - NOW);
    if (server.takesMs > 0) await new Promise((done) => setTimeout(done, server.takesMs));
    if (server.fail) throw new Error("offline");
    server.n += 1;
    return { view: { state: "on_air", nextRefreshAt: null, n: server.n } as View, scoring: null, serverTime: new Date().toISOString() };
  });
  const channels: { on: ChannelEvents; close: ReturnType<typeof vi.fn> }[] = [];
  const connect = vi.fn(async (_t: TvTarget, on: ChannelEvents) => {
    const close = vi.fn();
    channels.push({ on, close });
    return close;
  });
  const vis = { hidden: false, listeners: new Set<() => void>() };
  const visibility = {
    hidden: () => vis.hidden,
    subscribe: (cb: () => void) => {
      vis.listeners.add(cb);
      return () => vis.listeners.delete(cb);
    },
  };
  const setHidden = (hidden: boolean) => {
    vis.hidden = hidden;
    for (const cb of [...vis.listeners]) cb();
  };
  const deps: Partial<TvLiveDeps<View>> = { read, connect, visibility, now: () => Date.now(), random: () => 0.5 };
  return { server, read, starts, connect, channels, deps, setHidden, current: () => channels.at(-1)! };
}

type Extra = Pick<TvLiveOptions<View>, "safetyMs" | "minGapMs" | "deadlineMs">;
type P = { deps: Partial<TvLiveDeps<View>>; realtime: boolean; extra: Extra };
function Probe({ deps, realtime, extra }: P) {
  const live = useTvLive<View>(
    { view: { state: "on_air", nextRefreshAt: null, n: 0 } },
    { code: "ABCDEFGH", realtime, targetOf, liveOf, ...extra },
    deps,
  );
  return <i data-n={live.view.n} data-health={live.health} />;
}
function mount(f: ReturnType<typeof fakes>, extra: Extra = {}, realtime = true) {
  const island = renderIsland<P>(Probe, { deps: f.deps, realtime, extra });
  const seen = () => island.tree()[0]!.props as Record<string, unknown>;
  return { ...island, n: () => seen()["data-n"] as number, health: () => seen()["data-health"] as string };
}
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const settle = () => advance(0);
/** A heartbeat every 10 s, as the connector's keepalive sends: a quiet channel is not a dead one. */
async function quiet(f: ReturnType<typeof fakes>, ms: number) {
  for (let at = 0; at < ms; at += 10_000) {
    await advance(Math.min(10_000, ms - at));
    f.current().on.heard();
  }
}

describe("safetyMs: a read while push is healthy", () => {
  it("a joined screen reads every 60 s, on one interval; without the option a joined screen never polls (the court contract)", async () => {
    const counts: Record<string, number> = {};
    for (const [name, extra] of [["with", { safetyMs: SAFETY }], ["without", {}]] as const) {
      vi.setSystemTime(NOW);
      const ledger = intervalLedger();
      const f = fakes();
      const screen = mount(f, extra);
      await settle();
      f.current().on.joined();
      await settle();
      expect(f.read, `${name}: the join's read`).toHaveBeenCalledTimes(1);
      await quiet(f, 5 * SAFETY);
      counts[name] = f.read.mock.calls.length - 1;
      expect(screen.health(), name).toBe("live");
      expect(ledger.made, `${name}: the intervals made`).toEqual(name === "with" ? [SAFETY] : []);
      expect(ledger.peak(), `${name}: never two at once`).toBe(name === "with" ? 1 : 0);
      screen.unmount();
      expect(vi.getTimerCount(), `${name}: nothing left running`).toBe(0);
      vi.restoreAllMocks();
    }
    expect(counts).toEqual({ with: 5, without: 0 });
  });

  it("stops when the channel leaves (the poll takes over) and starts again on the rejoin, over two rounds", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f, { safetyMs: SAFETY });
    await settle();
    let rounds = 0;
    for (let i = 0; i < 2; i++) {
      f.current().on.joined();
      await settle();
      f.current().on.left();
      await advance(10_000); // the channel's grace: the poll starts
      f.current().on.joined();
      await settle();
      rounds++;
    }
    expect(rounds).toBe(2);
    expect(ledger.live.size, "one interval after the sequence").toBe(1);
    expect(ledger.made.at(-1)).toBe(SAFETY);
    expect(ledger.peak()).toBe(1);
    screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("a screen with no push keeps its own cadence: the option is only for a joined channel", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f, { safetyMs: SAFETY }, false);
    await advance(30_000);
    expect(ledger.made).toEqual([10_000]);
    expect(f.read).toHaveBeenCalledTimes(3);
    screen.unmount();
  });

  it("a hidden tab runs no safety read; coming back makes one and re-arms it", async () => {
    const f = fakes();
    const screen = mount(f, { safetyMs: SAFETY });
    await settle();
    f.current().on.joined();
    await settle();
    f.setHidden(true);
    await advance(5 * SAFETY);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.setHidden(false);
    await settle();
    expect(f.read).toHaveBeenCalledTimes(2);
    await quiet(f, SAFETY);
    expect(f.read).toHaveBeenCalledTimes(3);
    screen.unmount();
  });

  it("a failed read on a joined screen is still retried on the ladder, not left until the next safety read", async () => {
    const f = fakes();
    const screen = mount(f, { safetyMs: SAFETY });
    await settle();
    f.server.fail = true;
    f.current().on.joined();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    await advance(READ_RETRY_MS[0]);
    expect(f.read, "the first rung").toHaveBeenCalledTimes(2);
    screen.unmount();
  });

  it("a joined screen's silence is judged by its heartbeat, not by the safety read's slower pace", async () => {
    const f = fakes();
    const screen = mount(f, { safetyMs: SAFETY });
    await settle();
    f.current().on.joined();
    await settle();
    await advance(STALE_AFTER_MS);
    expect(screen.health(), "no heartbeat for the stale threshold").toBe("stale");
    screen.unmount();
  });
});

describe("idleMs: a push screen with nothing to listen to", () => {
  it("reads at its own pace; without the option its first read is at IDLE_POLL_MS", async () => {
    for (const [extra, every] of [[{ idleMs: 10_000 }, 10_000], [{}, IDLE_POLL_MS]] as const) {
      const f = fakes();
      const Idle = () => (useTvLive<View>({ view: { state: "on_air", nextRefreshAt: null, n: 0 } }, { code: "ABCDEFGH", realtime: true, targetOf: () => null, liveOf, ...extra }, f.deps), <i />);
      const island = renderIsland(Idle, {});
      await advance(every - 1);
      expect(f.read, `${every}: not yet`).not.toHaveBeenCalled();
      await advance(1);
      expect(f.read, `${every}: now`).toHaveBeenCalledTimes(1);
      island.unmount();
    }
  });
});

describe("minGapMs: reads never start closer", () => {
  /** Ten nudges 150 ms apart, each after the last read has landed: 1.5 s in all. */
  async function tenNudges(extra: Extra) {
    const f = fakes();
    const screen = mount(f, extra);
    await settle();
    let nudges = 0;
    for (let i = 0; i < 10; i++) {
      f.current().on.changed();
      await advance(150);
      nudges++;
    }
    await advance(GAP);
    expect(nudges).toBe(10);
    return { f, screen };
  }

  it("ten nudges inside 2 s make at most two reads, the second the moment the gap is up; without the option each one reads", async () => {
    const gapped = await tenNudges({ minGapMs: GAP });
    expect(gapped.f.starts).toEqual([0, GAP]);
    expect(gapped.screen.n(), "the last answer is on screen").toBe(2);
    gapped.screen.unmount();
    vi.setSystemTime(NOW);
    const plain = await tenNudges({});
    expect(plain.f.read, "the positive pair").toHaveBeenCalledTimes(10);
    plain.screen.unmount();
  });

  it("a nudge after a quiet gap reads at once, and one during a slow read waits for the gap after it started", async () => {
    const f = fakes();
    const screen = mount(f, { minGapMs: GAP });
    await settle();
    f.current().on.changed();
    await advance(GAP + 500);
    f.current().on.changed();
    await settle();
    expect(f.starts).toEqual([0, GAP + 500]);
    f.server.takesMs = 500;
    await advance(GAP);
    const slow = GAP + 500 + GAP;
    f.current().on.changed();
    await advance(100);
    f.current().on.changed(); // lands while that read is in flight
    await advance(GAP);
    expect(f.starts.slice(2)).toEqual([slow, slow + GAP]);
    screen.unmount();
  });

  it("holds across a change of what is listened to: the new channel's join read waits too", async () => {
    const f = fakes();
    let divisions = ["d1"];
    const read = f.read.getMockImplementation()!;
    f.read.mockImplementation(async (code, signal) => {
      const answer = await read(code, signal);
      return { ...answer, view: { ...answer.view, ids: divisions } as View };
    });
    const island = renderIsland(
      function Moving() {
        const live = useTvLive<View & { ids?: string[] }>(
          { view: { state: "on_air", nextRefreshAt: null, n: 0 } },
          {
            code: "ABCDEFGH",
            realtime: true,
            targetOf: (v) => ({ kind: "divisions", competitionId: "c1", divisionIds: v.ids ?? ["d1"] }),
            liveOf,
            minGapMs: GAP,
          },
          f.deps as never,
        );
        return <i data-n={live.view.n} />;
      },
      {},
    );
    await settle();
    divisions = ["d1", "d2"];
    f.current().on.changed();
    await settle();
    expect(f.connect, "the target moved, so the channel was rejoined").toHaveBeenCalledTimes(2);
    f.current().on.joined();
    await advance(GAP);
    expect(f.starts).toEqual([0, GAP]);
    island.unmount();
  });

  it("a read still owed when the screen goes is let go: no timer, no read", async () => {
    const f = fakes();
    const screen = mount(f, { minGapMs: GAP });
    await settle();
    f.current().on.changed();
    await settle();
    f.current().on.changed();
    screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(10 * GAP);
    expect(f.read).toHaveBeenCalledTimes(1);
  });
});

describe("deadlineMs: how long a read may take", () => {
  it("a 15 s read lands under a 30 s deadline; without the option it is abandoned at the court's 8 s", async () => {
    const landed: Record<string, number> = {};
    for (const [name, extra] of [["with", { deadlineMs: 30_000 }], ["without", {}]] as const) {
      vi.setSystemTime(NOW);
      const f = fakes();
      f.server.takesMs = 15_000;
      const screen = mount(f, extra);
      await settle();
      f.current().on.changed();
      await advance(READ_DEADLINE_MS);
      expect(f.read.mock.calls[0]![1]!.aborted, name).toBe(name === "without");
      await advance(15_000 - READ_DEADLINE_MS);
      landed[name] = screen.n();
      screen.unmount();
    }
    expect(landed).toEqual({ with: 1, without: 0 });
  });

  it("a read past its own deadline still fails", async () => {
    const f = fakes();
    f.server.takesMs = 120_000;
    const screen = mount(f, { deadlineMs: 30_000 });
    await settle();
    f.current().on.changed();
    await advance(30_000);
    expect(f.read.mock.calls[0]![1]!.aborted).toBe(true);
    expect(screen.n()).toBe(0);
    screen.unmount();
  });
});
