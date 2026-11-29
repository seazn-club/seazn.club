// The live module's adapter, through the real hook on fake timers with a fake realtime channel and a fake read. The
// title strings are the phone's contract and are typed here as literals.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { ChannelEvents } from "../overlay-live-transport";
import { useOverlayLive, type OverlayLiveDeps } from "../use-overlay-live";

const NOW = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const data = (seq: number): OverlayLiveData => ({ status: "in_play", summary: null, outcome: null, lastSeq: seq, venueTz: "UTC" });

/** A fake server whose score is `server.seq`; every read answers with the score as it is when the read is MADE. */
function fakes() {
  const server = { seq: 1 };
  const read = vi.fn(async () => data(server.seq));
  let on!: ChannelEvents;
  const close = vi.fn();
  const connect = vi.fn(async (_t: unknown, events: ChannelEvents) => {
    on = events;
    return close;
  });
  const titles: string[] = [];
  const deps: Partial<OverlayLiveDeps> = { read, connect, setTitle: (t) => titles.push(t) };
  return { deps, read, connect, close, titles, server, channel: () => on };
}

type P = { deps: Partial<OverlayLiveDeps> };
function Probe({ deps }: P) {
  const live = useOverlayLive({ fixtureId: "f1", overlayKey: "k1", host: "phone" }, deps);
  return <i data-health={live.health} data-seq={live.data ? String(live.data.lastSeq) : "none"} />;
}
// What the hook last handed the page, read off the rendered probe.
function mount(deps: Partial<OverlayLiveDeps>) {
  const island = renderIsland<P>(Probe, { deps });
  const seen = () => island.tree()[0]!.props as { "data-health": string; "data-seq": string };
  return { ...island, health: () => seen()["data-health"], seq: () => seen()["data-seq"] };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("useOverlayLive", () => {
  it("reads once on mount", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined(); // the mount's read is the first join's: one read, not two
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledWith({ fixtureId: "f1", overlayKey: "k1" });
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(island.seq()).toBe("1");
    expect(island.health()).toBe("ready");
  });

  it("a change before the first join is read on join", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    expect(f.read, "nothing is read before the channel is joined").not.toHaveBeenCalled();
    f.server.seq = 5; // the score moves while the token and socket are being set up
    f.channel().joined();
    await settle();
    expect(island.seq()).toBe("5");
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("reads once after reconnect", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    f.channel().left();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.server.seq = 2;
    f.channel().joined();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(island.seq()).toBe("2");
  });

  it("reads once when the match moves, and never for a heartbeat while healthy", async () => {
    const f = fakes();
    mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    f.channel().heard();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    f.channel().changed();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it("never reads on a timer over 5 minutes of fake time", async () => {
    const f = fakes();
    mount(f.deps);
    await settle();
    f.channel().joined();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("sets document.title", async () => {
    const doc = { title: "" };
    vi.stubGlobal("document", doc);
    const f = fakes();
    mount({ read: f.deps.read, connect: f.deps.connect });
    await settle();
    f.channel().joined();
    await settle();
    expect(doc.title).toBe("seazn-overlay:ready");
    f.channel().heard();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(doc.title).toBe("seazn-overlay:alive:1");
  });

  // Task 4b review fix 1 (coordinator's ruling): a join is not proof of life. A rejoin while stale reads once, and the
  // page leaves stale only on a heartbeat reply while joined (the transport sends `heard` only then).
  it("titles stale after 20 s of silence; a rejoin reads once but only a heartbeat while joined makes it fresh", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    f.channel().left();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(f.titles).toContain("seazn-overlay:stale");
    expect(island.health()).toBe("stale");
    f.server.seq = 2;
    f.channel().joined();
    await settle();
    expect(f.read, "the rejoin reads").toHaveBeenCalledTimes(2);
    expect(island.seq(), "and its score is drawn").toBe("2");
    expect(f.titles.at(-1), "but a join is not recovery").toBe("seazn-overlay:stale");
    expect(island.health()).toBe("stale");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(island.health(), "nor does time make it so").toBe("stale");
    f.channel().heard();
    await settle();
    expect(f.read, "the heartbeat's one recovery read").toHaveBeenCalledTimes(3);
    expect(f.titles.at(-1)).toBe("seazn-overlay:fresh");
    expect(island.health()).toBe("ready");
  });

  it("a page whose first join came late still goes stale when its channel keeps closing", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await vi.advanceTimersByTimeAsync(21_000); // the mount's silence runs out before the channel joins
    f.channel().joined();
    await settle();
    expect(island.health()).toBe("ready");
    f.channel().left(); // closed at once; the health clock has not yet stamped the first draw
    await vi.advanceTimersByTimeAsync(15_000);
    f.channel().joined(); // a replacement joins and is closed again; no heartbeat while joined
    f.channel().left();
    await vi.advanceTimersByTimeAsync(5_500);
    // 20.5 s after the first leave: the leave's own silence has run out, though the clock's 20 s from its stamp has not.
    expect(island.health(), "stale 20 s after the first leave, though the mount's silence had already fired").toBe("stale");
  });

  it("a second leave does not push the stale point back", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    f.channel().left();
    await vi.advanceTimersByTimeAsync(15_000);
    f.channel().joined(); // a join that is closed again at once: not proof of life
    f.channel().left();
    await vi.advanceTimersByTimeAsync(5_500);
    expect(island.health(), "stale 20 s after the FIRST leave").toBe("stale");
  });

  it("stale recovers with one read when heartbeats return", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    await vi.advanceTimersByTimeAsync(25_000); // joined, but no reply for 20 s: stale on the clock alone
    expect(island.health()).toBe("stale");
    expect(f.read).toHaveBeenCalledTimes(1);
    f.channel().heard();
    f.channel().heard(); // a second reply while the recovery read is out is not a second read
    await settle();
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(f.titles.at(-1)).toBe("seazn-overlay:fresh");
    expect(island.health()).toBe("ready");
    f.channel().heard(); // healthy again: a heartbeat is only proof of life
    await settle();
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it("a read already in flight when stale began does not emit fresh", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    let release!: () => void;
    f.read.mockImplementationOnce(() => new Promise<OverlayLiveData>((r) => (release = () => r(data(9)))));
    f.channel().changed(); // a read goes out and hangs
    await vi.advanceTimersByTimeAsync(25_000);
    expect(island.health()).toBe("stale");
    release();
    await settle();
    expect(f.titles).not.toContain("seazn-overlay:fresh");
    expect(island.health()).toBe("stale");
    f.channel().heard(); // proof the socket is alive: the recovery read
    await settle();
    expect(f.titles.at(-1)).toBe("seazn-overlay:fresh");
  });

  it("failed first read retries on the next heartbeat reply, not on a timer", async () => {
    const f = fakes();
    f.read.mockRejectedValueOnce(new Error("500"));
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(island.seq()).toBe("none");
    expect(f.titles).toEqual([]);
    f.channel().heard();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(island.seq()).toBe("1");
    expect(f.titles).toEqual(["seazn-overlay:ready"]);
  });

  it("two failed reads in a row retry only once until a join or a message", async () => {
    const f = fakes();
    f.read.mockRejectedValue(new Error("500"));
    const island = mount(f.deps);
    await settle();
    f.channel().joined(); // read 1 fails
    await settle();
    for (let i = 0; i < 5; i++) {
      f.channel().heard(); // heartbeat replies every 10 s, as the transport's keepalive makes them
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(f.read, "one retry, then silence").toHaveBeenCalledTimes(2);
    f.channel().changed(); // a message reads again
    await settle();
    expect(f.read).toHaveBeenCalledTimes(3);
    f.channel().joined(); // so does a join, and it re-arms one heartbeat retry
    await settle();
    expect(f.read).toHaveBeenCalledTimes(4);
    f.read.mockResolvedValueOnce(data(1));
    f.channel().heard();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(5);
    expect(island.seq()).toBe("1");
  });

  it("after unmount a heartbeat reply never reads", async () => {
    const f = fakes();
    f.read.mockRejectedValue(new Error("500"));
    const island = mount(f.deps);
    await settle();
    f.channel().joined();
    await settle();
    island.unmount();
    f.channel().heard(); // the shared socket's handler outlives the page
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("a connect failure after unmount does not read", async () => {
    const f = fakes();
    let fail!: () => void;
    const connect = vi.fn(() => new Promise<() => void>((_, rej) => (fail = () => rej(new Error("403")))));
    const island = mount({ ...f.deps, connect });
    await settle();
    island.unmount();
    fail();
    await settle();
    expect(f.read).not.toHaveBeenCalled();
  });

  it("a closer that throws is not a connect failure", async () => {
    const f = fakes();
    let resolve!: (close: () => void) => void;
    const connect = vi.fn(() => new Promise<() => void>((r) => (resolve = r)));
    const island = mount({ ...f.deps, connect });
    await settle();
    island.unmount();
    resolve(() => {
      throw new Error("close");
    });
    await settle();
    expect(f.read).not.toHaveBeenCalled();
  });

  it("closes the channel and stops its clock on unmount", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    island.unmount();
    expect(f.close).toHaveBeenCalledTimes(1);
    const before = f.titles.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.titles.length).toBe(before);
  });

  it("a channel that cannot be had still reads once, and never on a timer", async () => {
    const f = fakes();
    mount({ ...f.deps, connect: vi.fn(async () => Promise.reject(new Error("403"))) });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("an inline overrides object does not reconnect on every render", async () => {
    const f = fakes();
    const island = renderIsland<P>(Probe, { deps: { ...f.deps } });
    await settle();
    island.rerender({ deps: { ...f.deps } });
    island.rerender({ deps: { ...f.deps } });
    await settle();
    expect(f.connect).toHaveBeenCalledTimes(1);
  });
});
