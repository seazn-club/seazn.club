// The phone's one read: the door the overlay route opens is `host=phone` + the key (route test: phone-door.test.ts).
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { overlayPollPath, realtimeTokenPath } from "@/components/public-site/live-score-data";
import { scrubScoreUrl } from "@/lib/scrub-score-url";
import { FIXTURE_CHANGED_EVENT, SPONSORS_CHANGED_EVENT } from "@/lib/realtime-events";
import { createOverlayChannelConnector, readOverlay, type OverlayLiveTarget } from "../overlay-live-transport";
import { fakeMint, fakeRealtime } from "./fake-realtime";

describe("the phone's read path", () => {
  it("carries host=phone and the key, and nothing else", () => {
    expect(overlayPollPath("f1", undefined, { phoneKey: "k 1" })).toBe("/api/v1/public/fixtures/f1/overlay?host=phone&key=k+1");
  });

  it("without a phone key is today's path", () => {
    expect(overlayPollPath("f1")).toBe("/api/v1/public/fixtures/f1/overlay");
  });
});

// T2 review m11: `readOverlay` routes each host to its own door, asserted on the URL it fetches (the path from
// `overlayPollPath`, the one producer of the doors' paths). A phone that read the public door would never see its private
// fixture; an OBS page whose `?key=` rode the read as a phone key would open the phone's door.
describe("readOverlay: each host reads by its own door", () => {
  const seen: string[] = [];
  beforeEach(() => {
    seen.length = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ ok: true, data: { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "UTC" } }));
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const RELAY = { sid: "s1", st: "st1" };
  const ROWS: [string, OverlayLiveTarget, string][] = [
    ["phone: host=phone and its key", { fixtureId: "f1", host: "phone", overlayKey: "PK" }, overlayPollPath("f1", undefined, { phoneKey: "PK" })],
    ["compositor: the relay page access", { fixtureId: "f1", host: "compositor", relay: RELAY }, overlayPollPath("f1", RELAY)],
    ["browser with the OBS key: the bare public door (the key earns realtime only)", { fixtureId: "f1", host: "browser", overlayKey: "OBS-K" }, overlayPollPath("f1")],
  ];
  let checked = 0;
  afterAll(() => expect(checked, "every host was read").toBe(ROWS.length));

  it.each(ROWS)("%s", async (_name, target, path) => {
    await readOverlay(target);
    expect(seen, "one read, by this door").toEqual([path]);
    checked++;
  });

  it("premise: the three doors' paths differ", () => {
    expect(new Set(ROWS.map((r) => r[2])).size).toBe(ROWS.length);
  });
});

// The key rides the read's URL like the OBS page's `?key=`: telemetry (Sentry breadcrumbs, PostHog network capture) holds
// a fetch URL, so the SAME scrubber that masks the OBS key must mask the phone's, through the real producers.
describe("the phone key in telemetry", () => {
  it("is masked in the read URL and in the realtime-token URL", () => {
    const read = scrubScoreUrl(`https://seazn.club${overlayPollPath("f1", undefined, { phoneKey: "SECRETKEY" })}`);
    expect(read).toBe("https://seazn.club/api/v1/public/fixtures/f1/overlay?host=phone&key=[key]");
    const token = scrubScoreUrl(`https://seazn.club${realtimeTokenPath("f1", "overlay", "SECRETKEY")}`);
    expect(token).not.toContain("SECRETKEY");
  });
});

// Per-sport overlay T2 (N4, Step 5a, m6-1): the real transport hears the fixture's two overlay events, by the SAME
// constants the server's producers and the e2e bridge use, and fences the second exactly like the first.
describe("the real transport's two events", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const joinTurns = () => vi.advanceTimersByTimeAsync(10);
  const TARGET = { fixtureId: "f1", host: "phone" as const, overlayKey: "k1" };

  async function connected() {
    const rt = fakeRealtime();
    const connect = createOverlayChannelConnector({ mint: fakeMint(3600), client: async () => rt.client, now: () => Date.now() });
    const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
    const close = await connect(TARGET, on);
    await joinTurns();
    expect(on.joined, "joined, or every row below is vacuous").toHaveBeenCalledTimes(1);
    return { rt, on, close };
  }

  it("subscribes to token.channel for FIXTURE_CHANGED_EVENT and SPONSORS_CHANGED_EVENT, each → one changed", async () => {
    const { rt, on, close } = await connected();
    expect(rt.filtersOn(), "two filters on the channel").toBe(2);
    expect(rt.publish(FIXTURE_CHANGED_EVENT)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(on.changed).toHaveBeenCalledTimes(1);
    expect(rt.publish(SPONSORS_CHANGED_EVENT)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(on.changed, "one changed per publish, counted 2").toHaveBeenCalledTimes(2);
    close();
    rt.stop();
  });

  it("a sponsors message from a REPLACED channel is ignored; the current channel's is heard", async () => {
    const { rt, on, close } = await connected();
    await vi.advanceTimersByTimeAsync(15_000); // a heartbeat reply while joined: proven alive, so the close is replaced at once
    rt.closeChannel(); // a server close: the keeper replaces the channel
    await joinTurns();
    await joinTurns();
    expect(rt.log.subscribes, "the replacement subscribed").toBe(2);
    expect(rt.channelStatus(), "and joined").toBe("joined");
    on.changed.mockClear();
    rt.lateChangeFrom(0, SPONSORS_CHANGED_EVENT);
    expect(on.changed, "the replaced channel never speaks for the current one").toHaveBeenCalledTimes(0);
    rt.lateChangeFrom(1, SPONSORS_CHANGED_EVENT);
    expect(on.changed, "the current channel's sponsors message is heard").toHaveBeenCalledTimes(1);
    close();
    rt.stop();
  });
});
