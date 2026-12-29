// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): its doors over HTTP,
// `/watch/<code>/stream` and `/watch/<code>/stream/<fixtureId>/video`, through their REAL handlers, the real usecase and real Postgres rows;
// the relay is the fake one. What the link shows at each step is quick-match-watch.test.ts's. This file proves the wall between the two
// secrets of a quick match (each kind of door refuses the other's), that there is nothing here to press, and that no answer carries
// anything that leads to the quick match.
//
// ONE SPORT, on purpose: no line under test reads a sport; every quick match here is badminton.
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { randomUUID } from "node:crypto";
import { inspect } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
const sink = vi.hoisted(() => ({ logged: [] as unknown[][] }));
vi.mock("@/server/logger", () => {
  const rec = (...a: unknown[]) => void sink.logged.push(a);
  const quiet: Record<string, unknown> = { info: rec, warn: rec, error: rec, debug: rec, trace: rec, fatal: rec };
  quiet.child = () => quiet;
  return { log: quiet };
});

import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { routes } from "@/lib/routes";
import { isWatchedStream, type WatchedStream } from "@/lib/quick-match-watch";
import { PublicFixtureVideo } from "@/server/api-v1/schemas";
import { setRelayDriversForTest } from "@/server/relay/drivers";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import { type GuestRelay, guestRelay, guestStreamEnv, matchesOf, phoneScans, seedReplay, streamRowsOf, takeGuestStreamTurn } from "@/server/usecases/__tests__/_guest-stream-rig";
import { showGuestStreamCode, startGuestStream, stopGuestStream } from "@/server/usecases/quick-match-stream";
import { hashHomeToken } from "@/server/usecases/quick-match-tokens";
import { POST as qCode } from "../../../q/[token]/stream/[fixtureId]/code/route";
import { POST as qStart } from "../../../q/[token]/stream/[fixtureId]/start/route";
import { POST as qStop } from "../../../q/[token]/stream/[fixtureId]/stop/route";
import { GET as qVideo } from "../../../q/[token]/stream/[fixtureId]/video/route";
import { GET as qState } from "../../../q/[token]/stream/route";
import { POST as qScore } from "../../../q/[token]/score/[fixtureId]/route";
import * as videoRoute from "../stream/[fixtureId]/video/route";
import * as stateRoute from "../stream/route";

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

const ORIGIN = "https://test.local";
let relay: GuestRelay;
let spent: string[] = [];
let counter: () => Promise<{ count: number; ttlMs: number }>;
beforeEach(() => {
  relay = guestRelay({ connectAfterMs: 0 });   // the routes run on the real clock: the picture is there at once
  setRelayDriversForTest(relay.deps.drivers);
  spent = [];
  counter = async () => ({ count: 1, ttlMs: 60_000 });
  __setRateLimitCounterForTests(async (key) => { spent.push(key.replace(/^rl:/, "")); return counter(); });
  sink.logged.length = 0;
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
});

const ask = (code: string, headers: Record<string, string> = {}) =>
  stateRoute.GET(new Request(`${ORIGIN}${routes.quickMatchWatchStream(code)}`, { headers }), { params: Promise.resolve({ code }) });
const askVideo = (code: string, fixtureId: string, headers: Record<string, string> = {}) =>
  videoRoute.GET(new Request(`${ORIGIN}${routes.quickMatchWatchStream(code)}/${fixtureId}/video`, { headers }), { params: Promise.resolve({ code, fixtureId }) });
async function quickMatch() {
  const { qm, token } = await makeQuickMatchWithToken();
  return { qm, token, m: await matchesOf(qm.competitionId) };
}
/** Everything one answer carries that a browser can read. */
const wireOf = async (res: Response) => `${res.status} ${JSON.stringify([...res.headers])} ${await res.clone().text()}`;

