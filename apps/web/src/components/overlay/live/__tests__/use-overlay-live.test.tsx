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

function fakes() {
  let seq = 0;
  const read = vi.fn(async () => data(++seq));
  let on!: ChannelEvents;
  const close = vi.fn();
  const connect = vi.fn(async (_t: unknown, events: ChannelEvents) => {
    on = events;
    return close;
  });
  const titles: string[] = [];
  const deps: Partial<OverlayLiveDeps> = { read, connect, setTitle: (t) => titles.push(t) };
  return { deps, read, connect, close, titles, channel: () => on };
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

describe("useOverlayLive", () => {
  it("reads once on mount", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledWith({ fixtureId: "f1", overlayKey: "k1" });
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(island.seq()).toBe("1");
    expect(island.health()).toBe("ready");
  });

  it("reads once after reconnect", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await vi.advanceTimersByTimeAsync(0);
    f.channel().joined(); // the first join is not a reconnect
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.channel().left();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.channel().joined();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(island.seq()).toBe("2");
  });

  it("reads once when the match moves, and never for a heartbeat", async () => {
    const f = fakes();
    mount(f.deps);
    await vi.advanceTimersByTimeAsync(0);
    f.channel().heard();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(1);
    f.channel().changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  it("never reads on a timer over 5 minutes of fake time", async () => {
    const f = fakes();
    mount(f.deps);
    await vi.advanceTimersByTimeAsync(0);
    f.channel().joined();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("sets document.title", async () => {
    const doc = { title: "" };
    vi.stubGlobal("document", doc);
    const f = fakes();
    mount({ read: f.deps.read, connect: f.deps.connect });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.title).toBe("seazn-overlay:ready");
    f.channel().joined();
    f.channel().heard();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(doc.title).toBe("seazn-overlay:alive:1");
  });

  it("titles stale after 20 s of silence and fresh after a rejoin and one read", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await vi.advanceTimersByTimeAsync(0);
    f.channel().left();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(f.titles).toContain("seazn-overlay:stale");
    expect(island.health()).toBe("stale");
    f.channel().joined();
    await vi.advanceTimersByTimeAsync(0);
    expect(f.titles.at(-1)).toBe("seazn-overlay:fresh");
    expect(island.health()).toBe("ready");
  });

  it("closes the channel and stops its clock on unmount", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await vi.advanceTimersByTimeAsync(0);
    island.unmount();
    expect(f.close).toHaveBeenCalledTimes(1);
    const before = f.titles.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.titles.length).toBe(before);
  });

  it("a channel that cannot be had leaves the one read and no read on a timer", async () => {
    const f = fakes();
    mount({ ...f.deps, connect: vi.fn(async () => Promise.reject(new Error("403"))) });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  it("a failed read draws nothing and is not retried on a timer", async () => {
    const f = fakes();
    const read = vi.fn(async () => Promise.reject(new Error("500")));
    const island = mount({ ...f.deps, read });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(read).toHaveBeenCalledTimes(1);
    expect(island.seq()).toBe("none");
    expect(f.titles).toEqual([]);
  });
});
