// Hall TV court screens, plan Task 6a: the live transport of a court screen, through the real hook on fake timers with a fake read and a
// fake channel (the overlay hook's seam: `overrides`). The rules under test come from the owner's rulings (spec §6c: orgs with
// `realtime` get push and NO polling, the rest a 10 s poll) and the dispatch, never from the hook:
//   (a) push on: ONE subscription to the CURRENT fixture's channel, resubscribed when the fixture on the court changes, a nudge makes
//       ONE read, and while the channel is joined there is NO interval timer at all (anti-vacuity: the nudge did produce a read);
//   (b) push off: a 10 s interval read and NO subscription, never two intervals at once;
//   (c) a feed that goes quiet reads "stale" at the overlay's own threshold, then "offline", and a good read brings it back;
//   (d) `replaced`: the screen WAS showing a view and now gets `unavailable`;
//   (e) the venue's midnight is a clock event nothing pushes, so the view's `nextRefreshAt` is a one-shot re-read, measured on the
//       SERVER's clock (a TV with the wrong date still reads at midnight);
//   (f) a hidden tab does nothing and a visible one catches up with one read; unmount leaves no timer and no channel.
// Sport: the transport is sport-free (a court view carries a sport key it never reads); the rig's court is badminton, the one design.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { CourtView } from "@/server/tv/court-view";
import type { TvScoring } from "@/server/tv/view-endpoint";
import { matchOf } from "../../designs/__tests__/_frame";
import { STALE_AFTER_MS } from "@/components/overlay/live/overlay-health";
import type { ChannelEvents } from "@/components/overlay/live/overlay-live-transport";
import { useCourtLive, type CourtLiveInit } from "../use-court-live";
import { MIDNIGHT_SLACK_MS, MIN_MIDNIGHT_GAP_MS } from "../tv-midnight";
import {
  IDLE_POLL_MS,
  LIVE_POLL_MS,
  POLL_MS,
  READ_DEADLINE_MS,
  READ_RETRY_MS,
  RECONNECT_JITTER,
  RECONNECT_MS,
  type TvLiveDeps,
} from "../use-tv-live";
import { OFFLINE_AFTER_MS } from "../tv-health";
import { courtTargetOf } from "../use-court-live";
import type { TvTarget } from "../tv-transport";
import { intervalLedger } from "./_live-rig";

const NOW = Date.parse("2026-12-07T10:00:00.000Z");
const HOUR = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const viewOf = (over: Partial<CourtView> = {}): CourtView => ({
  state: "live",
  sportKey: "badminton",
  courtName: "Court 3",
  match: matchOf(),
  realtime: true,
  palette: { sportKey: "badminton" },
  scoringQr: { enabled: false, fixtureId: null },
  // A court of ONE channel unless a test says otherwise: no competition, no divisions (`REAL_COURT` below is the realistic one).
  competitionId: "",
  divisionIds: [],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
  ...over,
});
const withMatch = (fixtureId: string, over: Partial<CourtView> = {}): CourtView => viewOf({ match: matchOf({ fixtureId }), ...over });
const NO_MATCH = (): CourtView => viewOf({ state: "standings", match: null });
const UNAVAILABLE = (): CourtView => viewOf({ state: "unavailable", match: null, sportKey: "generic", courtName: "", divisionIds: [] });

