// Hall TV court screens, plan Task 6a: the live transport of a court WALL, through the real hook on fake timers. The shared rules (no
// interval while push is up, the poll when it is off, health, midnight, hidden tab) are proved once through the court's hook
// (`use-court-live.test.tsx`: `useTvLive` is one function); what is the WALL's own is proved here, from the owner's rulings
// (spec §5.6 "the wall uses the division nudge across the divisions its courts touch", §6c ruling 1) and the dispatch:
//   (a) it listens to `division:{id}` for EVERY division its courts touch, by the competition's id: one subscription for the whole set;
//   (b) the same set in any order is the same subscription; a division joining or leaving the wall is a new one;
//   (c) a wall with nothing placed (no division, no competition) has nothing to hear: the slow read, no channel, never `replaced`;
//   (d) no push (off, or refused): the 10 s poll, 5 s while any court is live (owner, 2026-12-07); (e) a revoked wall link is `replaced`.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { CourtState, CourtView, WallView } from "@/server/tv/court-view";
import type { ChannelEvents } from "@/components/overlay/live/overlay-live-transport";
import { useWallLive, type WallLiveInit } from "../use-wall-live";
import { IDLE_POLL_MS, LIVE_POLL_MS, POLL_MS, type TvLiveDeps } from "../use-tv-live";
import type { TvTarget } from "../tv-transport";
import { intervalLedger } from "./_live-rig";

const NOW = Date.parse("2026-12-07T10:00:00.000Z");
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const wallOf = (over: Partial<WallView> = {}): WallView => ({
  state: "ready",
  courts: [],
  competitionId: "comp-1",
  competitionName: "Spring Open",
  realtime: true,
  divisionIds: ["dv-b", "dv-a"],
  nextRefreshAt: null,
  sponsor: null,
  ...over,
});
const UNAVAILABLE_WALL = (): WallView => wallOf({ state: "unavailable", competitionId: "", competitionName: "", realtime: false, divisionIds: [] });

function fakes() {
  const server = { view: wallOf() };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const read = vi.fn(async (_code: string, _signal?: AbortSignal) => ({ view: server.view, scoring: null, serverTime: new Date(Date.now()).toISOString() }));
  const channels: { target: TvTarget; on: ChannelEvents; close: ReturnType<typeof vi.fn> }[] = [];
  const connect = vi.fn(async (target: TvTarget, on: ChannelEvents) => {
    const close = vi.fn();
    channels.push({ target, on, close });
    return close;
  });
  const visibility = { hidden: () => false, subscribe: () => () => {} };
  const deps: Partial<TvLiveDeps<WallView>> = { read, connect, visibility, now: () => Date.now(), random: () => 0.5 };
  return { server, read, connect, channels, deps, current: () => channels.at(-1)! };
}

