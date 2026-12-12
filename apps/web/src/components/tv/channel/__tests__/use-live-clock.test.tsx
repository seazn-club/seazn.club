// The running time the channel draws on a live match (hall TV slideshow, Task 6), between answers and ACROSS them. The data's
// `match.elapsed` is whole seconds at the server's read (`generatedAt` is that same instant), and a hall TV's own date is not to be
// trusted, so the screen holds how far the server's clock is ahead of the TV's and when the match kicked off by the server's reckoning.
// What it must never do is step BACKWARDS between two answers because the later one was slower to arrive (the court screens'
// `court-clock.test.tsx` holds the same rule for the sport's own clock). Expected values come from the simulated server, never from
// the hook: the server knows the true kick-off and the true time, the screen is only told whole seconds at some moment.
// Sport: the live clock is sport-free (a count of seconds); the match is badminton's fixture.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { KICKOFF_JITTER_MS, elapsedNow, kickoffMarks, useLiveClock, type LiveClock } from "../use-live-clock";
import type { ChannelData, ChannelLive } from "../types";
import { CHANNEL_READ_DEADLINE_MS } from "../channel-clock";
import { channel, deck, onCourt, table } from "./_data";

const DEVICE_NOW = Date.parse("2019-03-04T05:06:07.000Z");
/** The server's clock is years ahead of this TV's. */
const SKEW = Date.parse("2026-12-08T10:00:00.000Z") - DEVICE_NOW;
const KICKOFF = Date.parse("2026-12-08T09:58:20.000Z") - 0; // 100 s before the server's 10:00:00
beforeEach(() => vi.useFakeTimers({ now: DEVICE_NOW }));
afterEach(() => vi.useRealTimers());
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

/** What the server says at `serverMs` about a match that kicked off at `kickoffMs`. */
function answer(serverMs: number, kickoffMs: number | null = KICKOFF, fixtureId = "f1"): ChannelData {
  const base = onCourt(fixtureId, "a");
  const live: ChannelLive = { ...base, match: { ...base.match, elapsed: kickoffMs === null ? null : Math.floor((serverMs - kickoffMs) / 1000) } };
  return channel([deck("a", [table("s1")])], [live], { generatedAt: new Date(serverMs).toISOString() });
}

function mount(first: ChannelData) {
  const held: { clock: LiveClock | null } = { clock: null };
  function Probe({ data }: { data: ChannelData }) {
    held.clock = useLiveClock(data);
    return <i />;
  }
  const island = renderIsland(Probe, { data: first });
  return {
    island,
    clock: () => held.clock!,
    /** What the screen would draw for the match now. */
    shown: (data: ChannelData) => elapsedNow(held.clock!, data.live[0]!, Date.now(), data),
    refresh: async (next: ChannelData) => {
      island.rerender({ data: next });
      await advance(0);
    },
  };
}