/** A server whose answer is whatever `server.view` is when the read is MADE, on its own clock (`skewMs` ahead of the device's). */
function fakes(opts: { skewMs?: number } = {}) {
  const server = {
    view: viewOf(),
    scoring: null as TvScoring | null,
    fail: false,
    skewMs: opts.skewMs ?? 0,
    gate: null as Promise<void> | null,
    /** The request never answers (a hung connection): the hook's deadline is the only thing that ends it. */
    hang: false,
  };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const read = vi.fn(async (_code: string, _signal?: AbortSignal) => {
    if (server.gate) await server.gate;
    if (server.hang) await new Promise<never>(() => {});
    if (server.fail) throw new Error("offline");
    return { view: server.view, scoring: server.scoring, serverTime: new Date(Date.now() + server.skewMs).toISOString() };
  });
  const channels: { target: TvTarget; on: ChannelEvents; signal: AbortSignal | undefined; close: ReturnType<typeof vi.fn> }[] = [];
  const connectBehaviour = { reject: false as boolean | number };
  const connect = vi.fn(async (target: TvTarget, on: ChannelEvents, signal?: AbortSignal) => {
    if (connectBehaviour.reject === true) throw new Error("no push");
    if (typeof connectBehaviour.reject === "number" && connectBehaviour.reject > 0) {
      connectBehaviour.reject -= 1;
      throw new Error("no push yet");
    }
    const close = vi.fn();
    channels.push({ target, on, signal, close });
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
  const deps: Partial<TvLiveDeps<CourtView>> = { read, connect, visibility, now: () => Date.now(), random: () => 0.5 };
  return { server, read, connect, connectBehaviour, channels, deps, setHidden, vis, current: () => channels.at(-1)! };
}

type P = { init: CourtLiveInit; realtime: boolean; deps: Partial<TvLiveDeps<CourtView>>; code?: string };
function Probe({ init, realtime, deps, code = "ABCDEFGH" }: P) {
  const live = useCourtLive(init, { code, realtime }, deps);
  return (
    <i
      data-health={live.health}
      data-state={live.view.state}
      data-fixture={live.view.match?.fixtureId ?? "none"}
      data-scoring={live.scoring ? `${live.scoring.fixtureId}|${live.scoring.path}` : "none"}
      data-replaced={String(live.replaced)}
    />
  );
}
function mount(f: ReturnType<typeof fakes>, o: { init?: CourtLiveInit; realtime?: boolean } = {}) {
  const island = renderIsland<P>(Probe, { init: o.init ?? { view: f.server.view }, realtime: o.realtime ?? true, deps: f.deps });
  const seen = () => island.tree()[0]!.props as Record<string, string>;
  return {
    ...island,
    health: () => seen()["data-health"]!,
    state: () => seen()["data-state"]!,
    fixture: () => seen()["data-fixture"]!,
    scoring: () => seen()["data-scoring"]!,
    replaced: () => seen()["data-replaced"] === "true",
  };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe("useCourtLive: push on (the org has `realtime`)", () => {
  it("subscribes to the CURRENT fixture's channel, reads once on its join and once per nudge, and holds NO interval timer while the channel is up", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.current().target).toEqual({ kind: "fixture", fixtureId: matchOf().fixtureId });
    expect(f.read, "a screen that was just rendered reads nothing on mount").not.toHaveBeenCalled();

    f.current().on.joined();
    await settle();
    expect(f.read, "the join closes the gap since the page was rendered: ONE read").toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledWith("ABCDEFGH", expect.any(AbortSignal));

    // A quiet ten minutes with the socket's keepalive heard every 10 s (the connector's): no read, no interval, still live.
    for (let i = 0; i < 60; i++) {
      await advance(10_000);
      f.current().on.heard();
    }
    expect(f.read, "no polling: ten minutes and a heartbeat per ten seconds, still ONE read").toHaveBeenCalledTimes(1);
    expect(screen.health()).toBe("live");

    f.server.view = withMatch(matchOf().fixtureId, { match: matchOf({ lines: ["9", "3"] }) });
    f.current().on.changed();
    await settle();
    expect(f.read, "the nudge made exactly one read").toHaveBeenCalledTimes(2);

    expect(ledger.made, "not one interval, ever, while push is healthy").toEqual([]);
    expect(vi.getTimerCount(), "the view names no midnight: only the health watchdog is armed, no poll behind it").toBe(1);
    screen.unmount();
  });

  it("resubscribes when the fixture on the court changes: the old channel is closed, the new one opened for the NEW fixture, over a three-match sequence", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const first = f.current();
    expect(first.target).toEqual({ kind: "fixture", fixtureId: "fx-1" });

    f.server.view = withMatch("fx-2");
    first.on.changed();
    await settle();
    expect(screen.fixture(), "the nudge read the court's next match").toBe("fx-2");
    expect(first.close, "the old channel is let go").toHaveBeenCalledTimes(1);
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(f.current().target).toEqual({ kind: "fixture", fixtureId: "fx-2" });

    f.current().on.joined();
    await settle();
    f.server.view = withMatch("fx-3");
    f.current().on.changed();
    await settle();
    expect(f.connect.mock.calls.map((c) => (c[0] as { fixtureId: string }).fixtureId)).toEqual(["fx-1", "fx-2", "fx-3"]);
    expect(f.channels.slice(0, 2).every((c) => c.close.mock.calls.length === 1)).toBe(true);
    expect(f.channels.at(-1)!.close, "the channel on the court now stays open").not.toHaveBeenCalled();

    // The same fixture again (a score change): nothing is resubscribed.
    f.current().on.joined();
    await settle();
    const before = f.connect.mock.calls.length;
    f.server.view = withMatch("fx-3", { match: matchOf({ fixtureId: "fx-3", lines: ["1", "0"] }) });
    f.current().on.changed();
    await settle();
    expect(f.connect.mock.calls.length, "a score change is not a new fixture").toBe(before);
    screen.unmount();
  });

  it("a court with no match AND no division has nothing to hear: the open one is let go and the slow idle poll reads until a match is placed on it", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const channel = f.current();

    f.server.view = NO_MATCH();
    channel.on.changed();
    await settle();
    expect(screen.state()).toBe("standings");
    expect(channel.close, "no match, no channel").toHaveBeenCalledTimes(1);
    expect(ledger.made, "a safety poll, at the idle cadence, not the 10 s one").toEqual([IDLE_POLL_MS]);
    expect(ledger.live.size).toBe(1);

    const reads = f.read.mock.calls.length;
    f.server.view = withMatch("fx-9");
    await advance(IDLE_POLL_MS);
    expect(f.read.mock.calls.length, "one idle read").toBe(reads + 1);
    expect(screen.fixture()).toBe("fx-9");
    expect(f.connect, "and the new match is subscribed").toHaveBeenLastCalledWith({ kind: "fixture", fixtureId: "fx-9" }, expect.anything(), expect.anything());
    f.current().on.joined();
    await settle();
    expect(ledger.live.size, "joined again: the safety poll is let go").toBe(0);
    screen.unmount();
  });

  it("push unobtainable (no channel for this court): the screen polls every 10 s meanwhile and asks again on the backoff ladder, then lets the poll go once it joins", async () => {
    const f = fakes();
    f.connectBehaviour.reject = 2; // the first two attempts are refused
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(ledger.made, "the poll stands in for the channel that is not there: a match is live, so the quick one").toEqual([LIVE_POLL_MS]);

    await advance(RECONNECT_MS[0]! - 1);
    expect(f.connect, "not before the first rung").toHaveBeenCalledTimes(1);
    await advance(1);
    expect(f.connect, "asked again after the first rung").toHaveBeenCalledTimes(2);
    await advance(RECONNECT_MS[1]! - 1);
    expect(f.connect, "not before the second").toHaveBeenCalledTimes(2);
    await advance(1);
    expect(f.connect, "and after the second").toHaveBeenCalledTimes(3);
    expect(f.channels).toHaveLength(1);
    expect(f.read.mock.calls.length, "the poll read meanwhile").toBeGreaterThanOrEqual(2);

    f.current().on.joined();
    await settle();
    expect(ledger.live.size, "joined: no interval is left").toBe(0);
    const reads = f.read.mock.calls.length;
    await advance(10 * POLL_MS);
    expect(f.read.mock.calls.length, "and no read happens by itself").toBe(reads);
    expect(ledger.peak(), "never two at once").toBe(1);
    screen.unmount();
  });

  it("a door that keeps refusing is asked on every rung of the ladder, then at the last rung for ever (never faster, never given up)", async () => {
    const f = fakes();
    f.connectBehaviour.reject = true;
    const screen = mount(f);
    await settle();
    let calls = f.connect.mock.calls.length;
    expect(calls).toBe(1);
    for (const rung of [...RECONNECT_MS, RECONNECT_MS.at(-1)!, RECONNECT_MS.at(-1)!]) {
      await advance(rung - 1);
      expect(f.connect.mock.calls.length, `not before the ${rung} ms rung`).toBe(calls);
      await advance(1);
      calls += 1;
      expect(f.connect.mock.calls.length, `the ${rung} ms rung`).toBe(calls);
    }
    expect(calls, "premise: the ladder and two repeats of its last rung were walked").toBe(RECONNECT_MS.length + 3);
    screen.unmount();
  });

  it("a channel that drops and does not come back within a poll's wait brings the poll in; its rejoin takes it away again (a join is read once)", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    expect(ledger.live.size).toBe(0);
    const joined = f.read.mock.calls.length;

    f.current().on.left();
    await advance(POLL_MS - 1);
    expect(ledger.made, "a drop the connector may heal in a moment is not a poll yet").toEqual([]);
    expect(f.read.mock.calls.length).toBe(joined);
    await advance(1);
    expect(ledger.made, "a whole poll's wait without it: polling, the match live").toEqual([LIVE_POLL_MS]);
    expect(f.read.mock.calls.length, "and one read at once, for the gap").toBe(joined + 1);
    await advance(LIVE_POLL_MS);
    expect(f.read.mock.calls.length).toBe(joined + 2);

    f.current().on.joined();
    await settle();
    expect(f.read.mock.calls.length, "the rejoin read").toBe(joined + 3);
    expect(ledger.live.size, "and the poll is gone").toBe(0);
    await advance(10 * POLL_MS);
    expect(f.read.mock.calls.length, "nothing reads by itself any more").toBe(joined + 3);
    expect(ledger.peak()).toBe(1);
    screen.unmount();
  });

  it("a channel that is asked for and never joins is polled around after a poll's wait; a drop that heals inside it never polls", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    await advance(POLL_MS - 1);
    expect(f.read, "connecting: the page was just rendered, nothing to read yet").not.toHaveBeenCalled();
    await advance(1);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(ledger.made).toEqual([LIVE_POLL_MS]);
    f.current().on.joined();
    await settle();
    expect(ledger.live.size).toBe(0);

    // A drop that comes back inside the wait: no poll at all.
    const reads = f.read.mock.calls.length;
    f.current().on.left();
    await advance(POLL_MS - 1);
    f.current().on.joined();
    await settle();
    await advance(10 * POLL_MS);
    expect(ledger.made, "still the one interval, from before").toEqual([LIVE_POLL_MS]);
    expect(f.read.mock.calls.length, "only the rejoin's read").toBe(reads + 1);
    screen.unmount();
  });

  it("two nudges while a read is in flight make exactly ONE more read after it (never overlapping, never dropped)", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const base = f.read.mock.calls.length;

    let release!: () => void;
    f.server.gate = new Promise<void>((resolve) => (release = resolve));
    f.current().on.changed();
    f.current().on.changed();
    f.current().on.changed();
    await settle();
    expect(f.read.mock.calls.length, "one read in flight, the rest wait").toBe(base + 1);
    f.server.gate = null;
    release();
    await settle();
    expect(f.read.mock.calls.length, "one more after it, for the changes that landed meanwhile").toBe(base + 2);
    screen.unmount();
  });
});

