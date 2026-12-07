// Hall TV court screens, plan Task 6a: a wall's channel, `division:{id}` for every division its courts touch, by the competition's
// division door (`lib/division-realtime-auth.ts`, whose own tests prove its token handling). What is under test here is the CONNECTOR:
// it speaks the overlay channel's four words, so the hook has one vocabulary, and it must never report a wall "joined" while some of
// its divisions are not heard (that wall would silently freeze those courts instead of polling).
//   (a) one PRIVATE `division:{id}` per covered division, listening to both events the server publishes;
//   (b) `joined` only when EVERY wanted division is up, `left` when one drops from that, each once per transition;
//   (c) a division the token does not cover is never up: the wall is never joined (the hook polls), the rest still nudges it;
//   (d) the door refusing, or covering none, REJECTS and lets go of its hold;
//   (e) a heartbeat every `KEEPALIVE_MS` while joined, its reply is `heard`; neither after close;
//   (f) the door's renewed token rejoins the channels that are not up, and only those;
//   (g) close lets everything go once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KEEPALIVE_MS } from "@/lib/realtime-events";
import type { OverlayChannel } from "@/components/overlay/live/overlay-live-transport";
import { createTvDivisionConnector, type TvDivisionSession } from "../tv-division-channel";
import { intervalLedger } from "./_live-rig";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-07T10:00:00.000Z") });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Chan = { topic: string; opts: { config: { private: true } }; handlers: Map<string, () => void>; status: ((s: string) => void) | null; unsubscribed: number };

function rig(opts: { covered?: readonly string[] } = {}) {
  const chans: Chan[] = [];
  let heartbeatCb: ((status: string) => void) | null = null;
  const sendHeartbeat = vi.fn(async () => {
    heartbeatCb?.("ok");
  });
  const client = {
    realtime: {
      setAuth: vi.fn(async () => {}),
      onHeartbeat: (cb: (status: string) => void) => {
        heartbeatCb = cb;
      },
      sendHeartbeat,
    },
    channel: (topic: string, o: { config: { private: true } }): OverlayChannel => {
      const c: Chan = { topic, opts: o, handlers: new Map(), status: null, unsubscribed: 0 };
      chans.push(c);
      const channel: OverlayChannel = {
        on: (_type, filter, cb) => {
          c.handlers.set(filter.event, cb);
          return channel;
        },
        subscribe: (cb) => {
          c.status = cb;
          return channel;
        },
        unsubscribe: async () => {
          c.unsubscribed += 1;
        },
      };
      return channel;
    },
  };
  const renewed = new Set<() => void>();
  const statuses: string[] = [];
  const session: TvDivisionSession & { released: number } = {
    client,
    covers: (id) => (opts.covered ?? ["dv-a", "dv-b"]).includes(id),
    channelStatus: (s) => void statuses.push(s),
    onRenewed: (l) => {
      renewed.add(l);
      return () => renewed.delete(l);
    },
    release: () => void (session.released += 1),
    released: 0,
  };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the typed parameters are what `mock.calls` reports
  const acquire = vi.fn(async (_id: string, _o: { signal?: AbortSignal }): Promise<TvDivisionSession | null> => session);
  const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
  return { chans, client, session, acquire, on, renewed, statuses, sendHeartbeat, connect: createTvDivisionConnector({ acquire }), byTopic: (t: string) => chans.filter((c) => c.topic === t).at(-1)! };
}
const TARGET = { competitionId: "comp-1", divisionIds: ["dv-a", "dv-b"] };

