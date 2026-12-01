// The overlay channel's realtime token over a whole match (Task 4b). The token is minted with a fixed life; a T20 runs
// about 3 hours; the page has no poll. So the channel must hold a valid token for hours: re-minted before it expires,
// fresh on a rejoin, and never turned into a read or a token poll. Driven through the REAL transport
// (`createOverlayChannelConnector`) over a fake realtime client on fake timers (`fake-realtime.ts`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { OVERLAY_REALTIME_PURPOSE, realtimeTokenPath } from "@/components/public-site/live-score-data";
import { FIXTURE_CHANGED_EVENT, SPONSORS_CHANGED_EVENT } from "@/lib/realtime-events";
import { createOverlayChannelConnector, type ChannelEvents, type OverlayLiveTarget } from "../overlay-live-transport";
import { mintOverlayToken } from "../overlay-token-mint";
import { useOverlayLive, type OverlayLiveDeps } from "../use-overlay-live";
import { ApiError } from "@/lib/client";
import { tokenClock } from "../overlay-token-life";
import { expOf, fakeJwt, fakeMint, fakeRealtime, REJOIN_AFTER_MS } from "./fake-realtime";

const NOW = 1_700_000_000_000;
const TARGET = { fixtureId: "f1", host: "phone" as const, overlayKey: "k1" };
const HOST_TARGETS: Record<OverlayLiveTarget["host"], OverlayLiveTarget> = {
  phone: { fixtureId: "f1", host: "phone", overlayKey: "phone-key" },
  browser: { fixtureId: "f1", host: "browser", overlayKey: "obs-key" },
  compositor: { fixtureId: "f1", host: "compositor", relay: { sid: "s-1", st: "st-1" } },
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
/** Long enough for the keepalive's heartbeat reply to arrive while the channel is joined (`KEEPALIVE_MS` is 10 s). */
const PROVEN_MS = 15_000;
// A join is two turns of the fake: the server answers, then the channel reports it.
const joinTurns = () => vi.advanceTimersByTimeAsync(10);
const data = (seq: number): OverlayLiveData => ({ status: "in_play", summary: null, outcome: null, lastSeq: seq, venueTz: "UTC" });

function channelEvents() {
  return { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() } satisfies ChannelEvents;
}

function connectWith(lifeSec: number) {
  const rt = fakeRealtime();
  const mint = fakeMint(lifeSec);
  const connect = createOverlayChannelConnector({ mint, client: async () => rt.client, now: () => Date.now() });
  return { rt, mint, connect };
}

type P = { deps: Partial<OverlayLiveDeps>; target?: OverlayLiveTarget };
function Probe({ deps, target = TARGET }: P) {
  const live = useOverlayLive({ ...target, seedLastSeq: null }, deps);
  return <i data-health={live.health} data-seq={live.data ? String(live.data.lastSeq) : "none"} />;
}

describe("the overlay channel's token", () => {
  // Step 9 (per-sport overlay T2, I-4): the case runs on every host, its mint the REAL `mintOverlayToken` over a stubbed
  // `fetch` that answers 3 600 s tokens (the route's `mintPublicFixtureToken` life), so each re-mint is asked with THAT
  // host's credentials. Past the token's life each host is also sent one FIXTURE_CHANGED_EVENT and one
  // SPONSORS_CHANGED_EVENT: both filters are proven on the re-minted channel, not whichever registered last.
  let tokenHosts = 0;
  for (const host of ["phone", "browser", "compositor"] as const) {
    it(`${host}: a session longer than the token's life keeps receiving changes with no timed read`, async () => {
      const LIFE_SEC = 3600; // the route's mint life today; the client must not depend on it (next test uses another)
      const target = HOST_TARGETS[host];
      const urls: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          urls.push(url);
          const iat = Math.floor(Date.now() / 1000);
          return new Response(JSON.stringify({ ok: true, data: { token: fakeJwt(iat, iat + LIFE_SEC), channel: "fixture:f1" } }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }),
      );
      const rt = fakeRealtime();
      const connect = createOverlayChannelConnector({ mint: mintOverlayToken, client: async () => rt.client, now: () => Date.now() });
      const server = { seq: 0 };
      const read = vi.fn(async () => data(server.seq));
      const titles: string[] = [];
      const island = renderIsland<P>(Probe, { target, deps: { read, connect, setTitle: (t) => titles.push(t) } });
      await settle();
      await settle();

      // A change every 7 minutes for 3 h 30 m: past three token lives.
      const MATCH_MS = 3.5 * 3600_000;
      const EVERY_MS = 7 * 60_000;
      let published = 0;
      for (let t = EVERY_MS; t <= MATCH_MS; t += EVERY_MS) {
        await vi.advanceTimersByTimeAsync(EVERY_MS);
        server.seq += 1;
        if (rt.publish()) published += 1;
        await settle();
      }
      const changes = MATCH_MS / EVERY_MS;
      expect(changes, "the match has changes to deliver").toBe(30);
      expect(published, "every change found a joined channel: none was published to a closed one").toBe(changes);
      expect(rt.log.closedByServer, "the server never closed the channel for an expired token").toBe(0);
      expect(rt.log.joins.length, "one join, never a rejoin").toBe(1);
      expect(read, "reads are joins plus changes, and nothing else").toHaveBeenCalledTimes(rt.log.joins.length + changes);

      // Past the TTL, on the re-minted channel: one of each overlay event, each one read (2, counted).
      const before = read.mock.calls.length;
      server.seq += 1;
      expect(rt.publish(FIXTURE_CHANGED_EVENT), "state_changed on the re-minted channel").toBe(true);
      await settle();
      server.seq += 1;
      expect(rt.publish(SPONSORS_CHANGED_EVENT), "sponsors_changed on the re-minted channel").toBe(true);
      await settle();
      expect(read.mock.calls.length - before, "both filters heard past the TTL").toBe(2);

      const seen = island.tree()[0]!.props as { "data-health": string; "data-seq": string };
      expect(seen["data-seq"]).toBe(String(changes + 2));
      expect(seen["data-health"]).toBe("ready");
      expect(titles, "never stale").not.toContain("seazn-overlay:stale");
      expect(urls.length, "the token was re-minted past its first life").toBeGreaterThan(1);
      const want = realtimeTokenPath(target.fixtureId, OVERLAY_REALTIME_PURPOSE, target.overlayKey, target.relay);
      expect(new Set(urls), "every mint, first and re-mint, asked with this host's credentials").toEqual(new Set([want]));
      island.unmount();
      rt.stop();
      vi.unstubAllGlobals();
      tokenHosts += 1;
    });
  }
  it("the token-life case ran on every host", () => {
    expect(tokenHosts).toBe(3);
  });

  it("the token is re-minted before it expires", async () => {
    const LIFE_SEC = 1500; // not the route's 3600: a client that hard-codes the life re-mints too late here
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    expect(on.joined).toHaveBeenCalledTimes(1);
    const first = rt.joinedToken()!;
    const firstExpMs = expOf(first) * 1000;

    await vi.advanceTimersByTimeAsync((LIFE_SEC / 2) * 1000);
    expect(mint, "no re-mint in the first half of the token's life: it is not a poll").toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(firstExpMs - Date.now() - 1000); // one second before the first token expires
    expect(mint, "re-minted before the first token expired").toHaveBeenCalledTimes(2);
    const fresh = rt.log.pushedTokens.at(-1);
    expect(fresh, "the fresh token reached the joined channel").toBeDefined();
    expect(expOf(fresh!)).toBeGreaterThan(expOf(first));
    expect(rt.joinedToken()).toBe(fresh);

    await vi.advanceTimersByTimeAsync(2 * LIFE_SEC * 1000); // two more lives
    expect(rt.log.closedByServer, "the channel never expired").toBe(0);
    expect(rt.channelStatus()).toBe("joined");
    const mints = mint.mock.calls.length;
    expect(mints, "a re-mint per life, not a poll").toBeGreaterThanOrEqual(4);
    expect(mints).toBeLessThanOrEqual(1 + 3 * 2);
    expect(on.changed, "a re-mint is not a change and never reads").not.toHaveBeenCalled();
    expect(on.joined, "a re-mint is not a join").toHaveBeenCalledTimes(1);
    close();
    rt.stop();
  });

  it("a rejoin after expiry uses a fresh token", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;

    await vi.advanceTimersByTimeAsync(100_000);
    rt.drop(); // the phone's network goes, and stays gone past the token's expiry
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() + 60_000);
    expect(mint, "nothing is minted while the socket is down").toHaveBeenCalledTimes(1);

    rt.restore();
    await vi.advanceTimersByTimeAsync(REJOIN_AFTER_MS * 5); // a few rejoin steps, well inside the socket's 25 s heartbeat
    expect(rt.log.refused, "the first rejoin carried the expired token and was refused").toBeGreaterThanOrEqual(1);
    expect(rt.channelStatus(), "the channel rejoined").toBe("joined");
    const rejoinedWith = rt.joinedToken()!;
    expect(rejoinedWith).not.toBe(first);
    expect(expOf(rejoinedWith) * 1000, "the rejoin's token is valid now").toBeGreaterThan(Date.now());
    expect(on.joined).toHaveBeenCalledTimes(2);
    expect(on.changed).not.toHaveBeenCalled();
    close();
    rt.stop();
  });

  it("a failed re-mint never polls", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503"));

    // Up to the token's expiry, the channel is joined: the try and its one retry, then nothing.
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 1000);
    expect(mint.mock.calls.length, "the first mint, one re-mint and ONE retry at the next heartbeat reply").toBe(3);
    // Past it, the server closes the channel and its replacement needs a token: one try on the close, then only on
    // heartbeat replies (ruling b, Round 2), never more often than the socket answers.
    const repliesAtExpiry = rt.log.heartbeatReplies;
    await vi.advanceTimersByTimeAsync(2 * LIFE_SEC * 1000); // two more lives with the route still down
    const tries = mint.mock.calls.length - 3;
    const replies = rt.log.heartbeatReplies - repliesAtExpiry;
    expect(replies, "the socket kept answering").toBeGreaterThan(0);
    expect(tries, "one mint at most per heartbeat reply, plus the one on the close").toBeLessThanOrEqual(replies + 1);
    expect(rt.realtime.setAuth, "only the first token was ever applied").toHaveBeenCalledTimes(1);
    expect(on.changed, "a failed re-mint never reads").not.toHaveBeenCalled();
    expect(on.joined).toHaveBeenCalledTimes(1);
    close();
    rt.stop();
  });

  it("a server-closed channel stops the page claiming alive", async () => {
    const { rt, connect } = connectWith(3600);
    const read = vi.fn(async () => data(1));
    const titles: string[] = [];
    const island = renderIsland<P>(Probe, { deps: { read, connect, setTitle: (t) => titles.push(t) } });
    await joinTurns();
    await joinTurns();
    expect(titles.at(-1)).toBe("seazn-overlay:ready");
    rt.server.closeEveryJoin = true; // the channel cannot be had again: only the health speaks
    rt.closeChannel();
    const repliesAtClose = rt.log.heartbeatReplies;
    await vi.advanceTimersByTimeAsync(21_000);
    expect(titles.at(-1), "stale within 20 s of the close").toBe("seazn-overlay:stale");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(rt.log.heartbeatReplies - repliesAtClose, "the socket kept answering all along").toBeGreaterThanOrEqual(10);
    const seen = island.tree()[0]!.props as { "data-health": string };
    expect(seen["data-health"], "a socket's heartbeat is not a channel: still stale").toBe("stale");
    const afterStale = titles.slice(titles.indexOf("seazn-overlay:stale"));
    expect(afterStale.length).toBeGreaterThanOrEqual(1);
    expect(afterStale, "no alive beat and no fresh after the close").toEqual(["seazn-overlay:stale"]);
    island.unmount();
    rt.stop();
  });

  it("a server-closed channel is replaced and reads once on the new join", async () => {
    const { rt, connect } = connectWith(3600);
    const server = { seq: 1 };
    const read = vi.fn(async () => data(server.seq));
    const island = renderIsland<P>(Probe, { deps: { read, connect, setTitle: () => {} } });
    await joinTurns();
    await joinTurns();
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PROVEN_MS); // a heartbeat reply while joined: the channel is proven alive
    server.seq = 2; // the score moves while the channel is gone
    rt.closeChannel();
    await joinTurns();
    await joinTurns();
    expect(rt.log.subscribes, "one fresh subscription").toBe(2);
    expect(rt.channelStatus()).toBe("joined");
    expect(read, "one read on the new join").toHaveBeenCalledTimes(2);
    server.seq = 3;
    expect(rt.publish(), "the new channel hears changes").toBe(true);
    await joinTurns();
    expect(read).toHaveBeenCalledTimes(3);
    const seen = island.tree()[0]!.props as { "data-health": string; "data-seq": string };
    expect(seen["data-seq"]).toBe("3");
    expect(seen["data-health"]).toBe("ready");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(read, "and nothing more without a change").toHaveBeenCalledTimes(3);
    expect(rt.log.subscribes).toBe(2);
    island.unmount();
    rt.stop();
  });

  it("a failing re-subscribe retries only on heartbeat replies, never on a timer", async () => {
    const { rt, connect } = connectWith(3600);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    await vi.advanceTimersByTimeAsync(PROVEN_MS); // proven alive: the close earns its one immediate try
    rt.server.closeEveryJoin = true;
    rt.closeChannel();
    const repliesAtClose = rt.log.heartbeatReplies;
    const heardAtClose = on.heard.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    const tries = rt.log.subscribes - 1;
    const replies = rt.log.heartbeatReplies - repliesAtClose;
    expect(replies, "the socket answered while the channel was gone").toBeGreaterThanOrEqual(20);
    expect(tries, "one try on the close, then one per heartbeat reply").toBe(replies + 1);

    rt.drop(); // the socket stops answering: no reply, so no try
    const triesAtDrop = rt.log.subscribes;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(rt.log.subscribes, "no heartbeat reply, no re-subscribe: nothing runs on a timer").toBe(triesAtDrop);
    expect(on.joined).toHaveBeenCalledTimes(1);
    expect(on.heard, "a heartbeat reply with no joined channel is not proof of life").toHaveBeenCalledTimes(heardAtClose);
    close();
    rt.stop();
  });

  it("one replacement at a time, however many heartbeat replies arrive while its token is minted", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    let release!: () => void;
    const ok = mint.getMockImplementation()!;
    mint.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(ok());
        }),
    );
    await vi.advanceTimersByTimeAsync((expOf(first) * 1000 - Date.now()) * 0.9); // due, and the slow mint is in flight
    rt.closeChannel();
    const repliesAtClose = rt.log.heartbeatReplies;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(rt.log.heartbeatReplies - repliesAtClose, "replies arrived while the mint waited").toBeGreaterThanOrEqual(4);
    release();
    await joinTurns();
    await joinTurns();
    expect(rt.log.subscribes, "one fresh subscription, not one per reply").toBe(2);
    expect(on.joined).toHaveBeenCalledTimes(2);
    close();
    rt.stop();
  });

  it("a replaced channel's late callbacks never speak for the new one", async () => {
    const { rt, connect } = connectWith(3600);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    await vi.advanceTimersByTimeAsync(PROVEN_MS);
    rt.closeChannel();
    await joinTurns();
    await joinTurns();
    expect(rt.log.subscribes).toBe(2);
    const left = on.left.mock.calls.length;
    rt.lateStatusFrom(0, "CLOSED"); // the old channel's queued close, arriving after its replacement joined
    rt.lateChangeFrom(0);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(on.left, "the new channel did not leave").toHaveBeenCalledTimes(left);
    expect(on.changed, "the old channel's change is not this one's").not.toHaveBeenCalled();
    expect(rt.log.subscribes, "no third subscription").toBe(2);
    close();
    rt.stop();
  });

  it("nothing re-subscribes after unmount", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    // Past the re-mint point, with the route slow: a re-mint is in flight when the server closes the channel.
    let release!: () => void;
    const ok = mint.getMockImplementation()!;
    mint.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(ok());
        }),
    );
    await vi.advanceTimersByTimeAsync((expOf(first) * 1000 - Date.now()) * 0.9);
    expect(mint, "the re-mint is in flight").toHaveBeenCalledTimes(2);
    rt.closeChannel();
    await joinTurns();
    close(); // the page goes
    release();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(rt.log.subscribes, "no fresh subscription after close").toBe(1);
    expect(rt.realtime.setAuth, "a token that lands after close is not applied").toHaveBeenCalledTimes(1);
    expect(mint, "and nothing more is minted").toHaveBeenCalledTimes(2);
    expect(on.joined).toHaveBeenCalledTimes(1);
    rt.stop();
  });

  it("a join re-arms the re-mint after its try and retry both failed", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const ok = mint.getMockImplementation()!;
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503"));
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 250_000); // both misses are behind us
    expect(mint, "the first mint, the try and its retry").toHaveBeenCalledTimes(3);

    mint.mockImplementation(ok); // the route is back; only a join may re-arm the re-mint
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mint, "no re-mint without a join: misses do not poll").toHaveBeenCalledTimes(3);
    rt.drop();
    await vi.advanceTimersByTimeAsync(5_000);
    rt.restore(); // the token is still valid: the channel rejoins with it
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() + 60_000); // past the first token's expiry
    expect(on.joined).toHaveBeenCalledTimes(2);
    expect(mint, "the join re-armed one re-mint").toHaveBeenCalledTimes(4);
    expect(rt.log.closedByServer, "renewed before the first token expired").toBe(0);
    expect(rt.channelStatus()).toBe("joined");
    close();
    rt.stop();
  });
});

