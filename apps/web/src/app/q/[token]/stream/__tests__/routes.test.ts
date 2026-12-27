// Quick match streaming, Task 2: the guest's streaming doors over HTTP, `/q/<token>/stream` (GET) and `/q/<token>/stream/<fixtureId>/`
// `code`, `start`, `stop` (POST) and `video` (GET), driven through their REAL handlers, the real usecase and real Postgres rows; the relay
// is the fake one. The usecase's own suite (server/usecases/__tests__/quick-match-stream.test.ts) proves the rules; this file proves the
// ROUTES: the wire shape, that every answer is private/no-store, that the home token is the ONLY credential, that a request from another
// site is refused before anything happens, the body check, the poll limit, and that no secret reaches a log line.
//
// Every quick match shares one organisation's three places, so every test takes its turn (_guest-stream-rig.ts).
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
const sink = vi.hoisted(() => ({ logged: [] as unknown[][], captured: [] as unknown[][] }));
vi.mock("@/server/logger", () => {
  const rec = (...a: unknown[]) => void sink.logged.push(a);
  const quiet: Record<string, unknown> = { info: rec, warn: rec, error: rec, debug: rec, trace: rec, fatal: rec };
  quiet.child = () => quiet;
  return { log: quiet };
});
vi.mock("@/lib/posthog-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/posthog-server")>()),
  captureServer: (...a: unknown[]) => void sink.captured.push(a),
}));
// How many times a door reached the usecase: a dead token and a request from another site must be refused BEFORE it.
const reached = vi.hoisted(() => ({ calls: 0 }));
vi.mock("@/server/usecases/quick-match-stream", async (orig) => {
  const real = await orig<typeof import("@/server/usecases/quick-match-stream")>();
  return {
    ...real,
    readGuestStream: (...a: Parameters<typeof real.readGuestStream>) => (reached.calls++, real.readGuestStream(...a)),
    showGuestStreamCode: (...a: Parameters<typeof real.showGuestStreamCode>) => (reached.calls++, real.showGuestStreamCode(...a)),
    startGuestStream: (...a: Parameters<typeof real.startGuestStream>) => (reached.calls++, real.startGuestStream(...a)),
    stopGuestStream: (...a: Parameters<typeof real.stopGuestStream>) => (reached.calls++, real.stopGuestStream(...a)),
    guestFixtureVideo: (...a: Parameters<typeof real.guestFixtureVideo>) => (reached.calls++, real.guestFixtureVideo(...a)),
  };
});

import { sql } from "@/lib/db";
import { SEAZN_VIDEO_POLL_FLOOR_MS } from "@/components/public-site/match-centre/seazn-video-schedule";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { routes } from "@/lib/routes";
import { STREAM_POLL_MS } from "@/lib/stream-pair";
import { PublicFixtureVideo } from "@/server/api-v1/schemas";
import { relayDrivers, setRelayDriversForTest } from "@/server/relay/drivers";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import {
  guestRelay, guestStreamEnv, matchesOf, phoneScans, streamRow, streamRowsOf, takeGuestStreamTurn,
} from "@/server/usecases/__tests__/_guest-stream-rig";
import { GET as stateGet } from "../route";
import { POST as codePost } from "../[fixtureId]/code/route";
import { POST as startPost } from "../[fixtureId]/start/route";
import { POST as stopPost } from "../[fixtureId]/stop/route";
import { GET as videoGet } from "../[fixtureId]/video/route";

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

const NO_STORE = "private, no-store";
let spent: string[] = [];
beforeEach(() => {
  setRelayDriversForTest(guestRelay({ connectAfterMs: 0 }).deps.drivers);   // the routes run on the real clock: the picture is there at once
  spent = [];
  __setRateLimitCounterForTests(async (key) => { spent.push(key.replace(/^rl:/, "")); return { count: 1, ttlMs: 60_000 }; });
  sink.logged.length = 0;
  sink.captured.length = 0;
  reached.calls = 0;
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
});

