// The channel's timing (hall TV slideshow, Task 6): which turn is on screen, for how long, and what it is drawn from while refreshes
// rebuild the lists under it. The times are the plan's (9 s a scene, 10 s a live match, a net-line change of about 600 ms); the
// order of the turns is `playlist.test.ts`'s. Sport: the rotation reads turns, not sports (a badminton deck and live match here).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { TvVisibility } from "../../core/use-tv-live";
import type { ChannelData } from "../types";
import { NET_MS, useRotation, type Rotation } from "../use-rotation";
import { channel, deck, list, onCourt, table } from "./_data";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-08T10:00:00.000Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const TABLE = "a:table:s1:-:1";
const UPNEXT = "a:upnext";
const RESULTS = "a:results";
const LIVE = "live:f1";

const stamp = (data: ChannelData, name: string): ChannelData => ({ ...data, competitionName: name });
const three = (name = "one") => stamp(channel([deck("a", [table("s1"), list("upnext"), list("results")])]), name);

function mount(data: ChannelData) {
  const vis = { hidden: false, listeners: new Set<() => void>() };
  const visibility: TvVisibility = {
    hidden: () => vis.hidden,
    subscribe: (cb) => {
      vis.listeners.add(cb);
      return () => vis.listeners.delete(cb);
    },
  };
  const held: { now: Rotation | null } = { now: null };
  function Probe({ data: given }: { data: ChannelData }) {
    held.now = useRotation(given, { visibility });
    return <i />;
  }
  const island = renderIsland(Probe, { data }, undefined, { hydrate: true });
  const now = () => held.now!;
  return {
    island,
    now,
    key: () => now().turn.key,
    drawn: () => now().data.competitionName,
    refresh: (next: ChannelData) => island.rerender({ data: next }),
    setHidden: (hidden: boolean) => {
      vis.hidden = hidden;
      for (const cb of [...vis.listeners]) cb();
    },
    listeners: () => vis.listeners.size,
  };
}