describe("review fix round 1", () => {
  it("a channel the server closes after every join goes stale and never loops", async () => {
    const { rt, connect } = connectWith(3600);
    const read = vi.fn(async () => data(1));
    const titles: string[] = [];
    const island = renderIsland<P>(Probe, { deps: { read, connect, setTitle: (t) => titles.push(t) } });
    await joinTurns();
    await joinTurns();
    await vi.advanceTimersByTimeAsync(PROVEN_MS); // healthy and proven alive first
    expect(titles.at(-1)).toMatch(/^seazn-overlay:(ready|alive:\d+)$/);
    rt.server.closeAfterJoin = true; // every join from now on is closed a round trip after SUBSCRIBED
    rt.closeChannel();
    const subscribesAtClose = rt.log.subscribes;
    const repliesAtClose = rt.log.heartbeatReplies;

    await vi.advanceTimersByTimeAsync(20_500);
    expect(titles.at(-1), "stale by 20 s of the close").toBe("seazn-overlay:stale");
    await vi.advanceTimersByTimeAsync(10 * 60_000 - 20_500);
    const tries = rt.log.subscribes - subscribesAtClose;
    const replies = rt.log.heartbeatReplies - repliesAtClose;
    expect(replies, "the socket kept answering").toBeGreaterThanOrEqual(20);
    expect(tries, "joined-then-closed channels were replaced at all").toBeGreaterThanOrEqual(1);
    expect(tries, "no faster than the heartbeat replies, never at round-trip pace").toBeLessThanOrEqual(replies + 1);
    expect(read, "a read per join, nothing more").toHaveBeenCalledTimes(rt.log.joins.length);
    const afterStale = titles.slice(titles.indexOf("seazn-overlay:stale"));
    expect(afterStale, "a join is not recovery: stale stays the last word").toEqual(["seazn-overlay:stale"]);
    island.unmount();
    rt.stop();
  });

  it("a refused token stops asking", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    mint.mockRejectedValue(new ApiError("realtime not available for this competition", 403));
    await vi.advanceTimersByTimeAsync(4 * LIFE_SEC * 1000); // the re-mint point, the expiry, the close, and long after
    expect(mint, "the first mint and the one refused re-mint: never again").toHaveBeenCalledTimes(2);
    expect(rt.log.closedByServer, "the held token expired and the server closed the channel").toBe(1);
    expect(rt.log.subscribes, "no replacement on an expired token the route refuses to renew").toBe(1);
    expect(on.joined).toHaveBeenCalledTimes(1);
    close();
    rt.stop();
  });

  it("a transient mint failure is not a refusal", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const ok = mint.getMockImplementation()!;
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValueOnce(new ApiError("slow down", 429)).mockImplementation(ok);
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 1000);
    expect(mint, "a 429 is retried at the next heartbeat reply").toHaveBeenCalledTimes(3);
    expect(rt.joinedToken()).not.toBe(first);
    close();
    rt.stop();
  });

  it("a failed re-mint before expiry still replaces the channel with the held token", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503"));
    await vi.advanceTimersByTimeAsync((expOf(first) * 1000 - Date.now()) * 0.9); // past the re-mint point, before exp
    rt.closeChannel();
    await joinTurns();
    await joinTurns();
    expect(rt.log.subscribes, "replaced").toBe(2);
    expect(rt.channelStatus()).toBe("joined");
    expect(rt.joinedToken(), "on the token it held, still valid").toBe(first);
    expect(on.joined).toHaveBeenCalledTimes(2);
    close();
    rt.stop();
  });

  it("the token is re-minted at 80% of its life, not before", async () => {
    const SPEC_SHARE = 0.8; // the brief: "re-mint ... at 80% of its life"
    const LIFE_SEC = 1000;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    const connectedAt = Date.now();
    await joinTurns();
    const remintAt = connectedAt + SPEC_SHARE * LIFE_SEC * 1000;
    // Heartbeat replies come every 10 s while joined: the re-mint is asked on the first one at or past the point.
    await vi.advanceTimersByTimeAsync(remintAt - Date.now() - 1);
    expect(mint, "not before 80% of the life").toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000 + 100);
    expect(mint, "on the first heartbeat reply at or after 80%").toHaveBeenCalledTimes(2);
    close();
    rt.stop();
  });
});