describe("useCourtLive: push off (the org has no `realtime`)", () => {
  it("polls every 10 s and never subscribes; a quiet minute is six reads and the screen shows what the last one said", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = viewOf({ realtime: false, state: "upnext" });
    const screen = mount(f, { realtime: false });
    await settle();
    expect(f.connect, "no subscription").not.toHaveBeenCalled();
    expect(ledger.made, "exactly one interval, at the owner's 10 s").toEqual([POLL_MS]);
    expect(POLL_MS, "the owner's number (spec §6c ruling 1)").toBe(10_000);

    f.server.view = withMatch("fx-5", { realtime: false, state: "upnext" });
    await advance(60_000);
    expect(f.read).toHaveBeenCalledTimes(6);
    expect(screen.fixture()).toBe("fx-5");
    expect(f.connect, "still none, after the match moved").not.toHaveBeenCalled();
    expect(ledger.peak()).toBe(1);

    screen.unmount();
    expect(vi.getTimerCount(), "unmount leaves nothing armed").toBe(0);
    expect(ledger.live.size).toBe(0);
    const reads = f.read.mock.calls.length;
    await advance(120_000);
    expect(f.read.mock.calls.length, "and nothing reads after it").toBe(reads);
  });

  it("an idle court (no match) still polls at 10 s: with no push promised, the poll is its only feed", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = NO_MATCH();
    const screen = mount(f, { realtime: false });
    await settle();
    expect(ledger.made).toEqual([POLL_MS]);
    screen.unmount();
  });
});

// Owner, 2026-12-07: a screen with no push (no `realtime`, or its channel refused or not up) reads every 5 s while a match is in play
// on it, and every 10 s otherwise.
describe("useCourtLive: push off, the poll quickens while a match is live", () => {
  const PUSH_OFF = (over: Partial<CourtView> = {}): CourtView => viewOf({ realtime: false, ...over });

  it("a match in play: one 5 s interval from the first paint, twelve reads a minute, never rebuilt by an answer; a hidden tab lets it go and the return brings the same one back", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = PUSH_OFF();
    const screen = mount(f, { realtime: false });
    await settle();
    expect(LIVE_POLL_MS, "the owner's number").toBe(5_000);
    expect(ledger.made).toEqual([LIVE_POLL_MS]);
    await advance(60_000);
    expect(f.read).toHaveBeenCalledTimes(12);
    expect(ledger.made, "twelve answers, one interval").toEqual([LIVE_POLL_MS]);

    f.setHidden(true);
    expect(ledger.live.size).toBe(0);
    await advance(60_000);
    expect(f.read).toHaveBeenCalledTimes(12);
    f.setHidden(false);
    await settle();
    expect(f.read, "the return's one read").toHaveBeenCalledTimes(13);
    expect(ledger.made).toEqual([LIVE_POLL_MS, LIVE_POLL_MS]);
    expect(ledger.peak()).toBe(1);
    screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("push asked for and not had (a private competition's door says no): the same two cadences following the view, through a change of channel; a join ends the poll", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.connectBehaviour.reject = true;
    const court = (over: Partial<CourtView>) => viewOf({ competitionId: "co-1", divisionIds: ["dv-1"], ...over });
    f.server.view = court({ state: "upnext" });
    const screen = mount(f);
    await settle();
    const steps: { next: CourtView; after: number; cadence: number }[] = [
      { next: court({ state: "live" }), after: POLL_MS, cadence: LIVE_POLL_MS },
      { next: court({ state: "standings", match: null }), after: LIVE_POLL_MS, cadence: POLL_MS },
      { next: court({ state: "live" }), after: POLL_MS, cadence: LIVE_POLL_MS },
    ];
    expect(ledger.made, "up next: the slow one").toEqual([POLL_MS]);
    let reads = 0;
    for (const [i, step] of steps.entries()) {
      f.server.view = step.next;
      await advance(step.after - 1);
      expect(f.read, `step ${i}: not before its time`).toHaveBeenCalledTimes(reads);
      await advance(1);
      reads += 1;
      expect(f.read, `step ${i}`).toHaveBeenCalledTimes(reads);
      expect(ledger.made.at(-1), `step ${i}: the cadence in force`).toBe(step.cadence);
      expect(ledger.live.size, `step ${i}`).toBe(1);
    }
    expect(reads).toBe(3);
    expect(ledger.peak()).toBe(1);

    f.connectBehaviour.reject = false;
    await advance(RECONNECT_MS.at(-1)! * 2);
    f.current().on.joined();
    await settle();
    expect(ledger.live.size, "joined: no polling").toBe(0);
    screen.unmount();
  });

  it("up next, live, standings, the next match live, link revoked: the interval follows the view, one at a time, and changes only when the cadence does", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = PUSH_OFF({ state: "upnext" });
    const screen = mount(f, { realtime: false });
    await settle();
    const steps: { next: CourtView; after: number; cadence: number }[] = [
      { next: PUSH_OFF({ state: "live" }), after: POLL_MS, cadence: LIVE_POLL_MS },
      { next: PUSH_OFF({ state: "live" }), after: LIVE_POLL_MS, cadence: LIVE_POLL_MS },
      { next: PUSH_OFF({ state: "standings", match: null }), after: LIVE_POLL_MS, cadence: POLL_MS },
      { next: PUSH_OFF({ state: "upnext" }), after: POLL_MS, cadence: POLL_MS },
      { next: PUSH_OFF({ state: "live" }), after: POLL_MS, cadence: LIVE_POLL_MS },
      { next: UNAVAILABLE(), after: LIVE_POLL_MS, cadence: IDLE_POLL_MS },
    ];
    let reads = 0;
    for (const [i, step] of steps.entries()) {
      f.server.view = step.next;
      await advance(step.after - 1);
      expect(f.read, `step ${i}: not before its time`).toHaveBeenCalledTimes(reads);
      await advance(1);
      reads += 1;
      expect(f.read, `step ${i}`).toHaveBeenCalledTimes(reads);
      expect(screen.state(), `step ${i}`).toBe(step.next.state);
      expect(ledger.made.at(-1), `step ${i}: the cadence in force`).toBe(step.cadence);
      expect(ledger.live.size, `step ${i}`).toBe(1);
    }
    expect(reads).toBe(6);
    expect(ledger.made, "one new interval per change of cadence, none for an answer that kept it").toEqual([POLL_MS, LIVE_POLL_MS, POLL_MS, LIVE_POLL_MS, IDLE_POLL_MS]);
    expect(ledger.peak()).toBe(1);
    screen.unmount();
  });
});