type Door = "state" | "code" | "start" | "stop" | "video";
const DOORS: readonly Door[] = ["state", "code", "start", "stop", "video"];
/** One call as the page makes it: `routes.quickMatchStream(token)`, then `/<fixtureId>/<action>`; the state names its match in the query. */
function call(door: Door, token: string, fixtureId: string, o: { site?: string; body?: unknown; raw?: string } = {}): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (o.site !== undefined) headers["sec-fetch-site"] = o.site;
  const base = `https://test.local${routes.quickMatchStream(token)}`;
  if (door === "state") return stateGet(new Request(`${base}?fixture=${encodeURIComponent(fixtureId)}`, { headers }), { params: Promise.resolve({ token }) });
  const params = Promise.resolve({ token, fixtureId });
  const url = `${base}/${fixtureId}/${door}`;
  if (door === "video") return videoGet(new Request(url, { headers }), { params });
  const body = o.raw ?? (door === "stop" ? JSON.stringify(o.body ?? { sessionId: randomUUID() }) : undefined);
  const req = new Request(url, { method: "POST", headers, ...(body === undefined ? {} : { body }) });
  return { code: codePost, start: startPost, stop: stopPost }[door](req, { params });
}
async function dataOf<T>(res: Response): Promise<T> {
  const body = (await res.json()) as { ok: boolean; data: T };
  expect(body, JSON.stringify(body)).toMatchObject({ ok: true });
  expect(Object.keys(body).sort()).toEqual(["data", "ok"]);
  return body.data;
}
async function quickMatch(): Promise<{ token: string; id: string; m: string[] }> {
  const { qm, token } = await makeQuickMatchWithToken();
  return { token, id: qm.id, m: await matchesOf(qm.competitionId) };
}
type State = { active: { fixtureId: string; sessionId: string; state: string } | null; left: number; phone: { standing: string }; videoFixtureId: string | null };

