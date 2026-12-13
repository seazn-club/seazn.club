// Hall TV court screens, plan Task 6a: the live module's two I/O edges and the seam between them and the hook.
//  (1) `readTvView`: one read of `/api/tv/{code}/view`, strict about what it accepts: anything that is not the endpoint's answer is a
//      FAILED read (the hook keeps the screen and retries), never a half-applied one; a scoring path that is not the pad's never
//      becomes a QR;
//  (2) the fixture channel: the overlay's connector, minting by the PUBLIC door (no overlay purpose, no key: a spectator's grant);
//  (3) the seam, proved through the REAL connector on a fake realtime client: a score published on the channel reaches the hook as a
//      read, and the connector's keepalive keeps a quiet screen live without the hook holding any interval of its own.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { realtimeTokenPath } from "@/components/public-site/live-score-data";
import { divisionRealtimeTokenPath } from "@/lib/division-realtime-auth";
import { KEEPALIVE_MS, FIXTURE_CHANGED_EVENT } from "@/lib/realtime-events";
import type { CourtView } from "@/server/tv/court-view";
import { fakeJwt, fakeRealtime } from "@/components/overlay/live/__tests__/fake-realtime";
import { matchOf } from "../../designs/__tests__/_frame";
import { connectTv, createTvFixtureConnector, readTvView, tvViewPath, type TvTarget } from "../tv-transport";
import { createTvCourtConnector } from "../tv-court-channel";
import { asTvConnect, createTvDivisionConnector } from "../tv-division-channel";
import { useCourtLive } from "../use-court-live";
import { STALE_AFTER_MS } from "../tv-health";
import { divisionRig, intervalLedger } from "./_live-rig";
import { POLL_MS } from "../use-tv-live";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const viewJson = { state: "live", sportKey: "badminton", courtName: "Court 3", nextRefreshAt: null };
const answer = (over: Record<string, unknown> = {}) => ({ ok: true, data: { view: viewJson, scoring: null, serverTime: "2026-12-07T10:00:00.000Z", ...over }, requestId: "r" });
function stubFetch(body: unknown, init: { status?: number } = {}) {
  const seen: { url: string; init: RequestInit | undefined }[] = [];
  vi.stubGlobal("fetch", async (url: string, i?: RequestInit) => {
    seen.push({ url, init: i });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: init.status ?? 200 });
  });
  return seen;
}