type P = { init: WallLiveInit; realtime: boolean; deps: Partial<TvLiveDeps<WallView>> };
function Probe({ init, realtime, deps }: P) {
  const live = useWallLive(init, { code: "WALLCODE", realtime }, deps);
  return <i data-state={live.view.state} data-divisions={live.view.divisionIds.join(",")} data-replaced={String(live.replaced)} data-health={live.health} />;
}
function mount(f: ReturnType<typeof fakes>, o: { init?: WallView; realtime?: boolean } = {}) {
  const island = renderIsland<P>(Probe, { init: { view: o.init ?? f.server.view }, realtime: o.realtime ?? true, deps: f.deps });
  const seen = () => island.tree()[0]!.props as Record<string, string>;
  return { ...island, state: () => seen()["data-state"]!, divisions: () => seen()["data-divisions"]!, replaced: () => seen()["data-replaced"] === "true", health: () => seen()["data-health"]! };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("useWallLive", () => {
  it("listens to the competition's divisions as ONE target (sorted), reads on a nudge, and holds no interval while it is joined", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.current().target).toEqual({ kind: "divisions", competitionId: "comp-1", divisionIds: ["dv-a", "dv-b"] });
    f.current().on.joined();
    await settle();
    expect(f.read, "the join's read").toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledWith("WALLCODE", expect.any(AbortSignal));

    f.current().on.changed();
    await settle();
    expect(f.read, "a nudge anywhere in the divisions: one read of the whole wall").toHaveBeenCalledTimes(2);
    await advance(5 * 60_000);
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(ledger.made, "no polling while push is up").toEqual([]);
    screen.unmount();
    expect(f.channels[0]!.close).toHaveBeenCalledTimes(1);
  });

  it("the same divisions in another order are the same subscription; a division added to the wall, or taken off it, is a new one (the old one let go)", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();

    f.server.view = wallOf({ divisionIds: ["dv-a", "dv-b"] }); // reordered
    f.current().on.changed();
    await settle();
    expect(f.connect, "reordering is not a change").toHaveBeenCalledTimes(1);

    f.server.view = wallOf({ divisionIds: ["dv-a", "dv-b", "dv-c"] });
    const first = f.current();
    first.on.changed();
    await settle();
    expect(screen.divisions()).toBe("dv-a,dv-b,dv-c");
    expect(first.close, "the old set is let go").toHaveBeenCalledTimes(1);
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(f.current().target).toEqual({ kind: "divisions", competitionId: "comp-1", divisionIds: ["dv-a", "dv-b", "dv-c"] });

    f.current().on.joined();
    await settle();
    f.server.view = wallOf({ divisionIds: ["dv-c"] });
    f.current().on.changed();
    await settle();
    expect(f.connect.mock.calls.map((c) => (c[0] as { divisionIds: readonly string[] }).divisionIds)).toEqual([["dv-a", "dv-b"], ["dv-a", "dv-b", "dv-c"], ["dv-c"]]);
    screen.unmount();
  });

  it("a wall with nothing placed on its courts has nothing to hear: no channel, the slow read, and a division placed later is picked up and subscribed", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = wallOf({ divisionIds: [] });
    const screen = mount(f);
    await settle();
    expect(f.connect).not.toHaveBeenCalled();
    expect(ledger.made).toEqual([IDLE_POLL_MS]);
    expect(screen.replaced(), "a wall that never showed anything is not 'replaced'").toBe(false);

    f.server.view = wallOf({ divisionIds: ["dv-a"] });
    await advance(IDLE_POLL_MS);
    expect(screen.divisions()).toBe("dv-a");
    expect(f.connect).toHaveBeenCalledWith({ kind: "divisions", competitionId: "comp-1", divisionIds: ["dv-a"] }, expect.anything(), expect.anything());
    f.current().on.joined();
    await settle();
    expect(ledger.live.size, "joined: the slow read is let go").toBe(0);
    screen.unmount();
  });

  it("a wall whose view names no competition (the neutral answer's empty id) cannot be subscribed even with divisions on it (the door is keyed by competition)", async () => {
    const f = fakes();
    f.server.view = wallOf({ competitionId: "", divisionIds: ["dv-a"] });
    const screen = mount(f);
    await settle();
    expect(f.connect).not.toHaveBeenCalled();
    screen.unmount();
  });

  it("push off: the 10 s poll and no subscription, through three polls", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = wallOf({ realtime: false });
    const screen = mount(f, { realtime: false });
    await settle();
    await advance(3 * POLL_MS);
    expect(f.connect).not.toHaveBeenCalled();
    expect(f.read).toHaveBeenCalledTimes(3);
    expect(ledger.made).toEqual([POLL_MS]);
    screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  // The hook reads a cell's state and nothing else of it.
  const courts = (...states: CourtState[]) => wallOf({ realtime: false, courts: states.map((state) => ({ state }) as unknown as CourtView) });

  it("push off: any one court in play quickens the wall to 5 s, and the last one finishing slows it back; an answer that keeps the cadence rebuilds nothing", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = courts("upnext", "upnext", "standings");
    const screen = mount(f, { realtime: false });
    await settle();
    const steps: { next: WallView; after: number; cadence: number }[] = [
      { next: courts("upnext", "upnext", "live"), after: POLL_MS, cadence: LIVE_POLL_MS },
      { next: courts("live", "upnext", "live"), after: LIVE_POLL_MS, cadence: LIVE_POLL_MS },
      { next: courts("live", "standings", "standings"), after: LIVE_POLL_MS, cadence: LIVE_POLL_MS },
      { next: courts("standings", "standings", "upnext"), after: LIVE_POLL_MS, cadence: POLL_MS },
      { next: courts(), after: POLL_MS, cadence: POLL_MS },
    ];
    let reads = 0;
    for (const [i, step] of steps.entries()) {
      f.server.view = step.next;
      await advance(step.after - 1);
      expect(f.read, `step ${i}: not before its time`).toHaveBeenCalledTimes(reads);
      await advance(1);
      reads += 1;
      expect(f.read, `step ${i}`).toHaveBeenCalledTimes(reads);
      expect(ledger.made.at(-1), `step ${i}: the cadence in force`).toBe(step.cadence);
    }
    expect(reads).toBe(5);
    expect(ledger.made).toEqual([POLL_MS, LIVE_POLL_MS, POLL_MS]);
    expect(ledger.peak()).toBe(1);
    screen.unmount();
  });

  it("push asked for and refused: a wall with a court in play polls at 5 s, and at 10 s once none is", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.connect.mockRejectedValue(new Error("a private competition"));
    f.server.view = { ...courts("upnext", "live"), realtime: true };
    const screen = mount(f);
    await settle();
    expect(ledger.made).toEqual([LIVE_POLL_MS]);
    f.server.view = { ...courts("upnext", "standings"), realtime: true };
    await advance(LIVE_POLL_MS);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(ledger.made).toEqual([LIVE_POLL_MS, POLL_MS]);
    screen.unmount();
  });

  it("push off: a wall rendered with a match already in play starts at 5 s, before any read", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = courts("standings", "live");
    const screen = mount(f, { realtime: false });
    await settle();
    expect(f.read).not.toHaveBeenCalled();
    expect(ledger.made).toEqual([LIVE_POLL_MS]);
    screen.unmount();
  });

  it("a revoked wall link (the answer turns unavailable after it showed courts): replaced, the channel let go, the slow read; back to ready, no longer replaced", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const channel = f.current();
    f.server.view = UNAVAILABLE_WALL();
    channel.on.changed();
    await settle();
    expect(screen.state()).toBe("unavailable");
    expect(screen.replaced()).toBe(true);
    expect(channel.close).toHaveBeenCalledTimes(1);
    expect(ledger.made.at(-1)).toBe(IDLE_POLL_MS);
    expect(ledger.live.size).toBe(1);

    f.server.view = wallOf();
    await advance(IDLE_POLL_MS);
    expect(screen.state()).toBe("ready");
    expect(screen.replaced()).toBe(false);
    screen.unmount();
  });
});
