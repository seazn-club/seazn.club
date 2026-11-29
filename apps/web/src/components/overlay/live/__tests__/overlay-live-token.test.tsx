// The overlay channel's realtime token over a whole match (Task 4b). The token is minted with a fixed life; a T20 runs
// about 3 hours; the page has no poll. So the channel must hold a valid token for hours: re-minted before it expires,
// fresh on a rejoin, and never turned into a read or a token poll. Driven through the REAL transport
// (`createOverlayChannelConnector`) over a fake realtime client on fake timers (`fake-realtime.ts`).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { createOverlayChannelConnector, type ChannelEvents } from "../overlay-live-transport";
import { useOverlayLive, type OverlayLiveDeps } from "../use-overlay-live";
import { remintDueAt } from "../overlay-token-life";
import { expOf, fakeJwt, fakeMint, fakeRealtime, REJOIN_AFTER_MS } from "./fake-realtime";

const NOW = 1_700_000_000_000;
const TARGET = { fixtureId: "f1", overlayKey: "k1" };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);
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

type P = { deps: Partial<OverlayLiveDeps> };
function Probe({ deps }: P) {
  const live = useOverlayLive({ ...TARGET, host: "phone" }, deps);
  return <i data-health={live.health} data-seq={live.data ? String(live.data.lastSeq) : "none"} />;
}

describe("the overlay channel's token", () => {
  it("a session longer than the token's life keeps receiving changes with no timed read", async () => {
    const LIFE_SEC = 3600; // the route's mint life today; the client must not depend on it (next test uses another)
    const { rt, mint, connect } = connectWith(LIFE_SEC);
    const server = { seq: 0 };
    const read = vi.fn(async () => data(server.seq));
    const titles: string[] = [];
    const island = renderIsland<P>(Probe, { deps: { read, connect, setTitle: (t) => titles.push(t) } });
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
    const seen = island.tree()[0]!.props as { "data-health": string; "data-seq": string };
    expect(seen["data-seq"]).toBe(String(changes));
    expect(seen["data-health"]).toBe("ready");
    expect(titles, "never stale").not.toContain("seazn-overlay:stale");
    expect(mint.mock.calls.length, "the token was re-minted past its first life").toBeGreaterThan(1);
    island.unmount();
    rt.stop();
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

describe("remintDueAt", () => {
  const AT = 5_000_000;
  it("reads the life from the token (exp - iat), measured from when the page received it", () => {
    // Issued by a server whose clock is far off the page's: only the life counts, never the absolute exp.
    expect(remintDueAt(fakeJwt(10_000, 10_000 + 1000), AT)).toBe(AT + 800_000);
    expect(remintDueAt(fakeJwt(99_000, 99_000 + 3600), AT)).toBe(AT + 2_880_000);
  });

  it("a token with no readable life is never due: renewing it would poll the route", () => {
    const cases = ["", "not-a-jwt", "a.b.c", fakeJwt(100, 100), fakeJwt(200, 100)];
    for (const t of cases) expect(remintDueAt(t, AT), JSON.stringify(t)).toBe(Infinity);
    expect(cases.length).toBe(5);
  });
});