describe("readTvView", () => {
  it("asks the endpoint for the code (encoded), uncached, and returns the view, the scoring link and the server's clock", async () => {
    const seen = stubFetch(answer({ scoring: { fixtureId: "fx-1", path: "/score/dl_abc-DEF_123" } }));
    const got = await readTvView("ABCDEFGH");
    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("/api/tv/ABCDEFGH/view");
    expect(seen[0]!.url).toBe(tvViewPath("ABCDEFGH"));
    expect(seen[0]!.init).toMatchObject({ cache: "no-store" });
    expect(got.view.state).toBe("live");
    expect(got.scoring).toEqual({ fixtureId: "fx-1", path: "/score/dl_abc-DEF_123" });
    expect(got.serverTime).toBe("2026-12-07T10:00:00.000Z");
    expect(tvViewPath("a/b c")).toBe("/api/tv/a%2Fb%20c/view");
  });

  it("asks in the language it is given: ?lang= encoded on the address, and the plain address with none", async () => {
    const seen = stubFetch(answer());
    await readTvView("ABCDEFGH", undefined, { lang: "es" });
    await readTvView("ABCDEFGH", undefined, {});
    await readTvView("ABCDEFGH");
    expect(seen.map((r) => r.url)).toEqual(["/api/tv/ABCDEFGH/view?lang=es", "/api/tv/ABCDEFGH/view", "/api/tv/ABCDEFGH/view"]);
    expect(tvViewPath("ABCDEFGH", "pt-BR")).toBe("/api/tv/ABCDEFGH/view?lang=pt-BR");
    expect(tvViewPath("ABCDEFGH", "a b&c")).toBe("/api/tv/ABCDEFGH/view?lang=a%20b%26c");
  });

  it("a slideshow's channel view is the endpoint's answer too (it carries a state like the others), with no scoring link", async () => {
    stubFetch(answer({ view: { ...viewJson, state: "on_air", divisions: [], live: [] } }));
    const got = await readTvView("ABCDEFGH");
    expect(got.view.state).toBe("on_air");
    expect(got.scoring).toBeNull();
  });

  it("hands the caller's abort signal to the request, and an abort FAILS the read (the hook's deadline is what ends a request that hangs)", async () => {
    const seen: { signal: AbortSignal | undefined }[] = [];
    vi.stubGlobal(
      "fetch",
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          seen.push({ signal: init?.signal ?? undefined });
          init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
    );
    const ac = new AbortController();
    const pending = readTvView("ABCDEFGH", ac.signal);
    expect(seen[0]!.signal, "the very signal the hook made").toBe(ac.signal);
    ac.abort();
    await expect(pending).rejects.toThrow();
  });

  it("no scoring link in the answer is null (positive pair above), and every answer that is not the endpoint's is a FAILED read", async () => {
    stubFetch(answer());
    expect((await readTvView("ABCDEFGH")).scoring).toBeNull();

    const bad: [string, unknown, { status?: number }][] = [
      ["a 429", answer(), { status: 429 }],
      ["a 500", answer(), { status: 500 }],
      ["not JSON", "<html>captive portal</html>", {}],
      ["ok:false", { ok: false, error: { code: "X" } }, {}],
      ["no data", { ok: true }, {}],
      ["an answer that says it failed, whatever else it carries", { ...answer(), ok: false }, {}],
      ["no view", answer({ view: undefined }), {}],
      ["a view with no state", answer({ view: {} }), {}],
      ["no server time", answer({ serverTime: undefined }), {}],
      ["a server time that is no date", answer({ serverTime: "yesterday-ish" }), {}],
      ["a scoring link with no fixture", answer({ scoring: { path: "/score/dl_x" } }), {}],
      ["a scoring link with an empty fixture", answer({ scoring: { fixtureId: "", path: "/score/dl_x" } }), {}],
      ["a scoring path that is not the pad's", answer({ scoring: { fixtureId: "fx-1", path: "https://evil.example/score/dl_x" } }), {}],
      ["a scoring path with another prefix", answer({ scoring: { fixtureId: "fx-1", path: "/admin/dl_x" } }), {}],
    ];
    let checked = 0;
    for (const [why, body, init] of bad) {
      stubFetch(body, init);
      await expect(readTvView("ABCDEFGH"), why).rejects.toThrow();
      checked++;
    }
    expect(checked).toBe(bad.length);
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});

describe("the fixture channel", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_700_000_000_000 });
  });
  const settle = () => vi.advanceTimersByTimeAsync(10);
  const nowSec = () => Math.floor(Date.now() / 1000);

  it("mints for the fixture by the public door with no purpose and no key, joins its channel, and reports a published change; a wall's target is no fixture", async () => {
    const rt = fakeRealtime();
    const mint = vi.fn(async (fixtureId: string) => ({ token: fakeJwt(nowSec(), nowSec() + 3600), channel: `fixture:${fixtureId}` }));
    const connect = createTvFixtureConnector({ mint, client: async () => rt.client, now: () => Date.now() });
    const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
    const close = await connect({ kind: "fixture", fixtureId: "fx-7" }, on);
    await settle();
    expect(mint).toHaveBeenCalledWith("fx-7");
    expect(on.joined).toHaveBeenCalledTimes(1);
    expect(rt.publish(FIXTURE_CHANGED_EVENT)).toBe(true);
    await settle();
    expect(on.changed, "a score published on the channel").toHaveBeenCalledTimes(1);
    close();
    await expect(connect({ kind: "divisions", competitionId: "c", divisionIds: ["d"] }, on)).rejects.toThrow();
    rt.stop();
  });

  it("the BROWSER connector's mint is the public fixture door, by its own path, and a refusal rejects the connect (the screen then polls)", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ ok: false, error: { code: "FORBIDDEN" } }), { status: 403 });
    });
    const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
    const target: TvTarget = { kind: "fixture", fixtureId: "fx-private" };
    await expect(connectTv(target, on)).rejects.toThrow();
    expect(urls, "one mint attempt, at the bare public door").toEqual([realtimeTokenPath("fx-private")]);
    expect(urls[0]).not.toContain("purpose");
    expect(urls[0]).not.toContain("key=");
    expect(on.joined).not.toHaveBeenCalled();
  });
});

describe("connectTv, the browser's connector, for a court", () => {
  it("asks BOTH doors, each by its own path (the fixture's public token, the competition's division token), and a refusal of either rejects the connect", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ ok: false, error: { code: "FORBIDDEN" } }), { status: 403 });
    });
    const on = { changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() };
    const target: TvTarget = { kind: "court", fixtureId: "fx-court", competitionId: "cp-court", divisionIds: ["dv-1"] };
    await expect(connectTv(target, on)).rejects.toThrow();
    expect(urls.sort(), "one ask at each door").toEqual([divisionRealtimeTokenPath("cp-court"), realtimeTokenPath("fx-court")].sort());
    expect(on.joined).not.toHaveBeenCalled();
  });
});