describe("useCourtLive: the feed's health (the overlay's own threshold, then offline)", () => {
  it("poll failing: live until the overlay's stale threshold, stale from it, offline from the offline threshold, and one good read brings it back", async () => {
    const f = fakes();
    f.server.view = viewOf({ realtime: false });
    const screen = mount(f, { realtime: false });
    await settle();
    expect(screen.health()).toBe("live");
    expect(STALE_AFTER_MS, "premise: the overlay's number is the one in use").toBe(20_000);
    expect(OFFLINE_AFTER_MS, "offline is later than stale").toBeGreaterThan(STALE_AFTER_MS);

    f.server.fail = true;
    await advance(STALE_AFTER_MS - 1);
    expect(screen.health(), "one ms short of stale").toBe("live");
    await advance(1);
    expect(screen.health()).toBe("stale");
    await advance(OFFLINE_AFTER_MS - STALE_AFTER_MS - 1);
    expect(screen.health(), "one ms short of offline").toBe("stale");
    await advance(1);
    expect(screen.health()).toBe("offline");
    expect(f.read.mock.calls.length, "the poll kept trying at ITS pace (no ladder on top of it): a read per 5 s over the minute").toBe(OFFLINE_AFTER_MS / LIVE_POLL_MS);

    f.server.fail = false;
    await advance(LIVE_POLL_MS);
    expect(screen.health(), "the first good read").toBe("live");
    expect(screen.fixture()).toBe(matchOf().fixtureId);
    screen.unmount();
  });

  it("push healthy: heartbeats keep it live for hours; heartbeats stopping reads stale at the threshold from the LAST one, and the next one lifts it", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    for (let i = 0; i < 360; i++) {
      await advance(10_000);
      f.current().on.heard();
    }
    expect(screen.health(), "an hour of heartbeats").toBe("live");

    await advance(STALE_AFTER_MS - 1);
    expect(screen.health()).toBe("live");
    await advance(1);
    expect(screen.health()).toBe("stale");
    await advance(OFFLINE_AFTER_MS - STALE_AFTER_MS);
    expect(screen.health()).toBe("offline");

    f.current().on.heard();
    expect(screen.health(), "a heartbeat is proof of life").toBe("live");
    screen.unmount();
  });

  it("a nudge whose read FAILS leaves the screen on old data: a heartbeat does not call it live, and the read is retried on its ladder until one lands", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const base = f.read.mock.calls.length;

    f.server.fail = true;
    f.current().on.changed();
    await settle();
    expect(f.read.mock.calls.length).toBe(base + 1);
    let silent = 0;
    // The ladder: each rung is one more attempt, no interval.
    for (const rung of READ_RETRY_MS.slice(0, 3)) {
      const reads = f.read.mock.calls.length;
      await advance(rung - 1);
      expect(f.read.mock.calls.length, `not before the ${rung} ms rung`).toBe(reads);
      await advance(1);
      expect(f.read.mock.calls.length, `the ${rung} ms rung`).toBe(reads + 1);
      silent += rung;
    }
    f.current().on.heard();
    expect(silent, "premise: the failures have outlasted the stale threshold").toBeGreaterThan(STALE_AFTER_MS - 1);
    expect(screen.health(), "heard, but the data behind it is old: not live").not.toBe("live");

    f.server.fail = false;
    await advance(READ_RETRY_MS[3]!);
    expect(screen.health()).toBe("live");
    const reads = f.read.mock.calls.length;
    await advance(STALE_AFTER_MS);
    expect(f.read.mock.calls.length, "a success ends the ladder").toBe(reads);
    expect(screen.health(), "silent again for the threshold").toBe("stale");
    f.current().on.heard();
    expect(screen.health(), "the data is current again, so a heartbeat is proof of life once more").toBe("live");
    expect(ledger.made, "retries are timeouts, never an interval").toEqual([]);

    // The ladder starts over after a success: the next failure waits the FIRST rung, not the one the last run ended on.
    f.server.fail = true;
    f.current().on.changed();
    await settle();
    const failed = f.read.mock.calls.length;
    await advance(READ_RETRY_MS[0]! - 1);
    expect(f.read.mock.calls.length).toBe(failed);
    await advance(1);
    expect(f.read.mock.calls.length, "the first rung again").toBe(failed + 1);
    screen.unmount();
  });
});

describe("useCourtLive: a link that stops opening (`replaced`)", () => {
  it("the screen WAS showing a view and now gets `unavailable`: replaced, the channel let go, and the slow cadence; and the old view is not kept on screen", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    expect(screen.replaced(), "a live screen is not replaced").toBe(false);
    const channel = f.current();

    f.server.view = UNAVAILABLE();
    channel.on.changed();
    await settle();
    expect(screen.state()).toBe("unavailable");
    expect(screen.fixture(), "nothing of the old match survives").toBe("none");
    expect(screen.replaced()).toBe(true);
    expect(channel.close).toHaveBeenCalledTimes(1);
    expect(ledger.made, "a revoked link is read slowly, not at 10 s").toEqual([IDLE_POLL_MS]);
    expect(ledger.live.size, "and by one interval").toBe(1);

    // It comes back (a link the organiser re-enabled, a transient gate): replaced goes away with it.
    f.server.view = withMatch("fx-2");
    await advance(IDLE_POLL_MS);
    expect(screen.state()).toBe("live");
    expect(screen.replaced()).toBe(false);
    screen.unmount();
  });

  it("a screen that was never showing anything is not 'replaced': an unavailable first render stays plain unavailable, and it reads slowly", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = UNAVAILABLE();
    const screen = mount(f, { init: { view: UNAVAILABLE() } });
    await settle();
    expect(screen.state()).toBe("unavailable");
    expect(screen.replaced()).toBe(false);
    expect(f.connect, "nothing to subscribe").not.toHaveBeenCalled();
    expect(ledger.made).toEqual([IDLE_POLL_MS]);
    await advance(IDLE_POLL_MS);
    expect(screen.replaced(), "still never shown anything").toBe(false);
    screen.unmount();
  });

  it("push off: the same rule at the slow cadence, and a standings screen (no match, not unavailable) is NOT replaced", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = viewOf({ realtime: false });
    const screen = mount(f, { realtime: false });
    await settle();
    f.server.view = viewOf({ realtime: false, state: "standings", match: null });
    await advance(POLL_MS);
    expect(screen.state()).toBe("standings");
    expect(screen.replaced(), "standings is a screen").toBe(false);
    f.server.view = UNAVAILABLE();
    await advance(POLL_MS);
    expect(screen.replaced()).toBe(true);
    expect(ledger.made.at(-1), "and a link that stopped opening is read slowly even with push off").toBe(IDLE_POLL_MS);
    expect(ledger.live.size).toBe(1);
    screen.unmount();
  });
});

describe("useCourtLive: the scoring link rides the same answer as the view", () => {
  it("the init's link is shown, each read replaces both together, and a read without one clears it (the switch off, the match over)", async () => {
    const f = fakes();
    f.server.view = viewOf({ realtime: false });
    const one: TvScoring = { fixtureId: matchOf().fixtureId, path: "/score/dl_one" };
    const screen = mount(f, { realtime: false, init: { view: f.server.view, scoring: one } });
    await settle();
    expect(screen.scoring()).toBe(`${one.fixtureId}|${one.path}`);

    const two: TvScoring = { fixtureId: "fx-2", path: "/score/dl_two" };
    f.server.view = withMatch("fx-2", { realtime: false });
    f.server.scoring = two;
    await advance(POLL_MS);
    expect(screen.fixture()).toBe("fx-2");
    expect(screen.scoring(), "the new match's link, with the new match").toBe(`fx-2|/score/dl_two`);

    f.server.scoring = null;
    await advance(POLL_MS);
    expect(screen.scoring()).toBe("none");
    screen.unmount();
  });
});