describe("createTvDivisionConnector", () => {
  it("opens one private channel per division on the competition's door, hearing both events, and reports a change from either", async () => {
    const r = rig();
    const close = await r.connect(TARGET, r.on);
    expect(r.acquire).toHaveBeenCalledWith("comp-1", expect.objectContaining({}));
    expect(r.chans.map((c) => c.topic).sort()).toEqual(["division:dv-a", "division:dv-b"]);
    let events = 0;
    for (const c of r.chans) {
      expect(c.opts, "private, as the policy requires").toEqual({ config: { private: true } });
      expect([...c.handlers.keys()].sort(), "a score and a schedule edit").toEqual(["schedule_changed", "state_changed"]);
      for (const h of c.handlers.values()) {
        h();
        events++;
      }
    }
    expect(r.on.changed).toHaveBeenCalledTimes(events);
    expect(events).toBe(4);
    close();
  });

  it("is `joined` only when EVERY division is up, once; `left` when one drops, once; joined again when it is back (the sequence, not a lucky single)", async () => {
    const r = rig();
    await r.connect(TARGET, r.on);
    r.byTopic("division:dv-a").status!("SUBSCRIBED");
    expect(r.on.joined, "half the wall").not.toHaveBeenCalled();
    r.byTopic("division:dv-b").status!("SUBSCRIBED");
    expect(r.on.joined).toHaveBeenCalledTimes(1);
    r.byTopic("division:dv-b").status!("SUBSCRIBED"); // a repeat status: no second join
    expect(r.on.joined).toHaveBeenCalledTimes(1);

    r.byTopic("division:dv-a").status!("CHANNEL_ERROR");
    expect(r.on.left).toHaveBeenCalledTimes(1);
    r.byTopic("division:dv-a").status!("CLOSED");
    expect(r.on.left, "already down: not left twice").toHaveBeenCalledTimes(1);
    r.byTopic("division:dv-a").status!("SUBSCRIBED");
    expect(r.on.joined).toHaveBeenCalledTimes(2);
    expect(r.statuses, "every status reaches the door (its backoff and its reset)").toEqual(["SUBSCRIBED", "SUBSCRIBED", "SUBSCRIBED", "CHANNEL_ERROR", "CLOSED", "SUBSCRIBED"]);
  });

  it("a division the token does not cover is never up: the wall is never `joined` (the hook polls) while the covered one still nudges it", async () => {
    const r = rig({ covered: ["dv-a"] });
    const close = await r.connect(TARGET, r.on);
    expect(r.chans.map((c) => c.topic), "only the covered one is opened").toEqual(["division:dv-a"]);
    r.byTopic("division:dv-a").status!("SUBSCRIBED");
    expect(r.on.joined, "one of two heard is not a joined wall").not.toHaveBeenCalled();
    r.byTopic("division:dv-a").handlers.get("state_changed")!();
    expect(r.on.changed, "but what it hears is read").toHaveBeenCalledTimes(1);
    close();
  });

  it("rejects when the door refuses (null) or covers none of the wall's divisions, opening nothing and letting go of its hold", async () => {
    const refused = rig();
    refused.acquire.mockResolvedValueOnce(null);
    await expect(refused.connect(TARGET, refused.on)).rejects.toThrow();
    expect(refused.chans).toHaveLength(0);

    const none = rig({ covered: [] });
    await expect(none.connect(TARGET, none.on)).rejects.toThrow();
    expect(none.chans, "nothing opened").toHaveLength(0);
    expect(none.session.released, "the hold on the door is given back").toBe(1);
  });

  it("hands the door the caller's abort signal, so a screen that goes while the door is being retried stops it", async () => {
    const r = rig();
    const ac = new AbortController();
    const close = await r.connect(TARGET, r.on, ac.signal);
    expect(r.acquire.mock.calls[0]![1].signal).toBe(ac.signal);
    close();
  });

  it("sends a heartbeat every KEEPALIVE_MS while joined and not before, hears its reply, and stops at close", async () => {
    const r = rig();
    const ledger = intervalLedger();
    const connect = createTvDivisionConnector({ acquire: r.acquire });
    const close = await connect(TARGET, r.on);
    expect(ledger.made, "one keepalive interval").toEqual([KEEPALIVE_MS]);
    await vi.advanceTimersByTimeAsync(3 * KEEPALIVE_MS);
    expect(r.sendHeartbeat, "not joined: nothing to keep alive").not.toHaveBeenCalled();
    await r.client.realtime.sendHeartbeat(); // someone else's heartbeat on the shared client, answered "ok" while the wall is not joined
    expect(r.on.heard, "a reply while the wall is not joined is not proof of life").not.toHaveBeenCalled();
    r.sendHeartbeat.mockClear();

    r.byTopic("division:dv-a").status!("SUBSCRIBED");
    r.byTopic("division:dv-b").status!("SUBSCRIBED");
    await vi.advanceTimersByTimeAsync(KEEPALIVE_MS - 1);
    expect(r.sendHeartbeat).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(r.sendHeartbeat).toHaveBeenCalledTimes(1);
    expect(r.on.heard, "its reply is proof of life").toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * KEEPALIVE_MS);
    expect(r.on.heard).toHaveBeenCalledTimes(6);

    r.byTopic("division:dv-b").status!("CLOSED"); // one drops: no longer joined, no more heartbeats
    await vi.advanceTimersByTimeAsync(3 * KEEPALIVE_MS);
    expect(r.on.heard).toHaveBeenCalledTimes(6);

    r.byTopic("division:dv-b").status!("SUBSCRIBED");
    close();
    expect(ledger.live.size, "close lets the interval go").toBe(0);
    const sent = r.sendHeartbeat.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3 * KEEPALIVE_MS);
    expect(r.sendHeartbeat.mock.calls.length, "and nothing is sent after it").toBe(sent);
    await r.client.realtime.sendHeartbeat();
    expect(r.on.heard, "a reply after close reaches nobody").toHaveBeenCalledTimes(6);
  });

  it("the door's renewed token rejoins the channels that are NOT up, letting the dead one go first, and leaves the healthy one alone", async () => {
    const r = rig();
    await r.connect(TARGET, r.on);
    r.byTopic("division:dv-a").status!("SUBSCRIBED");
    r.byTopic("division:dv-b").status!("SUBSCRIBED");
    const healthy = r.byTopic("division:dv-a");
    const dead = r.byTopic("division:dv-b");
    dead.status!("CLOSED");
    expect(r.renewed.size, "one listener on the door").toBe(1);

    for (const l of [...r.renewed]) l();
    expect(dead.unsubscribed, "the dead channel is let go").toBe(1);
    expect(healthy.unsubscribed, "the healthy one is not touched").toBe(0);
    expect(r.chans.filter((c) => c.topic === "division:dv-b")).toHaveLength(2);
    expect(r.chans.filter((c) => c.topic === "division:dv-a")).toHaveLength(1);
    const fresh = r.byTopic("division:dv-b");
    expect(fresh).not.toBe(dead);
    fresh.status!("SUBSCRIBED");
    expect(r.on.joined, "back to joined on the new channel").toHaveBeenCalledTimes(2);

    // What the let-go channel says late never speaks for the new one: not its status (the door would re-fetch for a channel nobody
    // holds), not its events.
    const lefts = r.on.left.mock.calls.length;
    const reported = r.statuses.length;
    const changed = r.on.changed.mock.calls.length;
    dead.status!("CLOSED");
    dead.handlers.get("state_changed")!();
    expect(r.on.left.mock.calls.length).toBe(lefts);
    expect(r.statuses.length, "the door heard nothing from the dead channel").toBe(reported);
    expect(r.on.changed.mock.calls.length, "and no change from it").toBe(changed);
  });

  it("close lets every channel go once, stops listening to the door, gives the hold back, and nothing speaks afterwards", async () => {
    const r = rig();
    const close = await r.connect(TARGET, r.on);
    r.byTopic("division:dv-a").status!("SUBSCRIBED");
    r.byTopic("division:dv-b").status!("SUBSCRIBED");
    close();
    expect(r.chans.map((c) => c.unsubscribed)).toEqual([1, 1]);
    expect(r.renewed.size).toBe(0);
    expect(r.session.released).toBe(1);

    const before = { changed: r.on.changed.mock.calls.length, left: r.on.left.mock.calls.length, joined: r.on.joined.mock.calls.length };
    for (const c of r.chans) {
      c.handlers.get("state_changed")!();
      c.status!("CLOSED");
    }
    expect({ changed: r.on.changed.mock.calls.length, left: r.on.left.mock.calls.length, joined: r.on.joined.mock.calls.length }).toEqual(before);
  });
});