describe("kickoffMarks: when each match began, by the server's clock", () => {
  const G = Date.parse("2026-12-08T10:00:00.000Z");
  it("a match reads from its own answer; no match, no mark; a match with no running time has none", () => {
    expect(kickoffMarks({}, channel([deck("a", [table("s1")])]))).toEqual({});
    expect(kickoffMarks({}, answer(G))).toEqual({ f1: KICKOFF });
    expect(kickoffMarks({}, answer(G, null))).toEqual({});
  });

  it("holds the earlier mark against the floor's own wobble (up to the jitter), takes anything earlier, and a real move later", () => {
    let checked = 0;
    for (const [name, wobbleMs, want] of [
      ["same second", 0, KICKOFF],
      ["one second later (a floor)", 1_000, KICKOFF],
      ["exactly the jitter later", KICKOFF_JITTER_MS, KICKOFF],
      ["past the jitter: the scorer moved the start", KICKOFF_JITTER_MS + 1, KICKOFF + KICKOFF_JITTER_MS + 1],
      ["earlier: the match began sooner than thought", -5_000, KICKOFF - 5_000],
    ] as const) {
      const held = { f1: KICKOFF };
      // An answer whose own estimate (generatedAt less elapsed) is `wobbleMs` from the held mark.
      const est = KICKOFF + wobbleMs;
      const base = onCourt("f1", "a");
      const data = channel([deck("a", [table("s1")])], [{ ...base, match: { ...base.match, elapsed: 100 } }], { generatedAt: new Date(est + 100_000).toISOString() });
      expect(kickoffMarks(held, data).f1, name).toBe(want);
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("lets a match go when its answer no longer has it: it begins again from its next answer", () => {
    const held = kickoffMarks({}, answer(G));
    expect(kickoffMarks(held, channel([deck("a", [table("s1")])]))).toEqual({});
    expect(kickoffMarks({}, answer(G + 60_000, G + 59_000))).toEqual({ f1: G + 59_000 });
  });
});

describe("the live clock across answers", () => {
  it("draws the server's own number on the first paint, on a TV whose date is years out", () => {
    const first = answer(DEVICE_NOW + SKEW);
    const screen = mount(first);
    expect(screen.shown(first)).toBe(100);
    screen.island.unmount();
  });

  it("never steps backwards between answers however late each arrives, and never runs ahead of the server", async () => {
    const latencies = [3_000, 200, 2_400, 4_000, 1_500, 3_500, 100, 2_300];
    const step = 2_500;
    const at = (latency: number) => answer(Date.now() + SKEW - latency);
    let data = at(latencies[0]!);
    const screen = mount(data);
    let last = screen.shown(data)!;
    let samples = 0;
    let closest = Number.POSITIVE_INFINITY;
    for (let i = 1; i <= 120; i++) {
      await advance(250);
      if (i % (step / 250) === 0) {
        data = at(latencies[(i / (step / 250)) % latencies.length]!);
        await screen.refresh(data);
      }
      const shown = screen.shown(data)!;
      const truth = (Date.now() + SKEW - KICKOFF) / 1000;
      expect(shown, `sample ${i}: backwards`).toBeGreaterThanOrEqual(last);
      expect(shown, `sample ${i}: ahead of the server`).toBeLessThanOrEqual(truth);
      closest = Math.min(closest, truth - shown);
      last = shown;
      samples++;
    }
    expect(samples).toBe(120);
    expect(closest, "the quickest answer brought the clock within about a second").toBeLessThan(1.6);
    expect((Date.now() + SKEW - KICKOFF) / 1000 - last, "and it stayed close").toBeLessThan(2.5);
    screen.island.unmount();
  });

  it("a TV whose clock is reset between answers (an hour either way) is right again after the next answer", async () => {
    let checked = 0;
    for (const jump of [3_600_000, -3_600_000]) {
      vi.setSystemTime(DEVICE_NOW);
      let skew = SKEW;
      const at = () => answer(Date.now() + skew);
      let data = at();
      const screen = mount(data);
      await advance(2_000);
      vi.setSystemTime(Date.now() + jump);
      skew -= jump; // the server's own clock did not jump
      data = at();
      await screen.refresh(data);
      const truth = (Date.now() + skew - KICKOFF) / 1000;
      expect(Math.abs(screen.shown(data)! - truth), `jump ${jump}`).toBeLessThan(1.5);
      screen.island.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a lead lower by less than the channel's own read deadline is a late answer, by more is a moved clock", async () => {
    // The court screens call anything past 8 s a moved clock; a channel read may take far longer than that.
    expect(CHANNEL_READ_DEADLINE_MS).toBeGreaterThan(8_000);
    let data = answer(DEVICE_NOW + SKEW);
    const screen = mount(data);
    const lead = screen.clock().lead;
    await advance(1_000);
    data = answer(Date.now() + SKEW - (CHANNEL_READ_DEADLINE_MS - 1_000)); // a slow, but allowed, read
    await screen.refresh(data);
    expect(screen.clock().lead, "kept: the answer was only late").toBe(lead);
    await advance(1_000);
    data = answer(Date.now() + SKEW - (CHANNEL_READ_DEADLINE_MS + 1_000)); // older than a read may be: the TV's clock moved
    await screen.refresh(data);
    expect(screen.clock().lead).toBeLessThan(lead);
    screen.island.unmount();
  });

  it("a match that begins again (a restarted clock) is drawn from its new answer, not held at the old count", async () => {
    let data = answer(DEVICE_NOW + SKEW);
    const screen = mount(data);
    await advance(10_000);
    const now = Date.now() + SKEW;
    data = answer(now, now - 3_000); // the scorer restarted: 3 s in
    await screen.refresh(data);
    expect(screen.shown(data)).toBeLessThanOrEqual(3);
    screen.island.unmount();
  });

  it("the empty case: an answer with nothing in play holds no mark, and unmounting leaves no timer", async () => {
    const screen = mount(channel([deck("a", [table("s1")])], [], { generatedAt: new Date(DEVICE_NOW + SKEW).toISOString() }));
    expect(screen.clock().kickoffs).toEqual({});
    await advance(5_000);
    screen.island.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