describe("useCourtLive: the venue's midnight is a read on the SERVER's clock", () => {
  /** The delay a re-read waits: the server's own remaining time plus the slack, however wrong the TV's clock is. */
  it("one read at the instant the view names, plus the slack: not before, not twice, then the next day's from the answer", async () => {
    const f = fakes();
    const roll1 = new Date(NOW + 3 * HOUR).toISOString();
    const roll2 = new Date(NOW + 27 * HOUR).toISOString();
    const roll3 = new Date(NOW + 51 * HOUR).toISOString();
    f.server.view = viewOf({ nextRefreshAt: roll1 });
    const screen = mount(f, { init: { view: viewOf({ nextRefreshAt: roll1 }), serverTime: new Date(NOW).toISOString() } });
    await settle();
    f.current().on.joined();
    await settle();
    const base = f.read.mock.calls.length;

    // Keep the feed alive, so only the midnight can cause a read.
    const beat = async (ms: number) => {
      for (let left = ms; left > 0; left -= 10_000) {
        await advance(Math.min(10_000, left));
        f.current().on.heard();
      }
    };
    f.server.view = viewOf({ nextRefreshAt: roll2, state: "upnext" });
    await beat(3 * HOUR + MIDNIGHT_SLACK_MS - 10_000);
    expect(f.read.mock.calls.length, "before the venue's midnight: nothing").toBe(base);
    await advance(10_000);
    expect(f.read.mock.calls.length, "at it (plus the slack): ONE read").toBe(base + 1);
    expect(screen.state(), "tomorrow's screen").toBe("upnext");
    f.server.view = viewOf({ nextRefreshAt: roll3, state: "live" });

    await beat(24 * HOUR - 10_000);
    expect(f.read.mock.calls.length, "a day later, nothing yet").toBe(base + 1);
    await advance(MIDNIGHT_SLACK_MS + 10_000);
    expect(f.read.mock.calls.length, "the next midnight, named by the last answer: one more").toBe(base + 2);
    screen.unmount();
  });

  it("a TV whose own clock is two days wrong still reads on time: the wait is the SERVER's remaining time, a duration, never a difference against the TV's date", async () => {
    const f = fakes({ skewMs: 2 * 24 * HOUR }); // the server is two days ahead of this device
    const serverNow = NOW + 2 * 24 * HOUR;
    f.server.view = viewOf({ nextRefreshAt: new Date(serverNow + 2 * HOUR).toISOString() });
    const screen = mount(f, {
      init: { view: viewOf({ nextRefreshAt: new Date(serverNow + 2 * HOUR).toISOString() }), serverTime: new Date(serverNow).toISOString() },
    });
    await settle();
    f.current().on.joined();
    await settle();
    const base = f.read.mock.calls.length;
    f.server.view = viewOf({ nextRefreshAt: new Date(serverNow + 26 * HOUR).toISOString() });
    for (let t = 0; t < 2 * HOUR - 20_000; t += 10_000) {
      await advance(10_000);
      f.current().on.heard();
    }
    expect(f.read.mock.calls.length, "not early").toBe(base);
    await advance(MIDNIGHT_SLACK_MS + 30_000);
    expect(f.read.mock.calls.length, "on time, whatever the TV believes the date is").toBe(base + 1);
    screen.unmount();
  });

  it("no instant named (a quick match, an idle court): no midnight timer is armed at all", async () => {
    const f = fakes();
    f.server.view = viewOf({ nextRefreshAt: null });
    const screen = mount(f, { init: { view: viewOf({ nextRefreshAt: null }) } });
    await settle();
    f.current().on.joined();
    await settle();
    expect(vi.getTimerCount(), "only the health watchdog").toBe(1);
    screen.unmount();

    const g = fakes();
    g.server.view = viewOf({ nextRefreshAt: new Date(NOW + HOUR).toISOString() });
    const named = mount(g, { init: { view: viewOf({ nextRefreshAt: new Date(NOW + HOUR).toISOString() }), serverTime: new Date(NOW).toISOString() } });
    await settle();
    g.current().on.joined();
    await settle();
    expect(vi.getTimerCount(), "positive pair: an instant named arms the watchdog AND the midnight read").toBe(2);
    named.unmount();
  });

  it("an instant that is already behind the server's own clock (a broken gate) is read at the minimum gap, never in a tight loop", async () => {
    const f = fakes();
    const behind = new Date(NOW - HOUR).toISOString();
    f.server.view = viewOf({ nextRefreshAt: behind });
    const screen = mount(f, { init: { view: viewOf({ nextRefreshAt: behind }), serverTime: new Date(NOW).toISOString() } });
    await settle();
    f.current().on.joined();
    await settle();
    const base = f.read.mock.calls.length;
    const gapMs = MIN_MIDNIGHT_GAP_MS;
    await advance(gapMs - 1);
    expect(f.read.mock.calls.length).toBe(base);
    await advance(1);
    expect(f.read.mock.calls.length, "one read at the floor").toBe(base + 1);
    await advance(60 * gapMs);
    expect(f.read.mock.calls.length, "and no faster than the floor thereafter").toBeLessThanOrEqual(base + 1 + 60 + 1);
    expect(f.read.mock.calls.length).toBeGreaterThan(base + 1);
    screen.unmount();
  });

  it("a read that FAILS at midnight is retried on the ladder and lands (the day still rolls)", async () => {
    const f = fakes();
    const roll = new Date(NOW + HOUR).toISOString();
    f.server.view = viewOf({ nextRefreshAt: roll });
    const screen = mount(f, { init: { view: viewOf({ nextRefreshAt: roll }), serverTime: new Date(NOW).toISOString() } });
    await settle();
    f.current().on.joined();
    await settle();
    f.server.fail = true;
    f.server.view = withMatch("fx-new", { nextRefreshAt: new Date(NOW + 25 * HOUR).toISOString() });
    for (let t = 0; t < HOUR - 10_000; t += 10_000) {
      await advance(10_000);
      f.current().on.heard();
    }
    await advance(10_000 + MIDNIGHT_SLACK_MS);
    expect(screen.fixture(), "the midnight read failed: still yesterday's screen").toBe(matchOf().fixtureId);
    f.server.fail = false;
    await advance(READ_RETRY_MS[0]!);
    expect(screen.fixture(), "and the retry landed").toBe("fx-new");
    screen.unmount();
  });
});