describe("how long a turn holds", () => {
  it("a scene changes at 9 s and a live one at 10 s, over two rounds", async () => {
    const screen = mount(channel([deck("a", [table("s1")])], [onCourt("f1", "a")]));
    let checked = 0;
    for (const [key, ms] of [[TABLE, 9_000], [LIVE, 10_000], [TABLE, 9_000], [LIVE, 10_000]] as const) {
      expect(screen.key()).toBe(key);
      await advance(ms - 1);
      expect(screen.key(), `${key} held ${ms - 1} ms`).toBe(key);
      await advance(1);
      expect(screen.key(), `${key} gone at ${ms} ms`).not.toBe(key);
      checked++;
    }
    expect(checked).toBe(4);
    screen.island.unmount();
  });

  it("new data mid-turn keeps the turn and its remaining time, and is drawn at once", async () => {
    const screen = mount(three());
    await advance(5_000);
    screen.refresh(three("two"));
    expect([screen.key(), screen.drawn()]).toEqual([TABLE, "two"]);
    await advance(2_000);
    screen.refresh(three("three"));
    await advance(1_999);
    expect(screen.key()).toBe(TABLE);
    await advance(1);
    expect(screen.key(), "9 s after the turn began, not after the last refresh").toBe(UPNEXT);
    screen.island.unmount();
  });

  it("a hidden tab does not queue turns: it holds, and shows the rest of the turn when it is back", async () => {
    const screen = mount(three());
    await advance(3_000);
    screen.setHidden(true);
    expect(vi.getTimerCount(), "no timer while hidden").toBe(0);
    await advance(10 * 9_000);
    expect(screen.key()).toBe(TABLE);
    screen.setHidden(false);
    await advance(5_999);
    expect(screen.key()).toBe(TABLE);
    await advance(1);
    expect(screen.key(), "one turn, not ten").toBe(UPNEXT);
    // A second time away, on the next turn, which starts from its own full time.
    screen.setHidden(true);
    await advance(60_000);
    screen.setHidden(false);
    await advance(8_999);
    expect(screen.key()).toBe(UPNEXT);
    await advance(1);
    expect(screen.key()).toBe(RESULTS);
    screen.island.unmount();
    expect([vi.getTimerCount(), screen.listeners()]).toEqual([0, 0]);
  });

  it("the device's clock being set (an hour forward, a day back) neither ends a turn early nor holds it: the turn is timed on a monotonic clock", async () => {
    let checked = 0;
    for (const step of [3_600_000, -86_400_000]) {
      const screen = mount(three());
      await advance(3_000);
      // The TV's clock is corrected (NTP, a person) in the middle of the turn, then the tab is hidden and comes back.
      vi.setSystemTime(Date.now() + step);
      screen.setHidden(true);
      await advance(1_000);
      screen.setHidden(false);
      await advance(5_999);
      expect(screen.key(), `clock moved ${step} ms: 3 s seen, 6 s left`).toBe(TABLE);
      await advance(1);
      expect(screen.key(), `clock moved ${step} ms: the turn ends when its 9 s are up`).toBe(UPNEXT);
      screen.island.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("a refresh that takes away what is on screen", () => {
  const without = (name: string) => stamp(channel([deck("a", [list("upnext"), list("results")])]), name);

  it("keeps drawing the old slide until its turn ends, then moves on in the new list", async () => {
    const screen = mount(three("one"));
    await advance(4_000);
    screen.refresh(without("two"));
    expect([screen.key(), screen.drawn()]).toEqual([TABLE, "one"]);
    // The rail's list is the new one, though.
    expect(screen.now().list.main.map((t) => t.key)).toEqual([UPNEXT, RESULTS]);
    screen.refresh(without("three"));
    expect([screen.key(), screen.drawn()], "still the last answer that held it").toEqual([TABLE, "one"]);
    await advance(5_000);
    expect([screen.key(), screen.drawn()]).toEqual([UPNEXT, "three"]);
    screen.island.unmount();
  });

  it("draws the newest again if the scene comes back inside its turn", async () => {
    const screen = mount(three("one"));
    screen.refresh(three("two"));
    screen.refresh(without("three"));
    expect(screen.drawn()).toBe("two");
    screen.refresh(three("four"));
    expect([screen.key(), screen.drawn()]).toEqual([TABLE, "four"]);
    screen.island.unmount();
  });

  it("a live match that ends mid-turn stays drawn to the end of its turn", async () => {
    const playing = stamp(channel([deck("a", [table("s1")])], [onCourt("f1", "a")]), "playing");
    const over = stamp(channel([deck("a", [table("s1")])]), "over");
    const screen = mount(playing);
    await advance(9_000);
    expect(screen.key()).toBe(LIVE);
    screen.refresh(over);
    expect([screen.key(), screen.drawn()]).toEqual([LIVE, "playing"]);
    await advance(10_000);
    expect([screen.key(), screen.drawn()]).toEqual([TABLE, "over"]);
    screen.island.unmount();
  });

  it("holding gives way only when its turn ends", async () => {
    const waiting = stamp(channel([deck("a", [table("s1")], { started: false })]), "waiting");
    const screen = mount(waiting);
    expect(screen.key()).toBe("holding");
    screen.refresh(three("started"));
    expect([screen.key(), screen.drawn()]).toEqual(["holding", "waiting"]);
    await advance(9_000);
    expect([screen.key(), screen.drawn()]).toEqual([TABLE, "started"]);
    screen.island.unmount();
  });
});

describe("stepping by hand", () => {
  it("a step forward or back starts that turn's time afresh, and follows the list the screen has now", async () => {
    const screen = mount(three());
    await advance(8_000);
    screen.now().move(1);
    expect(screen.key()).toBe(UPNEXT);
    await advance(8_999);
    expect(screen.key()).toBe(UPNEXT);
    screen.now().move(-1);
    expect(screen.key()).toBe(TABLE);
    // A refresh drops the middle scene: forward from the table is now the results, not a scene that has gone.
    screen.refresh(channel([deck("a", [table("s1"), list("results")])]));
    screen.now().move(1);
    expect(screen.key()).toBe(RESULTS);
    screen.island.unmount();
  });
});

describe("the change from one scene to the next", () => {
  it("names what is leaving for the net line's 600 ms, then nothing", async () => {
    expect(NET_MS).toBe(600);
    const screen = mount(three("one"));
    expect(screen.now().leaving, "the first paint is no change").toBeNull();
    await advance(9_000);
    expect(screen.now().leaving).toMatchObject({ turn: { key: TABLE }, data: { competitionName: "one" }, scene: 0 });
    expect(screen.now().scene).toBe(1);
    await advance(NET_MS - 1);
    expect(screen.now().leaving).not.toBeNull();
    await advance(1);
    expect(screen.now().leaving).toBeNull();
    screen.island.unmount();
  });

  it("a one-turn playlist comes round without a change: nothing leaves and the scene is the same one", async () => {
    const screen = mount(channel([deck("a", [table("s1")])]));
    let rounds = 0;
    for (let i = 0; i < 3; i++) {
      await advance(9_000);
      expect(screen.now()).toMatchObject({ turn: { key: TABLE }, scene: 0, leaving: null, seq: i + 1 });
      rounds++;
    }
    expect(rounds).toBe(3);
    screen.island.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("the empty case: a channel of no divisions holds, and unmounting leaves no timer", async () => {
    const screen = mount(channel([]));
    expect(screen.key()).toBe("holding");
    await advance(30_000);
    expect(screen.key()).toBe("holding");
    screen.island.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