describe("the hook through the REAL fixture connector (the seam)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-12-07T10:00:00.000Z") });
  });
  const settle = () => vi.advanceTimersByTimeAsync(10);
  const nowSec = () => Math.floor(Date.now() / 1000);
  const view = (lines: [string, string]): CourtView => ({
    state: "live",
    sportKey: "badminton",
    courtName: "Court 3",
    match: matchOf({ lines }),
    realtime: true,
    palette: { sportKey: "badminton" },
    scoringQr: { enabled: false, fixtureId: null },
    competitionId: "",
    divisionIds: [],
    nextRefreshAt: null,
    nextAt: null,
    timeZone: null,
    standings: null,
    sponsor: null,
  });

  type P = { rt: ReturnType<typeof fakeRealtime>; server: { lines: [string, string] }; reads: { n: number } };
  function Probe({ rt, server, reads }: P) {
    const live = useCourtLive(
      { view: view(["0", "0"]) },
      { code: "ABCDEFGH", realtime: true },
      {
        read: async () => {
          reads.n += 1;
          return { view: view(server.lines), scoring: null, serverTime: new Date(Date.now()).toISOString() };
        },
        connect: createTvFixtureConnector({
          mint: async (fixtureId) => ({ token: fakeJwt(nowSec(), nowSec() + 3600), channel: `fixture:${fixtureId}` }),
          client: async () => rt.client,
          now: () => Date.now(),
        }),
        visibility: { hidden: () => false, subscribe: () => () => {} },
      },
    );
    return <i data-lines={(live.view.match?.lines ?? []).join("-")} data-health={live.health} />;
  }

  it("a score published on the channel is read and drawn; the connector's keepalive keeps a quiet screen live for ten minutes, and the hook made no interval of its own", async () => {
    const rt = fakeRealtime();
    const ledger = intervalLedger(); // after the fake's own socket beat: only what the code under test makes
    const reads = { n: 0 };
    const server = { lines: ["0", "0"] as [string, string] };
    const island = renderIsland<P>(Probe, { rt, server, reads });
    const seen = () => island.tree()[0]!.props as Record<string, string>;
    await settle();
    expect(rt.channelStatus(), "the channel joined for real").toBe("joined");
    expect(reads.n, "the join read").toBe(1);

    server.lines = ["11", "7"];
    expect(rt.publish(), "a score is published on fixture:{id}").toBe(true);
    await settle();
    expect(reads.n, "the publish reached the hook as ONE read").toBe(2);
    expect(seen()["data-lines"]).toBe("11-7");

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(reads.n, "ten quiet minutes, no read").toBe(2);
    expect(seen()["data-health"], "the heartbeat replies were heard: still live").toBe("live");
    expect(rt.log.heartbeatReplies, "premise: heartbeats really flowed").toBeGreaterThan(10 * 60_000 / KEEPALIVE_MS - 2);
    expect(ledger.made, "the only interval is the connector's keepalive heartbeat, never a read").toEqual([KEEPALIVE_MS]);
    expect(STALE_AFTER_MS, "premise: the keepalive is faster than the stale rule").toBeGreaterThan(KEEPALIVE_MS);

    island.unmount();
    rt.stop();
  });
});

