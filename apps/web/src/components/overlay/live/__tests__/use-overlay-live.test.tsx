// The live module's adapter, through the real hook on fake timers with a fake realtime channel and a fake read. The
// title strings are the phone's contract and are typed here as literals.
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { OVERLAY_TITLE_HOLD_MS } from "@/lib/overlay-title";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { ChannelEvents, ReadOverlay } from "../overlay-live-transport";
import { useOverlayLive, type OverlayLiveDeps } from "../use-overlay-live";
import type { TitleChannel } from "../overlay-title-queue";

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
  const read = vi.fn<ReadOverlay>(async () => data(server.seq));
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
  const live = useOverlayLive({ fixtureId: "f1", overlayKey: "k1", host: "phone", seedLastSeq: null }, deps);
  return <i data-health={live.health} data-seq={live.data ? String(live.data.lastSeq) : "none"} />;
}
// What the hook last handed the page, read off the rendered probe.
function mount(deps: Partial<OverlayLiveDeps>) {
  const island = renderIsland<P>(Probe, { deps });
  const seen = () => island.tree()[0]!.props as { "data-health": string; "data-seq": string };
  return { ...island, health: () => seen()["data-health"], seq: () => seen()["data-seq"] };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

// M3 (T4b review): the 250 ms title hold ran on `Date.now()`, a wall clock. A clock stepped BACK (a sync, a manual change, a phone
// that wakes with a corrected time) while a word waits made the queue believe its hold had an hour to run. `performance.now()`
// never steps. The hook's DEFAULT clock is the thing under test, so no `now` override is passed.
describe("the title queue's default clock", () => {
  /** Hands the hook's own title channel out through an effect (a render writing to a prop is what `react-hooks/immutability` refuses). */
  function TitlesProbe({ deps, onTitles }: { deps: Partial<OverlayLiveDeps>; onTitles: (t: TitleChannel) => void }) {
    const live = useOverlayLive({ fixtureId: "f1", overlayKey: "k1", host: "phone", seedLastSeq: null }, deps);
    useEffect(() => {
      onTitles(live.titles);
    }, [live.titles, onTitles]);
    return <i />;
  }

  it("M3: a wall clock stepped back an hour while a card word waits out its hold does not stall it (a monotonic clock drives the hold)", async () => {
    const f = fakes();
    const out: { titles?: TitleChannel } = {};
    renderIsland<{ deps: Partial<OverlayLiveDeps>; onTitles: (t: TitleChannel) => void }>(TitlesProbe, {
      deps: f.deps,
      onTitles: (t) => {
        out.titles = t;
      },
    });
    await settle();
    const titles = out.titles!;
    titles.health("seazn-overlay:ready", false);
    titles.cardOn("scene:starting:1");
    expect(f.titles, "premise: ready written, the card word waits behind its hold").toEqual(["seazn-overlay:ready"]);
    vi.setSystemTime(Date.now() - 3_600_000);
    await vi.advanceTimersByTimeAsync(OVERLAY_TITLE_HOLD_MS);
    expect(f.titles, "the word is written when its hold is out, whatever the wall clock did").toEqual(["seazn-overlay:ready", "seazn-overlay:card-on:scene:starting:1"]);
  });

  it("M3 (the other direction): a wall clock stepped FORWARD an hour does not cut the hold short", async () => {
    const f = fakes();
    const out: { titles?: TitleChannel } = {};
    renderIsland<{ deps: Partial<OverlayLiveDeps>; onTitles: (t: TitleChannel) => void }>(TitlesProbe, {
      deps: f.deps,
      onTitles: (t) => {
        out.titles = t;
      },
    });
    await settle();
    const titles = out.titles!;
    titles.health("seazn-overlay:ready", false);
    vi.setSystemTime(Date.now() + 3_600_000); // an hour later by the wall, no time at all by the monotonic clock
    titles.cardOn("scene:starting:1");
    expect(f.titles, "still inside ready's hold: the card word waits").toEqual(["seazn-overlay:ready"]);
    await vi.advanceTimersByTimeAsync(OVERLAY_TITLE_HOLD_MS);
    expect(f.titles).toEqual(["seazn-overlay:ready", "seazn-overlay:card-on:scene:starting:1"]);
  });
});

describe("useOverlayLive", () => {
  it("reads once on mount", async () => {
    const f = fakes();
    const island = mount(f.deps);
    await settle();
    f.channel().joined(); // the mount's read is the first join's: one read, not two
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledWith({ fixtureId: "f1", host: "phone", overlayKey: "k1" });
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
    // The phone's titles go through the queue (T4b): a word written within one hold of the last (here the second alive beat,
    // on the same second) waits for it, so the stale word is written at most one hold late. The health state is not delayed.
    expect(island.health()).toBe("stale");
    await vi.advanceTimersByTimeAsync(OVERLAY_TITLE_HOLD_MS);
    expect(f.titles).toContain("seazn-overlay:stale");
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
    // The server is where the hung read found it: a recovery read BELOW 9 would be a staler read, dropped (R40, T2).
    f.server.seq = 9;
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

// ---- Per-sport overlay T2: every host, the channel's state, and the stale-read drop (R40) ----

type HostTarget = { host: "phone" | "compositor" | "browser"; overlayKey?: string; relay?: { sid: string; st: string } };
const HOSTS: Record<HostTarget["host"], HostTarget> = {
  phone: { host: "phone", overlayKey: "pk" },
  browser: { host: "browser", overlayKey: "obs-key" },
  compositor: { host: "compositor", relay: { sid: "s1", st: "st1" } },
};
type HP = { t: HostTarget; seed: number | null; deps: Partial<OverlayLiveDeps> };
function HostProbe({ t, seed, deps }: HP) {
  const live = useOverlayLive({ fixtureId: "f1", ...t, seedLastSeq: seed }, deps);
  return (
    <i
      data-health={live.health}
      data-seq={live.data ? String(live.data.lastSeq) : "none"}
      data-channel={live.channel}
      data-at={live.receivedAt === null ? "none" : String(live.receivedAt)}
    />
  );
}
function mountHost(t: HostTarget, deps: Partial<OverlayLiveDeps>, seed: number | null = null) {
  const island = renderIsland<HP>(HostProbe, { t, seed, deps });
  const seen = () =>
    island.tree()[0]!.props as { "data-health": string; "data-seq": string; "data-channel": string; "data-at": string };
  return {
    ...island,
    health: () => seen()["data-health"],
    seq: () => seen()["data-seq"],
    channel: () => seen()["data-channel"],
    at: () => seen()["data-at"],
  };
}
/** A read that answers each `lastSeq` in turn, then the last one for ever. */
function scripted(...seqs: (number | null)[]) {
  let i = 0;
  return vi.fn(async () => data(seqs[Math.min(i++, seqs.length - 1)] as number));
}

describe("useOverlayLive on every host (per-sport overlay T2)", () => {
  for (const host of ["browser", "compositor"] as const) {
    it(`${host}: one read per join and per message, none on a clock`, async () => {
      const f = fakes();
      mountHost(HOSTS[host], f.deps);
      await settle();
      f.channel().joined();
      await settle();
      for (let i = 0; i < 12; i++) {
        await vi.advanceTimersByTimeAsync(10_000); // 120 s idle, a heartbeat reply every keepalive proving life
        f.channel().heard();
      }
      await settle();
      expect(f.titles.filter((t) => t.startsWith("seazn-overlay:alive:")).length, "alive throughout").toBeGreaterThan(0);
      expect(f.titles, "never stale").not.toContain("seazn-overlay:stale");
      expect(f.read, "one read on join, none in 120 s idle").toHaveBeenCalledTimes(1);
      f.channel().changed();
      await settle();
      expect(f.read, "one more for the one change").toHaveBeenCalledTimes(2);
      const target = f.read.mock.calls[0]![0];
      expect(target.host).toBe(host);
      if (host === "compositor") expect(target.relay, "the compositor's read carries its relay access").toEqual({ sid: "s1", st: "st1" });
      else expect(target.relay, "a host never carries a credential it was not given").toBeUndefined();
    });
  }

  it("no channel: exactly one read, stale after 20 s, data kept, channel none", async () => {
    const f = fakes();
    f.connect.mockImplementationOnce(async () => {
      throw new Error("403");
    });
    const island = mountHost(HOSTS.browser, f.deps);
    await settle();
    await settle();
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(island.health()).toBe("ready");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(island.health(), "no channel: nothing proves life").toBe("stale");
    expect(island.seq(), "the score is kept").toBe("1");
    expect(island.channel(), "never joined").toBe("none");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(f.read, "and never read again on a clock").toHaveBeenCalledTimes(1);
  });

  it("joined then left → lost; a refused join before any join stays none", async () => {
    const f = fakes();
    const island = mountHost(HOSTS.phone, f.deps);
    await settle();
    f.channel().left(); // a refused first join
    await settle();
    expect(island.channel(), "a leave before any join is not a lost channel").toBe("none");
    f.channel().joined();
    await settle();
    expect(island.channel()).toBe("joined");
    f.channel().left();
    await settle();
    expect(island.channel()).toBe("lost");
    f.channel().joined();
    await settle();
    expect(island.channel(), "a rejoin").toBe("joined");
  });

  it("receivedAt is the wall time the newest read was applied", async () => {
    const f = fakes();
    const island = mountHost(HOSTS.phone, f.deps);
    await settle();
    expect(island.at(), "nothing received before the first read").toBe("none");
    f.channel().joined();
    await settle();
    expect(island.at()).toBe(String(NOW));
    await vi.advanceTimersByTimeAsync(7_000);
    f.channel().changed();
    await settle();
    expect(island.at()).toBe(String(NOW + 7_000));
  });

  it("re-render with an equal new relay literal connects once (I11); a new st reconnects", async () => {
    const f = fakes();
    const island = renderIsland<HP>(HostProbe, { t: { host: "compositor", relay: { sid: "s1", st: "a" } }, seed: null, deps: f.deps });
    await settle();
    island.rerender({ t: { host: "compositor", relay: { sid: "s1", st: "a" } }, seed: null, deps: f.deps });
    island.rerender({ t: { host: "compositor", relay: { sid: "s1", st: "a" } }, seed: null, deps: f.deps });
    await settle();
    expect(f.connect, "an equal literal is the same target").toHaveBeenCalledTimes(1);
    island.rerender({ t: { host: "compositor", relay: { sid: "s1", st: "b" } }, seed: null, deps: f.deps });
    await settle();
    expect(f.connect, "the positive pair: a new st is a new target").toHaveBeenCalledTimes(2);
    expect(f.close, "the old channel is closed").toHaveBeenCalledTimes(1);
  });

  // R40, the stale read (round 10, r7-I2; round 11, r8-m1): S1–S6, positive/negative pairs, on every host.
  const STALE_ROWS = ["S1", "S2", "S3", "S4", "S5", "S6"] as const;
  for (const host of ["phone", "browser", "compositor"] as const) {
    describe(`${host}: a staler read never reaches the page`, () => {
      let rows = 0;
      afterEach(() => {
        rows += 1;
      });

      it("S1: seedLastSeq 0, reads 5 then 3 → data still carries 5 (pair: 5 then 6 → 6)", async () => {
        for (const [second, want] of [
          [3, "5"],
          [6, "6"],
        ] as const) {
          const f = fakes();
          f.deps.read = scripted(5, second);
          const island = mountHost(HOSTS[host], f.deps, 0);
          await settle();
          f.channel().joined();
          await settle();
          expect(island.seq()).toBe("5");
          f.channel().changed();
          await settle();
          expect(island.seq(), `then ${second}`).toBe(want);
          island.unmount();
        }
      });

      it("S2: 5 then 5 → applied (an equal lastSeq is not stale)", async () => {
        const f = fakes();
        const read = scripted(5, 5);
        f.deps.read = read;
        const island = mountHost(HOSTS[host], f.deps, 0);
        await settle();
        f.channel().joined();
        await settle();
        const at = island.at();
        await vi.advanceTimersByTimeAsync(1_000);
        f.channel().changed();
        await settle();
        expect(read).toHaveBeenCalledTimes(2);
        expect(island.at(), "the equal read was applied: a new arrival").not.toBe(at);
      });

      it("S3: seedLastSeq 7, a read at 6 → nothing applied (pair: a read at 7 → applied)", async () => {
        for (const [answer, want] of [
          [6, "none"],
          [7, "7"],
        ] as const) {
          const f = fakes();
          f.deps.read = scripted(answer);
          const island = mountHost(HOSTS[host], f.deps, 7);
          await settle();
          f.channel().joined();
          await settle();
          expect(island.seq(), `a read at ${answer} under the seed 7`).toBe(want);
          island.unmount();
        }
      });

      it("S4: null after 0 → applied (null ≡ 0)", async () => {
        const f = fakes();
        f.deps.read = vi.fn(async () => ({ ...data(0), lastSeq: null }));
        const island = mountHost(HOSTS[host], f.deps, 0);
        await settle();
        f.channel().joined();
        await settle();
        expect(island.seq(), "a null lastSeq at a 0 watermark is applied").toBe("null");
      });

      it("S5 loading: seed 7, the first read answers 6 → no ready, the next heartbeat reads again; 7 → ready (pair: 7 at once → ready)", async () => {
        for (const [first, readyAtOnce] of [
          [6, false],
          [7, true],
        ] as const) {
          const f = fakes();
          const read = scripted(first, 7);
          f.deps.read = read;
          mountHost(HOSTS[host], f.deps, 7);
          await settle();
          f.channel().joined();
          await settle();
          expect(f.titles.includes("seazn-overlay:ready"), `first read ${first}`).toBe(readyAtOnce);
          if (!readyAtOnce) {
            f.channel().heard(); // a loading page still needs a read: the heartbeat asks again
            await settle();
            expect(read, "the dropped read did not mark the page as having data").toHaveBeenCalledTimes(2);
            expect(f.titles.at(-1)).toBe("seazn-overlay:ready");
          }
        }
      });

      it("S6 stale: a ready page at 5 goes stale; a heartbeat's read answers 4 → no fresh, the next reads again; 5 → fresh (pair: 5 at once → fresh)", async () => {
        for (const [first, freshAtOnce] of [
          [4, false],
          [5, true],
        ] as const) {
          const f = fakes();
          const read = scripted(5, first, 5);
          f.deps.read = read;
          mountHost(HOSTS[host], f.deps, 0);
          await settle();
          f.channel().joined();
          await settle();
          f.channel().heard();
          await settle();
          expect(f.titles.at(-1)).toBe("seazn-overlay:ready");
          f.channel().left(); // the channel goes quiet
          await vi.advanceTimersByTimeAsync(21_000);
          expect(f.titles.at(-1)).toBe("seazn-overlay:stale");
          f.channel().heard(); // recovery: one read
          await settle();
          expect(f.titles.at(-1) === "seazn-overlay:fresh", `the recovery read answers ${first}`).toBe(freshAtOnce);
          if (!freshAtOnce) {
            f.channel().heard();
            await settle();
            expect(read, "a stale page re-reads on each heartbeat until a read is applied").toHaveBeenCalledTimes(3);
            expect(f.titles.at(-1)).toBe("seazn-overlay:fresh");
          }
        }
      });

      it("every row ran on this host", () => {
        expect(rows, "S1–S6, counted").toBe(STALE_ROWS.length);
      });
    });
  }
});

// Review M1 (PR 1): `queued: host === "phone"` was pinned by nothing — `queued: true` kept all 56 tests green and sent the
// OBS and compositor health words through the 250 ms hold. The split is driven through the hook's OWN title channel (the
// one it hands the stage), with the default clock, on every host: the phone holds its second word and writes a card word;
// every other host writes straight and ignores card words.
describe("the title channel is queued on the phone and on no other host (queued: host === \"phone\")", () => {
  type TP = { t: HostTarget; deps: Partial<OverlayLiveDeps>; onTitles: (c: TitleChannel) => void };
  function HostTitles({ t, deps, onTitles }: TP) {
    const live = useOverlayLive({ fixtureId: "f1", ...t, seedLastSeq: null }, deps);
    useEffect(() => {
      onTitles(live.titles);
    }, [live.titles, onTitles]);
    return <i />;
  }
  /** Mounts the hook on `host` and hands back its title channel and the words its writer saw. */
  async function mountTitles(host: HostTarget["host"]) {
    const f = fakes();
    const out: { titles?: TitleChannel } = {};
    renderIsland<TP>(HostTitles, { t: HOSTS[host], deps: f.deps, onTitles: (c) => (out.titles = c) });
    await settle();
    return { titles: out.titles!, written: f.titles };
  }

  for (const host of ["browser", "compositor"] as const) {
    it(`${host}: two health words are both written at once, and a card word is never written`, async () => {
      const { titles, written } = await mountTitles(host);
      titles.health("seazn-overlay:ready", false);
      titles.health("seazn-overlay:alive:1", false);
      titles.cardOn("scene:starting:1");
      expect(written, "no timer was advanced: the second word did not wait out a hold").toEqual(["seazn-overlay:ready", "seazn-overlay:alive:1"]);
      await vi.advanceTimersByTimeAsync(10 * OVERLAY_TITLE_HOLD_MS);
      expect(written, "and no card word is written later either").toEqual(["seazn-overlay:ready", "seazn-overlay:alive:1"]);
    });
  }

  it("phone (the positive pair): the second word waits out the hold, and the card word follows it", async () => {
    const { titles, written } = await mountTitles("phone");
    titles.health("seazn-overlay:ready", false);
    titles.health("seazn-overlay:alive:1", false);
    titles.cardOn("scene:starting:1");
    expect(written, "the first word is written at once, the second waits behind its hold").toEqual(["seazn-overlay:ready"]);
    await vi.advanceTimersByTimeAsync(OVERLAY_TITLE_HOLD_MS - 1);
    expect(written, "still inside the hold").toEqual(["seazn-overlay:ready"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(written, "the hold is out: the next word").toEqual(["seazn-overlay:ready", "seazn-overlay:alive:1"]);
    await vi.advanceTimersByTimeAsync(OVERLAY_TITLE_HOLD_MS);
    expect(written, "then the card word").toEqual(["seazn-overlay:ready", "seazn-overlay:alive:1", "seazn-overlay:card-on:scene:starting:1"]);
  });
});