describe.skipIf(!HAS_DB)("the doors of a watch link", () => {
  it("there are two, and neither takes anything but a GET", () => {
    const root = join(process.cwd(), "src/app/watch");
    const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("route.ts")).sort();
    expect(files).toEqual(["[code]/stream/[fixtureId]/video/route.ts", "[code]/stream/route.ts"].map((f) => relative(root, join(root, f))));
    let verbs = 0;
    for (const route of [stateRoute, videoRoute]) {
      expect(Object.keys(route)).toEqual(["GET"]);
      verbs++;
    }
    expect(verbs).toBe(2);
  });

  it("no answer, at any step, carries the home token, the quick match's id or anything else of the match but the one on show", async () => {
    const { qm, token, m } = await quickMatch();
    const m1 = m[0]!;
    const EMAIL = "creator@seazn.example";
    await sql`update quick_matches set email = ${EMAIL} where id = ${qm.id}`;
    const [row] = await sql<{ token_enc: Uint8Array; visitor_hash: string }[]>`select token_enc, visitor_hash from quick_matches where id = ${qm.id}`;
    const [division] = await sql<{ id: string }[]>`select division_id as id from fixtures where id = ${m1}`;
    const secrets: Record<string, string> = {
      "the home token": token, "its body": token.slice(3), "its hash": hashHomeToken(token), "its envelope": Buffer.from(row!.token_enc).toString("hex"),
      "the quick match's id": qm.id, "the competition's id": qm.competitionId, "the division's id": division!.id, "the visitor's hash": row!.visitor_hash,
      "the creator's address": EMAIL, "the quick match's name": qm.name, "another match": m[1]!,
    };
    const answers: [step: string, body: unknown, wire: string][] = [];
    const look = async () => {
      const [state, video] = [await ask(qm.watchCode), await askVideo(qm.watchCode, m1)];
      const body = ((await state.clone().json()) as { data: WatchedStream }).data;
      expect(isWatchedStream(body), "the shape the page checks").toBe(true);
      expect(Object.keys(body).sort()).toEqual(["earlier", "match", "replays", "step"]);
      for (const shown of [...(body.match ? [body.match] : []), ...body.replays]) expect(Object.keys(shown).sort()).toEqual(["away", "fixtureId", "home"]);
      PublicFixtureVideo.parse(((await video.clone().json()) as { data: unknown }).data);
      answers.push([body.step, body, `${await wireOf(state)}\n${await wireOf(video)}`]);
    };
    await look();
    const { text } = await showGuestStreamCode(qm, m1);
    secrets["the camera's code"] = text;
    await phoneScans(text, { at: new Date() });
    await look();
    const { sessionId } = await startGuestStream(qm, m1, () => ({ ...relay.deps, now: () => new Date() }));
    secrets["the stream's id"] = sessionId;
    await look();
    await stopGuestStream(qm, m1, sessionId, () => ({ ...relay.deps, now: () => new Date() }));
    await look();
    await seedReplay(sessionId);
    await look();
    expect(answers.map(([step]) => step)).toEqual(["waiting", "waiting", "live", "preparing", "replay"]);
    expect(answers[2]![2], "PREMISE: the live video is in the answer").toMatch(/\.m3u8/);

    // The replay's own part is named by the recording, which this rig names after the stream.
    let checked = 0;
    for (const [step, , wire] of answers) {
      for (const [what, value] of Object.entries(secrets)) {
        expect(value.length, `PREMISE: ${what} is a real value`).toBeGreaterThan(8);
        if (what === "the stream's id" && step === "replay") continue;
        expect(wire, `${what}, ${step}`).not.toContain(value);
        checked++;
      }
    }
    expect(checked).toBe(5 * Object.keys(secrets).length - 1);
    expect(inspect(sink.logged, { depth: 8 }), "and the log has neither secret").not.toMatch(new RegExp(`${token.slice(3)}|${qm.watchCode}`));
  });

  it("THE WALL: a home token opens no watch door, and a watch code opens no door of the quick match", async () => {
    const { qm, token, m } = await quickMatch();
    const m1 = m[0]!;
    let refused = 0;
    for (const res of [await ask(token), await askVideo(token, m1), await ask(token.slice(3, 25)), await ask(qm.id)]) {
      expect(res.status).toBe(404);
      refused++;
    }
    const json = { "content-type": "application/json" };
    const code = qm.watchCode;
    const doors: [string, () => Promise<Response>][] = [
      ["state", () => qState(new Request(`${ORIGIN}/q/${code}/stream`), { params: Promise.resolve({ token: code }) })],
      ["video", () => qVideo(new Request(`${ORIGIN}/q/${code}/stream/${m1}/video`), { params: Promise.resolve({ token: code, fixtureId: m1 }) })],
      ["code", () => qCode(new Request(`${ORIGIN}/q/${code}/stream/${m1}/code`, { method: "POST" }), { params: Promise.resolve({ token: code, fixtureId: m1 }) })],
      ["start", () => qStart(new Request(`${ORIGIN}/q/${code}/stream/${m1}/start`, { method: "POST" }), { params: Promise.resolve({ token: code, fixtureId: m1 }) })],
      ["stop", () => qStop(new Request(`${ORIGIN}/q/${code}/stream/${m1}/stop`, { method: "POST", headers: json, body: JSON.stringify({ sessionId: randomUUID() }) }), { params: Promise.resolve({ token: code, fixtureId: m1 }) })],
      ["score, in the app", () => qScore(new Request(`${ORIGIN}/q/${code}/score/${m1}`, { method: "POST", headers: { accept: "application/json" } }), { params: Promise.resolve({ token: code, fixtureId: m1 }) })],
    ];
    for (const [door, go] of doors) {
      const res = await go();
      const wire = await wireOf(res);
      if (door.startsWith("score")) expect(wire, door).not.toMatch(/dl_|\/score\/dl/);
      else expect(res.status, door).toBe(404);
      refused++;
    }
    expect(refused).toBe(10);
    expect(await streamRowsOf(m), "nothing was made").toEqual({ codes: 0, sessions: 0 });
    expect(await sql`select 1 from device_links where fixture_id = ${m1}`, "no scoring link either").toHaveLength(0);
    expect((await ask(code)).status, "PREMISE: the code is good, at its own door").toBe(200);
  });

  it("a code never made, one that is no code and one that has died are the same 404, with the word the open page stops at, private and never stored", async () => {
    const { qm, m } = await quickMatch();
    await sql`update quick_matches set expires_at = now() - interval '1 hour' where id = ${qm.id}`;
    const answers = new Set<string>();
    let refused = 0;
    for (const dead of ["A".repeat(22), "nonsense", qm.watchCode]) {
      for (const res of [await ask(dead), await askVideo(dead, m[0]!)]) {
        expect(res.status, dead).toBe(404);
        expect(res.headers.get("cache-control")).toBe("private, no-store");
        answers.add(await res.text());
        refused++;
      }
    }
    expect(refused).toBe(6);
    expect([...answers].map((a) => JSON.parse(a) as unknown)).toEqual([{ ok: false, error: "this video is not available", code: "not_available" }]);
    expect(spent, "a dead link spends nobody's reads").toEqual([]);
  });

  it("another quick match's match is a plain 404, which does not end the page; another site's page gets nothing", async () => {
    const [mine, theirs] = [await quickMatch(), await quickMatch()];
    const other = await askVideo(mine.qm.watchCode, theirs.m[0]!);
    expect(other.status).toBe(404);
    expect(await other.json()).not.toHaveProperty("code");
    let refused = 0;
    for (const site of ["cross-site", "same-site", "none"]) {
      for (const res of [await ask(mine.qm.watchCode, { "sec-fetch-site": site }), await askVideo(mine.qm.watchCode, mine.m[0]!, { "sec-fetch-site": site })]) {
        expect(res.status, site).toBe(403);
        refused++;
      }
    }
    expect(refused).toBe(6);
    expect((await ask(mine.qm.watchCode, { "sec-fetch-site": "same-origin" })).status).toBe(200);
  });

  it("both spend the viewers' own limit by address, and past it the answer says how long to wait", async () => {
    const { qm, m } = await quickMatch();
    const from = { "x-forwarded-for": "203.0.113.9" };
    expect((await ask(qm.watchCode, from)).status).toBe(200);
    expect((await askVideo(qm.watchCode, m[0]!, from)).status).toBe(200);
    expect(spent).toHaveLength(2);
    expect(new Set(spent).size, "one budget for the two").toBe(1);
    counter = async () => ({ count: 1_000_000, ttlMs: 42_000 });
    const told = await ask(qm.watchCode, from);
    expect(told.status).toBe(429);
    expect(Number(told.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(told.headers.get("cache-control")).toBe("private, no-store");
  });
});