describe("the hook through the REAL court connector: the fixture channel AND the division channels (R1, the seam)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-12-07T10:00:00.000Z") });
  });
  const settle = () => vi.advanceTimersByTimeAsync(10);
  const nowSec = () => Math.floor(Date.now() / 1000);
  const court = (lines: [string, string]): CourtView => ({
    state: "live",
    sportKey: "badminton",
    courtName: "Court 3",
    match: matchOf({ lines }),
    realtime: true,
    palette: { sportKey: "badminton" },
    scoringQr: { enabled: false, fixtureId: null },
    competitionId: "cp-1",
    divisionIds: ["dv-b", "dv-a"],
    nextRefreshAt: null,
    nextAt: null,
    timeZone: null,
    standings: null,
    sponsor: null,
  });

  type P = { rt: ReturnType<typeof fakeRealtime>; door: ReturnType<typeof divisionRig>; server: { lines: [string, string] }; reads: { n: number } };
  function Probe({ rt, door, server, reads }: P) {
    const live = useCourtLive(
      { view: court(["0", "0"]) },
      { code: "ABCDEFGH", realtime: true },
      {
        read: async () => {
          reads.n += 1;
          return { view: court(server.lines), scoring: null, serverTime: new Date(Date.now()).toISOString() };
        },
        connect: createTvCourtConnector({
          fixture: createTvFixtureConnector({
            mint: async (fixtureId) => ({ token: fakeJwt(nowSec(), nowSec() + 3600), channel: `fixture:${fixtureId}` }),
            client: async () => rt.client,
            now: () => Date.now(),
          }),
          divisions: asTvConnect(createTvDivisionConnector({ acquire: door.acquire })),
        }),
        visibility: { hidden: () => false, subscribe: () => () => {} },
      },
    );
    return <i data-lines={(live.view.match?.lines ?? []).join("-")} data-health={live.health} />;
  }
  const upAll = (door: ReturnType<typeof divisionRig>) => {
    door.byTopic("division:dv-a").status!("SUBSCRIBED");
    door.byTopic("division:dv-b").status!("SUBSCRIBED");
  };

  it("a SCHEDULE change on a division and a SCORE on the fixture each reach the hook as one read; joined only when both are up; no read-interval of its own", async () => {
    const rt = fakeRealtime();
    const door = divisionRig();
    const ledger = intervalLedger();
    const reads = { n: 0 };
    const server = { lines: ["0", "0"] as [string, string] };
    const island = renderIsland<P>(Probe, { rt, door, server, reads });
    const seen = () => island.tree()[0]!.props as Record<string, string>;
    await settle();
    expect(rt.channelStatus(), "the fixture channel joined for real").toBe("joined");
    expect(door.chans.map((c) => c.topic).sort(), "and the court's divisions, privately, on the competition's door").toEqual(["division:dv-a", "division:dv-b"]);
    expect(door.acquire).toHaveBeenCalledWith("cp-1", expect.objectContaining({}));
    expect(reads.n, "the divisions are not up yet: the court is not joined, so no join read").toBe(0);

    upAll(door);
    await settle();
    expect(reads.n, "both halves up: the join read").toBe(1);

    server.lines = ["3", "1"];
    door.byTopic("division:dv-a").handlers.get("schedule_changed")!();
    await settle();
    expect(reads.n, "a reschedule on a division is one read").toBe(2);
    expect(seen()["data-lines"]).toBe("3-1");

    server.lines = ["11", "7"];
    expect(rt.publish(), "a score is published on fixture:{id}").toBe(true);
    await settle();
    expect(reads.n, "a score on the fixture is one read").toBe(3);
    expect(seen()["data-lines"]).toBe("11-7");

    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(reads.n, "ten quiet minutes: no read by itself").toBe(3);
    expect(seen()["data-health"], "both heartbeats are heard: still live").toBe("live");
    expect(ledger.made, "the only intervals are the two connectors' keepalive heartbeats, never a read").toEqual([KEEPALIVE_MS, KEEPALIVE_MS]);
    island.unmount();
    expect(ledger.live.size, "nothing is left running").toBe(0);
    rt.stop();
  });

  it("a division that drops makes the court not joined: it polls at the 10 s cadence once a poll's wait has passed, and stops when it is back", async () => {
    const rt = fakeRealtime();
    const door = divisionRig();
    const ledger = intervalLedger();
    const reads = { n: 0 };
    const island = renderIsland<P>(Probe, { rt, door, server: { lines: ["0", "0"] }, reads });
    await settle();
    upAll(door);
    await settle();
    expect(reads.n).toBe(1);
    door.byTopic("division:dv-b").status!("CHANNEL_ERROR");
    await vi.advanceTimersByTimeAsync(POLL_MS - 1);
    expect(reads.n, "a drop that is not yet a poll's wait old: no poll read").toBe(1);
    await vi.advanceTimersByTimeAsync(2 * POLL_MS);
    expect(reads.n, "past the grace the poll read, every 10 s (the grace's read, then the poll's)").toBeGreaterThanOrEqual(3);
    door.byTopic("division:dv-b").status!("SUBSCRIBED");
    await settle();
    const settled = reads.n;
    await vi.advanceTimersByTimeAsync(10 * POLL_MS);
    expect(reads.n, "back to joined: the join's read, then nothing by itself").toBe(settled);
    expect(ledger.live.size, "only the two keepalives remain").toBe(2);
    island.unmount();
    rt.stop();
  });

  it("a competition the division door refuses (private, quick match, no `realtime`) is polled, and the fixture channel that did connect is let go", async () => {
    const rt = fakeRealtime();
    const door = divisionRig();
    door.acquire.mockResolvedValue(null);
    const ledger = intervalLedger();
    const reads = { n: 0 };
    const island = renderIsland<P>(Probe, { rt, door, server: { lines: ["0", "0"] }, reads });
    await settle();
    expect(ledger.made.includes(POLL_MS), "the poll stands in").toBe(true);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(reads.n, "and reads").toBeGreaterThanOrEqual(1);
    expect(rt.channelStatus(), "the half that did connect is not left open").not.toBe("joined");
    island.unmount();
    rt.stop();
  });
});