describe("tokenClock", () => {
  const AT = 5_000_000;
  it("reads the life from the token (exp - iat), measured from when the page received it", () => {
    // Issued by a server whose clock is far off the page's: only the life counts, never the absolute exp.
    expect(tokenClock(fakeJwt(10_000, 10_000 + 1000), AT)).toEqual({ remintAt: AT + 800_000, expiresAt: AT + 1_000_000 });
    expect(tokenClock(fakeJwt(99_000, 99_000 + 3600), AT)).toEqual({ remintAt: AT + 2_880_000, expiresAt: AT + 3_600_000 });
  });

  it("a token with no readable life is never due: renewing it would poll the route", () => {
    const cases = ["", "not-a-jwt", "a.b.c", fakeJwt(100, 100), fakeJwt(200, 100)];
    for (const t of cases) expect(tokenClock(t, AT), JSON.stringify(t)).toEqual({ remintAt: Infinity, expiresAt: Infinity });
    expect(cases.length).toBe(5);
  });
});

describe("fix round 2: a server close re-arms the token's transient tries", () => {
  it("a token-route blip before expiry recovers at the close without a reload", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const read = vi.fn(async () => data(1));
    const titles: string[] = [];
    const island = renderIsland<P>(Probe, { deps: { read, connect, setTitle: (t) => titles.push(t) } });
    await joinTurns();
    await joinTurns();
    const first = rt.joinedToken()!;
    // The route blips around 80% of the life: the re-mint and its one retry both fail, then it is back.
    mint.mockRejectedValueOnce(new Error("503")).mockRejectedValueOnce(new Error("503"));
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 60_000); // a minute before expiry
    expect(mint, "the first mint, the failed re-mint and its failed retry").toHaveBeenCalledTimes(3);
    expect(rt.joinedToken(), "still on the first token").toBe(first);

    await vi.advanceTimersByTimeAsync(2 * 60_000); // the token expires and the server closes the channel
    expect(rt.log.closedByServer, "the server closed the expired channel").toBe(1);
    expect(mint, "the close re-armed the tries: one more mint, which worked").toHaveBeenCalledTimes(4);
    expect(rt.log.subscribes, "the channel was replaced").toBe(2);
    expect(rt.channelStatus()).toBe("joined");
    expect(expOf(rt.joinedToken()!), "on a fresh token").toBeGreaterThan(expOf(first));
    const seen = island.tree()[0]!.props as { "data-health": string };
    expect(seen["data-health"], "the page is live again, with no reload").toBe("ready");
    expect(titles.at(-1)).toMatch(/^seazn-overlay:(alive:\d+|fresh)$/);
    island.unmount();
    rt.stop();
  });

  it("a close that keeps recurring mints at most 2 per close", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503")); // the route stays down
    await vi.advanceTimersByTimeAsync((expOf(first) * 1000 - Date.now()) * 0.85); // past the re-mint point
    const mintsAtStart = mint.mock.calls.length;
    const closesAtStart = rt.log.closedByServer;
    rt.server.closeAfterJoin = true; // every replacement joins on the held token and is closed again
    rt.closeChannel();
    await vi.advanceTimersByTimeAsync(3 * 60_000); // well before the held token expires
    const closes = rt.log.closedByServer - closesAtStart;
    const mints = mint.mock.calls.length - mintsAtStart;
    expect(closes, "the close recurred").toBeGreaterThanOrEqual(3);
    expect(mints, "a close re-arms the tries: it does mint again").toBeGreaterThanOrEqual(1);
    expect(mints, "never more than 2 mints per close").toBeLessThanOrEqual(2 * closes);
    close();
    rt.stop();
  });

  it("a token-route blip before expiry recovers when expiry arrives as a channel error", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    rt.server.expiryAs = "CHANNEL_ERROR"; // the server's frame at expiry errors the channel instead of closing it
    const read = vi.fn(async () => data(1));
    const titles: string[] = [];
    const island = renderIsland<P>(Probe, { deps: { read, connect, setTitle: (t) => titles.push(t) } });
    await joinTurns();
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValueOnce(new Error("503")).mockRejectedValueOnce(new Error("503")); // the blip, around 80%
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 60_000);
    expect(mint, "the first mint, the failed re-mint and its failed retry").toHaveBeenCalledTimes(3);

    const refusedBefore = rt.log.refused;
    await vi.advanceTimersByTimeAsync(2 * 60_000); // expiry: CHANNEL_ERROR, and phoenix rejoins
    expect(rt.log.erroredByServer, "the expiry arrived as a channel error").toBe(1);
    expect(rt.log.refused - refusedBefore, "the re-arm came before the leave's ask: phoenix's FIRST rejoin carried the fresh token").toBe(0);
    expect(rt.log.closedByServer, "not as a close").toBe(0);
    expect(mint, "leaving joined re-armed the tries: one more mint, which worked").toHaveBeenCalledTimes(4);
    expect(rt.channelStatus(), "phoenix's rejoin carried the fresh token").toBe("joined");
    expect(expOf(rt.joinedToken()!)).toBeGreaterThan(expOf(first));
    expect(rt.log.subscribes, "the same channel rejoined: no replacement needed").toBe(1);
    const seen = island.tree()[0]!.props as { "data-health": string };
    expect(seen["data-health"], "the page is live again, with no reload").toBe("ready");
    expect(titles.at(-1)).toMatch(/^seazn-overlay:(alive:\d+|fresh)$/);
    island.unmount();
    rt.stop();
  });

  it("an errored channel's repeated refusals do not re-arm the tries", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    rt.server.expiryAs = "CHANNEL_ERROR";
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503")); // the route is down from before the re-mint point to the end
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 1000);
    const mintsBeforeExpiry = mint.mock.calls.length;
    const refusedBefore = rt.log.refused;
    await vi.advanceTimersByTimeAsync(3 * 60_000); // joined -> errored once, then errored -> errored on every rejoin
    expect(rt.log.erroredByServer, "one leave from joined").toBe(1);
    expect(rt.log.refused - refusedBefore, "then many refused rejoins").toBeGreaterThanOrEqual(30);
    const mints = mint.mock.calls.length - mintsBeforeExpiry;
    expect(mints, "the leave from joined re-armed the tries").toBeGreaterThanOrEqual(1);
    expect(mints, "at most 2 mints for that joined channel, not one per refusal").toBeLessThanOrEqual(2);
    expect(on.joined).toHaveBeenCalledTimes(1);
    close();
    rt.stop();
  });

  it("a refused rejoin re-arms nothing: only a leave from joined does", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503"));
    rt.drop(); // the network goes before the re-mint point and stays gone past expiry
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() + 60_000);
    const mintsAtRestore = mint.mock.calls.length;
    const refusedAtRestore = rt.log.refused;
    rt.restore(); // every rejoin now carries the expired token: CHANNEL_ERROR, again and again, on phoenix's timer
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(rt.log.refused - refusedAtRestore, "phoenix kept rejoining").toBeGreaterThanOrEqual(10);
    expect(rt.log.closedByServer, "no close").toBe(0);
    expect(mint.mock.calls.length - mintsAtRestore, "a try and its retry, not a mint per refused rejoin").toBeLessThanOrEqual(
      2,
    );
    close();
    rt.stop();
  });

  it("one close with the route down mints at most 2, however many heartbeat replies follow", async () => {
    const LIFE_SEC = 1500;
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const on = channelEvents();
    const close = await connect(TARGET, on);
    await joinTurns();
    const first = rt.joinedToken()!;
    mint.mockRejectedValue(new Error("503")); // down from before the re-mint point to the end
    await vi.advanceTimersByTimeAsync(expOf(first) * 1000 - Date.now() - 1000);
    const mintsBeforeClose = mint.mock.calls.length;
    const repliesAtClose = rt.log.heartbeatReplies;
    await vi.advanceTimersByTimeAsync(10 * 60_000); // the token expires, the server closes, the socket keeps answering
    expect(rt.log.closedByServer, "one close").toBe(1);
    expect(rt.log.heartbeatReplies - repliesAtClose, "many replies after it").toBeGreaterThanOrEqual(20);
    const mints = mint.mock.calls.length - mintsBeforeClose;
    expect(mints, "the close re-armed the tries").toBeGreaterThanOrEqual(1);
    expect(mints, "and at most 2 mints followed it: a heartbeat reply re-arms nothing").toBeLessThanOrEqual(2);
    close();
    rt.stop();
  });
});