describe("useCourtLive: a hidden tab, and the end of the screen's life", () => {
  it("hidden: no poll read, no nudge read, no watchdog; visible again: ONE catch-up read, the poll back, and a long-hidden screen does not flash stale", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.server.view = viewOf({ realtime: false });
    const screen = mount(f, { realtime: false });
    await settle();
    await advance(LIVE_POLL_MS);
    expect(f.read).toHaveBeenCalledTimes(1);

    f.setHidden(true);
    expect(ledger.live.size, "the poll is let go while hidden").toBe(0);
    expect(vi.getTimerCount(), "a hidden tab holds no timer at all (no watchdog, no midnight, no retry)").toBe(0);
    await advance(30 * 60_000);
    expect(f.read, "half an hour hidden: nothing read").toHaveBeenCalledTimes(1);
    expect(screen.health(), "and no stale marker for a tab nobody is looking at").toBe("live");

    f.server.view = withMatch("fx-away", { realtime: false });
    f.setHidden(false);
    await settle();
    expect(f.read, "one catch-up read on return").toHaveBeenCalledTimes(2);
    expect(screen.fixture()).toBe("fx-away");
    expect(screen.health()).toBe("live");
    expect(ledger.live.size, "the poll is back").toBe(1);
    await advance(LIVE_POLL_MS);
    expect(f.read).toHaveBeenCalledTimes(3);
    expect(ledger.peak(), "never two").toBe(1);
    screen.unmount();
  });

  it("hiding lets go of EVERY timer, whichever one happens to be armed (a connecting channel, a failed read's retry, a refused door's retry, a named midnight), and the return re-arms them", async () => {
    const hideAndCheck = async (arm: () => Promise<{ screen: ReturnType<typeof mount>; f: ReturnType<typeof fakes> }>, why: string) => {
      const { screen, f } = await arm();
      expect(vi.getTimerCount(), `premise (${why}): something besides the watchdog is armed`).toBeGreaterThanOrEqual(2);
      f.setHidden(true);
      expect(vi.getTimerCount(), `${why}: a hidden tab holds no timer`).toBe(0);
      const reads = f.read.mock.calls.length;
      const connects = f.connect.mock.calls.length;
      await advance(HOUR);
      expect(f.read.mock.calls.length, `${why}: nothing read while hidden`).toBe(reads);
      expect(f.connect.mock.calls.length, `${why}: nothing connected while hidden`).toBe(connects);
      f.setHidden(false);
      await settle();
      screen.unmount();
      return { reads: f.read.mock.calls.length - reads, connects: f.connect.mock.calls.length - connects };
    };

    // a channel still connecting: the grace timer (and the watchdog)
    const connecting = await hideAndCheck(async () => {
      const f = fakes();
      const screen = mount(f);
      await settle();
      return { screen, f };
    }, "connecting");
    expect(connecting.reads, "the return reads once").toBe(1);

    // a failed read: the retry timer
    const failing = await hideAndCheck(async () => {
      const f = fakes();
      const screen = mount(f);
      await settle();
      f.current().on.joined();
      await settle();
      f.server.fail = true;
      f.current().on.changed();
      await settle();
      return { screen, f };
    }, "a failed read");
    expect(failing.reads, "the return reads once").toBe(1);

    // a refused door: the reconnect timer AND the poll
    const refused = await hideAndCheck(async () => {
      const f = fakes();
      f.connectBehaviour.reject = true;
      const screen = mount(f);
      await settle();
      return { screen, f };
    }, "a refused door");
    expect(refused.connects, "the return itself does not hammer the door: its ladder resumes (next test)").toBe(0);

    // a named midnight
    const named = await hideAndCheck(async () => {
      const f = fakes();
      const roll = new Date(NOW + 2 * HOUR).toISOString();
      f.server.view = viewOf({ nextRefreshAt: roll });
      const screen = mount(f, { init: { view: viewOf({ nextRefreshAt: roll }), serverTime: new Date(NOW).toISOString() } });
      await settle();
      f.current().on.joined();
      await settle();
      return { screen, f };
    }, "a named midnight");
    expect(named.reads, "the return reads once").toBe(1);
  });

  it("a channel that never joined before the tab was hidden is polled around, a poll's wait after the return", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    await advance(POLL_MS / 2);
    f.setHidden(true);
    await advance(HOUR);
    expect(f.read).not.toHaveBeenCalled();
    f.setHidden(false);
    await settle();
    expect(f.read, "the return's catch-up read").toHaveBeenCalledTimes(1);
    expect(ledger.live.size, "connecting: no poll yet").toBe(0);
    await advance(POLL_MS - 1);
    expect(ledger.live.size).toBe(0);
    await advance(1);
    expect(ledger.live.size, "a poll's wait after the return, and the channel still not up: the poll").toBe(1);
    expect(f.read, "and its read").toHaveBeenCalledTimes(2);
    screen.unmount();
  });

  it("the midnight is armed again on the return even if the catch-up read fails (the instant does not wait for a read to land)", async () => {
    const f = fakes();
    const roll = new Date(NOW + 2 * HOUR).toISOString();
    f.server.view = viewOf({ nextRefreshAt: roll });
    const screen = mount(f, { init: { view: viewOf({ nextRefreshAt: roll }), serverTime: new Date(NOW).toISOString() } });
    await settle();
    f.current().on.joined();
    await settle();
    f.setHidden(true);
    await advance(HOUR);
    f.server.fail = true;
    f.setHidden(false);
    await settle();
    expect(vi.getTimerCount(), "the watchdog, the failed read's retry, and the midnight (one hour left of it)").toBe(3);
    screen.unmount();
  });

  it("a refused door is asked again after the tab comes back: the reconnect timer is re-armed on return", async () => {
    const f = fakes();
    f.connectBehaviour.reject = 1; // the first attempt is refused, the next would be served
    const screen = mount(f);
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(1);
    f.setHidden(true);
    await advance(HOUR);
    expect(f.connect, "not while hidden").toHaveBeenCalledTimes(1);
    f.setHidden(false);
    await advance(RECONNECT_MS[1]! - 1);
    expect(f.connect, "the ladder resumes at its next rung, not at once").toHaveBeenCalledTimes(1);
    await advance(1);
    expect(f.connect, "asked again on that rung after the return").toHaveBeenCalledTimes(2);
    screen.unmount();
  });

  it("a tab that was hidden for an hour does not flash 'offline' while its catch-up read is on the way", async () => {
    const f = fakes();
    f.server.view = viewOf({ realtime: false });
    const screen = mount(f, { realtime: false });
    await settle();
    f.setHidden(true);
    await advance(HOUR);
    let release!: () => void;
    f.server.gate = new Promise<void>((resolve) => (release = resolve));
    f.setHidden(false);
    await settle();
    expect(f.read, "the catch-up read is in flight").toHaveBeenCalledTimes(1);
    expect(screen.health(), "an hour of nobody looking is not an hour of silence").toBe("live");
    f.server.gate = null;
    release();
    await settle();
    expect(screen.health()).toBe("live");
    screen.unmount();
  });

  it("push: a nudge that arrives while hidden is remembered and read once on return", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const base = f.read.mock.calls.length;
    f.setHidden(true);
    f.current().on.changed();
    f.current().on.changed();
    f.current().on.left();
    f.current().on.joined(); // the channel healed in the background: its join read waits for the tab too
    f.current().on.heard();
    await settle();
    expect(f.read.mock.calls.length, "nothing while hidden").toBe(base);
    expect(vi.getTimerCount(), "and nothing armed by what the channel said meanwhile").toBe(0);
    f.server.view = withMatch(matchOf().fixtureId, { match: matchOf({ lines: ["21", "19"] }) });
    f.setHidden(false);
    await settle();
    expect(f.read.mock.calls.length, "ONE read on return, for both nudges").toBe(base + 1);
    expect(f.vis.listeners.size).toBe(1);
    screen.unmount();
    expect(f.vis.listeners.size, "unmount stops listening").toBe(0);
  });

  it("many visibility flips and a fixture change never stack two intervals, and unmount closes the channel, aborts a pending connect and leaves no timer", async () => {
    const f = fakes();
    const ledger = intervalLedger();
    f.connectBehaviour.reject = true;
    const screen = mount(f);
    await settle();
    expect(ledger.live.size).toBe(1);
    for (let i = 0; i < 5; i++) {
      f.setHidden(true);
      f.setHidden(false);
      await settle();
    }
    f.server.view = withMatch("fx-2");
    await advance(POLL_MS);
    expect(screen.fixture()).toBe("fx-2");
    expect(ledger.peak(), "one interval at the most, over the whole sequence").toBe(1);
    const signal = f.connect.mock.calls.at(-1)![2] as AbortSignal;
    expect(signal.aborted).toBe(false);

    screen.unmount();
    expect(signal.aborted, "a connect that is still pending is told to stop").toBe(true);
    expect(vi.getTimerCount(), "no timer survives the screen").toBe(0);
    expect(ledger.live.size).toBe(0);
  });

  it("unmount with a joined channel closes it exactly once; a connect that resolves AFTER unmount is closed at once", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const channel = f.current();
    screen.unmount();
    expect(channel.close).toHaveBeenCalledTimes(1);

    const g = fakes();
    let resolve!: (close: () => void) => void;
    g.deps.connect = vi.fn(() => new Promise<() => void>((r) => (resolve = r)));
    const late = mount(g);
    await settle();
    late.unmount();
    const close = vi.fn();
    resolve(close);
    await settle();
    expect(close, "the late channel is closed, not leaked").toHaveBeenCalledTimes(1);
  });
});

// ── controller ruling R1: a court also listens to the divisions it plays (a reschedule is heard on a push org) ─────────────────────

/** A court as the server really builds it: the competition and the divisions it plays (unsorted, as the server gives them). */
const REAL_COURT = { competitionId: "cp-1", divisionIds: ["dv-b", "dv-a"] };