describe.skipIf(!HAS_DB)("the guest streaming doors", () => {
  it("code, phone, start, live, video and stop, each on its own door; every answer is private and never stored", async () => {
    const { token, m } = await quickMatch();
    const m1 = m[0]!;
    expect(routes.quickMatchStream(token)).toBe(`/q/${token}/stream`);
    const answers: Response[] = [];
    const go = async (...a: Parameters<typeof call>) => {
      const res = await call(...a);
      answers.push(res);
      return res;
    };

    const code = await go("code", token, m1);
    expect(code.status).toBe(200);
    const { text } = await dataOf<{ text: string }>(code);
    await phoneScans(text, { at: new Date() });
    expect(await dataOf<State>(await go("state", token, m1))).toMatchObject({ left: 3, active: null, phone: { standing: "ready" }, videoFixtureId: null });

    const start = await go("start", token, m1);
    expect(start.status).toBe(201);
    const { sessionId } = await dataOf<{ sessionId: string }>(start);
    expect(await dataOf<State>(await go("state", token, m1)), "the read finds the picture").toMatchObject({
      left: 2, active: { fixtureId: m1, sessionId, state: "live" }, videoFixtureId: m1,
    });
    const unnamed = await stateGet(new Request(`https://test.local${routes.quickMatchStream(token)}`), { params: Promise.resolve({ token }) });
    answers.push(unnamed);
    expect((await dataOf<State>(unnamed)).active, "no match named").toMatchObject({ sessionId });

    const video = await go("video", token, m1);
    const played = await dataOf<unknown>(video);
    expect(PublicFixtureVideo.parse(played).live?.src, "the player's own shape").toMatch(/\.m3u8$/);

    const again = await go("start", token, m1);
    expect(again.status, "a second Go live").toBe(409);
    expect(await again.json(), "its code, and nothing beside it").toEqual({ ok: false, error: expect.any(String), code: "active_session" });

    const stop = await go("stop", token, m1, { body: { sessionId } });
    expect(stop.status).toBe(204);
    expect(await stop.text(), "no body").toBe("");
    expect(await streamRow(sessionId)).toMatchObject({ state: "completed" });
    expect((await go("stop", token, m1, { body: { sessionId } })).status, "a second Stop is nothing to stop").toBe(204);

    let checked = 0;
    for (const res of answers) {
      expect(res.headers.get("cache-control"), `answer ${checked}`).toBe(NO_STORE);
      expect(res.headers.get("pragma")).toBe("no-cache");
      checked += 1;
    }
    expect(checked).toBe(9);
  });

  it("the home token is the only credential: an expired, unknown or malformed one is the same 404 on every door, and the usecase is never reached", async () => {
    const expired = await quickMatch();
    await sql`update quick_matches set expires_at = now() - interval '1 hour' where id = ${expired.id}`;
    const bodies = new Set<string>();
    let refusals = 0;
    for (const dead of [expired.token, `qm_${"A".repeat(43)}`, "nonsense"]) {
      for (const door of DOORS) {
        const res = await call(door, dead, expired.m[0]!);
        expect(res.status, `${door} with ${dead.slice(0, 6)}`).toBe(404);
        expect(res.headers.get("cache-control"), door).toBe(NO_STORE);
        bodies.add(await res.text());
        refusals += 1;
      }
    }
    expect(DOORS, "the routes").toHaveLength(5);
    expect(refusals).toBe(15);
    expect(bodies.size, "one answer, which never says which").toBe(1);
    expect(reached.calls).toBe(0);
    expect(await streamRowsOf(expired.m)).toEqual({ codes: 0, sessions: 0 });
  });

  it("a request the browser says is from another site is a 403 on every door before anything is read or made", async () => {
    const { token, m } = await quickMatch();
    let refusals = 0;
    for (const site of ["cross-site", "same-site", "none"]) {
      for (const door of DOORS) {
        const res = await call(door, token, m[0]!, { site });
        expect(res.status, `${door} from ${site}`).toBe(403);
        expect(res.headers.get("cache-control")).toBe(NO_STORE);
        refusals += 1;
      }
    }
    expect(refusals).toBe(15);
    expect(reached.calls, "refused before the usecase").toBe(0);
    expect(await streamRowsOf(m)).toEqual({ codes: 0, sessions: 0 });
    expect((await call("code", token, m[0]!, { site: "same-origin" })).status, "the page's own request passes").toBe(200);
  });

  it("another quick match's match is a 404 on every door", async () => {
    const mine = await quickMatch();
    const theirs = await quickMatch();
    let refusals = 0;
    for (const door of DOORS) {
      expect((await call(door, mine.token, theirs.m[0]!)).status, door).toBe(404);
      refusals += 1;
    }
    expect(refusals).toBe(5);
    expect(reached.calls, "the usecase refused them, so the wall is the one its own suite proves").toBe(5);
    expect(await streamRowsOf(theirs.m)).toEqual({ codes: 0, sessions: 0 });
  });

  it("Stop takes exactly { sessionId }, a uuid; anything else is a 400 and nothing is stopped", async () => {
    const { token, m } = await quickMatch();
    let refusals = 0;
    for (const body of [{}, { sessionId: "nonsense" }, { sessionId: null }, { sessionId: randomUUID(), extra: 1 }, [randomUUID()]]) {
      expect((await call("stop", token, m[0]!, { body })).status, JSON.stringify(body)).toBe(400);
      refusals += 1;
    }
    for (const raw of ["not json", ""]) {
      expect((await call("stop", token, m[0]!, { raw })).status, JSON.stringify(raw)).toBe(400);
      refusals += 1;
    }
    expect(refusals).toBe(7);
    expect(reached.calls).toBe(0);
  });

  it("the state and the video spend the viewers' poll limit; the taps spend the quick match's own", async () => {
    const { token, id, m } = await quickMatch();
    for (const door of ["state", "video"] as const) {
      spent = [];
      await call(door, token, m[0]!);
      expect(spent.map((k) => k.split(":")[0]), door).toEqual(["pubv1poll"]);
    }
    spent = [];
    const { text } = await dataOf<{ text: string }>(await call("code", token, m[0]!));
    await phoneScans(text, { at: new Date() });
    const { sessionId } = await dataOf<{ sessionId: string }>(await call("start", token, m[0]!));
    await call("stop", token, m[0]!, { body: { sessionId } });
    expect(spent, "Stop has a bucket of its own").toEqual([`qm-stream:${id}`, `qm-stream:${id}`, `qm-stream-stop:${id}`]);
  });

  it("twenty people behind one address can watch; past the limit both reads are a 429 that says when to come back, before anything is read", async () => {
    const { token, m } = await quickMatch();
    // What one open page asks for in a minute: the state at the panel's pace, the player's video at its fastest.
    const aMinute = 60_000 / STREAM_POLL_MS + 60_000 / SEAZN_VIDEO_POLL_FLOOR_MS;
    expect(aMinute, "PREMISE: 12 and 2").toBe(14);
    const at = (count: number) => __setRateLimitCounterForTests(async () => ({ count, ttlMs: 42_000 }));
    let checked = 0;
    for (const door of ["state", "video"] as const) {
      at(20 * aMinute);
      expect((await call(door, token, m[0]!)).status, `${door}: twenty people's last request of the minute`).toBe(200);
      at(301);
      reached.calls = 0;
      const res = await call(door, token, m[0]!);
      expect(res.status, door).toBe(429);
      expect(res.headers.get("retry-after")).toBe("42");
      expect(res.headers.get("cache-control")).toBe(NO_STORE);
      expect(reached.calls, "refused before the usecase").toBe(0);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("a deployment missing a relay setting: the state, Go live and Stop give the one plain refusal, and never the setting's name", async () => {
    const { token, m } = await quickMatch();
    const { text } = await dataOf<{ text: string }>(await call("code", token, m[0]!));
    await phoneScans(text, { at: new Date() });
    const { sessionId } = await dataOf<{ sessionId: string }>(await call("start", token, m[0]!));
    setRelayDriversForTest(null);
    vi.stubEnv("RELAY_DRIVERS", "live");
    vi.stubEnv("CLOUDFLARE_ACCOUNT_ID", undefined);
    vi.stubEnv("CLOUDFLARE_STREAM_TOKEN", undefined);
    try {
      expect(() => relayDrivers(), "PREMISE: the relay cannot be built, and says why").toThrow(/CLOUDFLARE_ACCOUNT_ID/);
      let checked = 0;
      for (const door of ["state", "start", "stop"] as const) {
        const res = await call(door, token, m[0]!, { body: { sessionId } });
        expect(res.status, door).toBe(503);
        expect(await res.json(), door).toEqual({ ok: false, error: "streaming is not available right now", code: "stream_unavailable" });
        checked += 1;
      }
      expect(checked).toBe(3);
    } finally {
      vi.unstubAllEnvs();
      setRelayDriversForTest(null);
    }
  });

  it("no home token, stream code or signed address reaches a log line or an event, refusals included", async () => {
    const { token, m } = await quickMatch();
    const { text } = await dataOf<{ text: string }>(await call("code", token, m[0]!));
    await phoneScans(text, { at: new Date() });
    const { sessionId } = await dataOf<{ sessionId: string }>(await call("start", token, m[0]!));
    await call("state", token, m[0]!);
    const { live } = PublicFixtureVideo.parse(await dataOf<unknown>(await call("video", token, m[0]!)));
    await call("start", token, m[1]!);   // refused, and logged
    await call("stop", token, m[0]!, { body: { sessionId } });
    const seen = inspect([sink.logged, sink.captured], { depth: 12, maxStringLength: null, maxArrayLength: null });   // errors in full, their cause too
    expect(sink.logged.length, "anti-vacuity: something was logged").toBeGreaterThan(0);
    const { code, tok } = JSON.parse(text) as { code: string; tok: string };
    let checked = 0;
    for (const secret of [token, code, tok, live!.src]) {
      expect(secret.length, "a real secret").toBeGreaterThan(10);
      expect(seen.includes(secret), "a secret reached a log line or an event").toBe(false);
      checked += 1;
    }
    expect(checked).toBe(4);
  });
});
