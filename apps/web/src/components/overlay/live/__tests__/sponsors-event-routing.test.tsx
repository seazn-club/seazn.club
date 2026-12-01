// Per-sport overlay T2 Step 5a (I5-3; the positive and negative pair): `sponsors_changed` is the overlay's own event.
// The REAL producers build both messages (`sponsorsMessage`, `fixtureMessage`), and the SAME event-keyed fake
// (`fake-realtime.ts`, its per-event map) carries them to three subscribers, each through its own registration code:
// the overlay's connector, the scorer pad's `supabaseRealtimeConnector` and the match centre's `useLiveFixture`. The
// overlay hears both; the pad and the match centre hear `fixtureMessage` (the positive: the fake reaches them) and never
// `sponsorsMessage` — so a sponsor edit costs one read per open overlay and nothing on a pad or a spectator page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { fixtureMessage, sponsorsMessage, type RealtimeMessage } from "@/lib/realtime";
import type { LiveFixtureData } from "@/components/public-site/live-score-data";
import { createOverlayChannelConnector } from "../overlay-live-transport";
import { fakeJwt, fakeMint, fakeRealtime } from "./fake-realtime";

// The pad's and the match centre's client: whichever fake the row installs (the Supabase client's shape — `channel(name,
// opts)`, `.on("broadcast", { event }, cb)`, `.subscribe(cb)`, `realtime.setAuth` — is the fake's own).
const installed = vi.hoisted(() => ({ client: null as unknown }));
vi.mock("@/lib/supabase-browser", () => ({ realtimeClient: () => installed.client }));
vi.mock("@/components/public-site/live-score-data", async (io) => {
  const m = await io<typeof import("@/components/public-site/live-score-data")>();
  return { ...m, fetchLiveFixture: vi.fn(), fetchPublicRealtimeToken: vi.fn() };
});

import { fetchLiveFixture, fetchPublicRealtimeToken } from "@/components/public-site/live-score-data";
import { supabaseRealtimeConnector } from "@/components/v2/scorepad/use-fixture-stream";
import { useLiveFixture } from "@/components/public-site/match-centre/use-live-fixture";

const NOW = 1_700_000_000_000;
const FIXTURE = "f-route";
const token = () => fakeJwt(Math.floor(NOW / 1000), Math.floor(NOW / 1000) + 3600);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** Deliver a REAL producer's message on the fake: only the callback registered for ITS event runs. */
async function deliver(rt: ReturnType<typeof fakeRealtime>, m: RealtimeMessage) {
  expect(m.topic, "the producer's topic").toBe(`fixture:${FIXTURE}`);
  expect(rt.publish(m.event), "the channel is joined").toBe(true);
  await vi.advanceTimersByTimeAsync(0);
}

let checked = 0;

describe("sponsors_changed reaches the overlay only (I5-3)", () => {
  it("the overlay connector: one changed for fixtureMessage and one for sponsorsMessage", async () => {
    const rt = fakeRealtime();
    const connect = createOverlayChannelConnector({ mint: fakeMint(3600), client: async () => rt.client, now: () => Date.now() });
    const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
    const close = await connect({ fixtureId: FIXTURE, host: "phone", overlayKey: "k1" }, on);
    await vi.advanceTimersByTimeAsync(10);
    expect(on.joined, "joined, or the rows are vacuous").toHaveBeenCalledTimes(1);
    await deliver(rt, fixtureMessage(FIXTURE, "event"));
    expect(on.changed, "fixtureMessage → one changed").toHaveBeenCalledTimes(1);
    checked++;
    await deliver(rt, sponsorsMessage(FIXTURE));
    expect(on.changed, "sponsorsMessage → one more changed").toHaveBeenCalledTimes(2);
    checked++;
    close();
    rt.stop();
  });

  it("the scorer pad's connector: a signal for fixtureMessage, none for sponsorsMessage", async () => {
    const rt = fakeRealtime();
    installed.client = rt.client;
    const onSignal = vi.fn();
    const onStatus = vi.fn();
    const sub = supabaseRealtimeConnector.connect({ token: token(), channel: `fixture:${FIXTURE}`, onSignal, onStatus });
    await vi.advanceTimersByTimeAsync(10);
    expect(onStatus, "subscribed, or the rows are vacuous").toHaveBeenLastCalledWith(true);
    await deliver(rt, fixtureMessage(FIXTURE, "event"));
    expect(onSignal, "the positive: the fake reaches the pad").toHaveBeenCalledTimes(1);
    checked++;
    await deliver(rt, sponsorsMessage(FIXTURE));
    expect(onSignal, "sponsorsMessage: no signal").toHaveBeenCalledTimes(1);
    checked++;
    sub.unsubscribe();
    rt.stop();
  });

  it("the match centre's useLiveFixture: a re-read for fixtureMessage, none for sponsorsMessage", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://route.supabase.co"); // a real host: the hook dials
    const rt = fakeRealtime();
    installed.client = rt.client;
    const inPlay = { status: "in_play", summary: null, outcome: null } as unknown as LiveFixtureData;
    vi.mocked(fetchLiveFixture).mockReset().mockResolvedValue(inPlay);
    vi.mocked(fetchPublicRealtimeToken).mockReset().mockResolvedValue({ token: token(), channel: `fixture:${FIXTURE}` } as never);
    function Probe() {
      useLiveFixture(FIXTURE, inPlay, true);
      return null;
    }
    const island = renderIsland(Probe, {});
    await vi.advanceTimersByTimeAsync(10);
    expect(rt.channelStatus(), "joined, or the rows are vacuous").toBe("joined");
    const before = vi.mocked(fetchLiveFixture).mock.calls.length;
    // Inside one debounce + slack, far short of any poll tick: only a push can read here.
    await deliver(rt, fixtureMessage(FIXTURE, "event"));
    await vi.advanceTimersByTimeAsync(400);
    expect(vi.mocked(fetchLiveFixture).mock.calls.length - before, "the positive: one re-read").toBe(1);
    checked++;
    await deliver(rt, sponsorsMessage(FIXTURE));
    await vi.advanceTimersByTimeAsync(400);
    expect(vi.mocked(fetchLiveFixture).mock.calls.length - before, "sponsorsMessage: no re-read").toBe(1);
    checked++;
    island.unmount();
    rt.stop();
  });

  it("anti-vacuity: six rows checked", () => {
    expect(checked).toBe(6);
  });
});