describe("courtTargetOf (what a court view listens to)", () => {
  it("is the fixture AND the divisions (sorted, each once) when the court has both, and either alone when it has only that", () => {
    const fx = matchOf().fixtureId;
    const rows: [string, CourtView, TvTarget | null][] = [
      ["match and divisions", viewOf({ ...REAL_COURT }), { kind: "court", fixtureId: fx, competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] }],
      ["duplicate division ids are one", viewOf({ competitionId: "cp-1", divisionIds: ["dv-a", "dv-a"] }), { kind: "court", fixtureId: fx, competitionId: "cp-1", divisionIds: ["dv-a"] }],
      ["a match and no division", viewOf(), { kind: "fixture", fixtureId: fx }],
      ["divisions and no match (the day is over, or nothing is placed yet)", viewOf({ ...REAL_COURT, state: "standings", match: null }), { kind: "divisions", competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] }],
      ["divisions with no competition to ask the door about are not a target", viewOf({ competitionId: "", divisionIds: ["dv-a"], state: "upnext", match: null }), null],
      ["a match whose competition is unnamed is the fixture alone", viewOf({ competitionId: "", divisionIds: ["dv-a"] }), { kind: "fixture", fixtureId: fx }],
      ["nothing at all", viewOf({ state: "upnext", match: null }), null],
      ["an unavailable view hears nothing, whatever it carries", viewOf({ ...REAL_COURT, state: "unavailable" }), null],
    ];
    for (const [name, view, want] of rows) expect(courtTargetOf(view), name).toEqual(want);
    expect(rows.length, "anti-vacuity: every row was checked").toBe(8);
  });
});

describe("useCourtLive: a reschedule is heard (R1)", () => {
  it("listens to the fixture and the divisions as ONE target, reads once on its join and once per nudge, and holds NO interval while it is up", async () => {
    const f = fakes();
    f.server.view = viewOf({ ...REAL_COURT });
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.current().target).toEqual({ kind: "court", fixtureId: matchOf().fixtureId, competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] });
    f.current().on.joined();
    await settle();
    expect(f.read, "the join's read").toHaveBeenCalledTimes(1);

    // An organiser moves the up-next match to another time: a `schedule_changed` on the division, heard as a change.
    f.server.view = withMatch("fx-moved", { ...REAL_COURT, state: "upnext" });
    f.current().on.changed();
    await settle();
    expect(f.read, "the nudge made exactly one read").toHaveBeenCalledTimes(2);
    expect(screen.fixture(), "and the court now shows the match that was moved onto it").toBe("fx-moved");
    expect(f.current().target, "its fixture changed: resubscribed to the new one, divisions kept").toEqual({ kind: "court", fixtureId: "fx-moved", competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] });
    f.current().on.joined();
    await settle();

    await advance(10 * 60_000);
    expect(f.read.mock.calls.length, "ten quiet minutes: no read by itself").toBe(3);
    expect(ledger.made, "zero intervals while joined: not the 10 s poll, not the idle one").toEqual([]);
    screen.unmount();
  });

  it("a court with divisions but no match yet still hears them: a match placed on it is read at once, with no idle poll behind it", async () => {
    const f = fakes();
    f.server.view = viewOf({ ...REAL_COURT, state: "upnext", match: null });
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    expect(f.current().target, "no fixture to hear, the divisions only").toEqual({ kind: "divisions", competitionId: "cp-1", divisionIds: ["dv-a", "dv-b"] });
    f.current().on.joined();
    await settle();
    expect(ledger.made, "joined: not the 60 s idle poll either").toEqual([]);

    f.server.view = withMatch("fx-new", { ...REAL_COURT, state: "upnext" });
    f.current().on.changed();
    await settle();
    expect(screen.fixture(), "the match placed on the court was heard on the division").toBe("fx-new");
    expect(f.current().target, "and now it listens to that fixture as well").toMatchObject({ kind: "court", fixtureId: "fx-new" });
    expect(ledger.made).toEqual([]);
    screen.unmount();
  });

  it("the divisions a court plays change: the old subscription is let go and the new set subscribed (a sequence), and the same set never resubscribes", async () => {
    const f = fakes();
    f.server.view = viewOf({ ...REAL_COURT });
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const first = f.current();

    f.server.view = viewOf({ competitionId: "cp-1", divisionIds: ["dv-a", "dv-b", "dv-c"] });
    first.on.changed();
    await settle();
    expect(first.close, "the old set is let go").toHaveBeenCalledTimes(1);
    expect(f.connect).toHaveBeenCalledTimes(2);
    expect(f.current().target).toMatchObject({ divisionIds: ["dv-a", "dv-b", "dv-c"] });
    f.current().on.joined();
    await settle();

    f.server.view = viewOf({ competitionId: "cp-1", divisionIds: ["dv-c", "dv-b", "dv-a"] }); // the same set, another order
    f.current().on.changed();
    await settle();
    expect(f.connect, "the same divisions in another order are not a change").toHaveBeenCalledTimes(2);

    f.server.view = viewOf({ competitionId: "cp-1", divisionIds: ["dv-a"] });
    f.current().on.changed();
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(3);
    expect(f.current().target).toMatchObject({ divisionIds: ["dv-a"] });
    expect(f.channels.slice(0, 2).every((c) => c.close.mock.calls.length === 1)).toBe(true);
    screen.unmount();
  });

  it("the 60 s idle poll is for a screen with NOTHING to subscribe to, and for no other: a table of views and the one interval each makes", async () => {
    const rows: [string, CourtView, number[]][] = [
      ["a link that opens nothing", UNAVAILABLE(), [IDLE_POLL_MS]],
      ["no match and no division", viewOf({ state: "upnext", match: null }), [IDLE_POLL_MS]],
      ["a match and divisions, channel not up yet (a poll's grace has not passed)", viewOf({ ...REAL_COURT }), []],
      ["divisions and no match, channel not up yet", viewOf({ ...REAL_COURT, state: "standings", match: null }), []],
    ];
    let checked = 0;
    for (const [name, view, want] of rows) {
      const f = fakes();
      f.server.view = view;
      const ledger = intervalLedger();
      const screen = mount(f);
      await settle();
      expect(ledger.made, name).toEqual(want);
      screen.unmount();
      vi.restoreAllMocks();
      checked++;
    }
    expect(checked).toBe(4);

    // And past the grace with the channel still not up, a screen that HAS something to hear polls at the 10 s cadence, not the idle one.
    const f = fakes();
    f.server.view = viewOf({ ...REAL_COURT, state: "standings", match: null });
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    await advance(POLL_MS);
    expect(ledger.made, "a channel that did not join in a poll's wait: the 10 s poll").toEqual([POLL_MS]);
    screen.unmount();
  });
});

// ── fix round I1: health is judged against the cadence the screen is read at ───────────────────────────────────────────────────────

describe("useCourtLive: health on a screen that is read once a minute (I1)", () => {
  it("a healthy idle court (nothing to hear, the 60 s poll) stays LIVE over four quiet minutes, sampled every 5 s", async () => {
    const f = fakes();
    f.server.view = NO_MATCH();
    const ledger = intervalLedger();
    const screen = mount(f);
    await settle();
    expect(ledger.made, "premise: the idle cadence").toEqual([IDLE_POLL_MS]);
    let samples = 0;
    for (let t = 5_000; t <= 4 * 60_000; t += 5_000) {
      await advance(5_000);
      expect(screen.health(), `${t / 1000} s into a healthy idle minute`).toBe("live");
      samples++;
    }
    expect(samples, "anti-vacuity: every sample was taken").toBe(48);
    expect(f.read.mock.calls.length, "premise: one read a minute really landed").toBe(4);
    screen.unmount();
  });

  it("an idle court whose reads FAIL goes stale after two missed reads and offline after three, at the instant (not before)", async () => {
    const f = fakes();
    f.server.view = NO_MATCH();
    const screen = mount(f);
    await settle();
    f.server.fail = true;
    await advance(2 * IDLE_POLL_MS - 1);
    expect(screen.health(), "one ms before two reads' worth of silence").toBe("live");
    await advance(1);
    expect(screen.health()).toBe("stale");
    await advance(IDLE_POLL_MS - 1);
    expect(screen.health(), "one ms before three").toBe("stale");
    await advance(1);
    expect(screen.health()).toBe("offline");
    expect(f.read.mock.calls.length, "premise: it kept reading (the poll), and every read failed").toBe(3);

    f.server.fail = false;
    await advance(IDLE_POLL_MS);
    expect(screen.health(), "the next read landed: live again").toBe("live");
    screen.unmount();
  });

  it("a push court that goes IDLE judges itself by the new cadence from then on, not the 20 s it had a moment ago", async () => {
    const f = fakes();
    f.server.view = viewOf({ ...REAL_COURT });
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    f.server.view = NO_MATCH(); // the day ended: nothing to hear any more
    f.current().on.changed();
    await settle();
    expect(screen.state()).toBe("standings");
    f.server.fail = true;
    await advance(STALE_AFTER_MS + 1);
    expect(screen.health(), "20 s after its last read is nothing for a screen read once a minute").toBe("live");
    await advance(2 * IDLE_POLL_MS - STALE_AFTER_MS - 2);
    expect(screen.health()).toBe("live");
    await advance(1);
    expect(screen.health()).toBe("stale");
    screen.unmount();
  });

  it("a 10 s poll and a joined push court keep the 20 s / 60 s rules (the positive pair: widening is the cadence's doing alone)", async () => {
    const polled = fakes();
    const a = mount(polled, { realtime: false });
    await settle();
    polled.server.fail = true;
    await advance(STALE_AFTER_MS - 1);
    expect(a.health()).toBe("live");
    await advance(1);
    expect(a.health(), "stale at 20 s on the 10 s poll").toBe("stale");
    await advance(OFFLINE_AFTER_MS - STALE_AFTER_MS);
    expect(a.health(), "offline at 60 s").toBe("offline");
    a.unmount();
  });
});

// ── fix round I2: a hung read is bounded ──────────────────────────────────────────────────────────────────────────────────────────

describe("useCourtLive: a read that never answers (I2)", () => {
  it("is aborted at the deadline and counts as a failed read: the next one STARTS, and health degrades on the ordinary clock meanwhile", async () => {
    const f = fakes();
    f.server.view = viewOf({ ...REAL_COURT });
    const screen = mount(f);
    await settle();
    f.server.hang = true;
    f.current().on.joined();
    await settle();
    expect(f.read, "the join's read, which hangs").toHaveBeenCalledTimes(1);
    const signal = f.read.mock.calls[0]![1]!;
    for (let i = 0; i < 3; i++) f.current().on.changed(); // nudges that arrive while it hangs fold into it: never a second at once
    await settle();
    expect(f.read, "no second read while one is in flight").toHaveBeenCalledTimes(1);

    await advance(READ_DEADLINE_MS - 1);
    expect(signal.aborted, "one ms before the deadline").toBe(false);
    await advance(1);
    expect(signal.aborted, "the deadline aborts the request itself").toBe(true);

    // The reads that follow are made on the retry ladder and hang too: starts at 0, then each failure's deadline plus the next rung.
    const starts = [0];
    for (let i = 0; starts.at(-1)! < OFFLINE_AFTER_MS; i++) starts.push(starts.at(-1)! + READ_DEADLINE_MS + READ_RETRY_MS[Math.min(i, READ_RETRY_MS.length - 1)]!);
    const expected = starts.filter((t) => t <= OFFLINE_AFTER_MS).length;
    await advance(STALE_AFTER_MS - READ_DEADLINE_MS);
    expect(screen.health(), "twenty seconds without proof of life, whatever the reads are doing").toBe("stale");
    await advance(OFFLINE_AFTER_MS - STALE_AFTER_MS);
    expect(screen.health()).toBe("offline");
    expect(f.read.mock.calls.length, "a later read STARTED after each failure (never stuck behind the first)").toBe(expected);
    expect(expected, "premise: the ladder made several attempts in the minute").toBeGreaterThan(2);

    // And the moment one is answered, the screen is whole again.
    f.server.hang = false;
    f.server.view = withMatch("fx-after", { ...REAL_COURT, state: "upnext" });
    f.current().on.changed();
    await advance(READ_RETRY_MS.at(-1)! + READ_DEADLINE_MS);
    expect(screen.fixture()).toBe("fx-after");
    expect(screen.health()).toBe("live");
    screen.unmount();
  });

  it("on the 10 s poll a hung request costs one poll, not the screen: over five minutes of hanging, a read is STARTED at every poll", async () => {
    const f = fakes();
    f.server.hang = true;
    const screen = mount(f, { realtime: false });
    await settle();
    await advance(5 * 60_000);
    expect(f.read.mock.calls.length, "30 polls in five minutes, each one started (without a deadline: ONE read, ever)").toBe(30);
    expect(screen.health(), "and nothing ever proved life").toBe("offline");
    screen.unmount();
  });

  it("unmounting aborts the request in flight and leaves no timer at all", async () => {
    const f = fakes();
    f.server.hang = true;
    f.server.view = viewOf({ ...REAL_COURT });
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    const signal = f.read.mock.calls[0]![1]!;
    expect(signal.aborted).toBe(false);
    expect(vi.getTimerCount(), "premise: a deadline (and the watchdog) are armed").toBeGreaterThanOrEqual(2);
    screen.unmount();
    expect(signal.aborted, "the request is aborted with the screen").toBe(true);
    expect(vi.getTimerCount(), "no deadline, no watchdog, nothing left").toBe(0);
  });

  it("an answered read leaves no deadline behind (the deadline is not a timer a healthy screen carries)", async () => {
    const f = fakes();
    const screen = mount(f);
    await settle();
    f.current().on.joined();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount(), "only the health watchdog").toBe(1);
    screen.unmount();
  });
});

// ── fix round M2: the reconnect ladder is spread ───────────────────────────────────────────────────────────────────────────────

describe("useCourtLive: the reconnect ladder is jittered (M2)", () => {
  const walk = async (random: number, rungs: number) => {
    const f = fakes();
    f.deps.random = () => random;
    f.connectBehaviour.reject = true;
    const screen = mount(f);
    await settle();
    const asked: number[] = [f.connect.mock.calls.length];
    const waits: number[] = [];
    for (let i = 0; i < rungs; i++) {
      const rung = RECONNECT_MS[Math.min(i, RECONNECT_MS.length - 1)]!;
      const wait = Math.round(rung * (1 - RECONNECT_JITTER + 2 * RECONNECT_JITTER * random));
      waits.push(wait);
      await advance(wait - 1);
      expect(f.connect.mock.calls.length, `not before ${wait} ms (rung ${i})`).toBe(asked.at(-1));
      await advance(1);
      asked.push(f.connect.mock.calls.length);
      expect(asked.at(-1), `asked at ${wait} ms (rung ${i})`).toBe(asked[asked.length - 2]! + 1);
    }
    screen.unmount();
    return waits;
  };

  it("the earliest draw waits 75% of each rung, the latest 125%, the middle exactly the rung", async () => {
    expect(await walk(0, 3), "random 0").toEqual([3_750, 11_250, 45_000]);
    expect(await walk(0.5, 3), "random 0.5").toEqual([5_000, 15_000, 60_000]);
    expect(await walk(0.999999, 3), "random just under 1").toEqual([6_250, 18_750, 75_000]);
  });

  it("two screens that lose the network together do not ask the door together: different draws, different instants", async () => {
    const a = await walk(0.1, 1);
    const b = await walk(0.9, 1);
    expect(a[0]).not.toBe(b[0]);
    expect(RECONNECT_JITTER).toBe(0.25);
  });
});
