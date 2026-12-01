// Sponsor airtime (capture spec 2026-11-30 §6.1, §7.1; web plan T4): `POST /api/v1/public/fixtures/{id}/overlay/airings`,
// the phone's overlay page reporting the sponsor cards it showed — driven through the REAL handler, the REAL limiter
// (Redis replaced at its own test seam by one fixed window) and real Postgres. The adapter's rules (the session table, the
// ids, the start budget, the sequences) are `server/sponsors/__tests__/phone-airings.test.ts`'s; this file owns the WIRE:
// the statuses and their order, the bodies, the cache headers, the key's bucket, and that the key is never logged.
//
// Expected numbers are the spec's (§7.1: 16 items, 16 384 bytes; D10: 1 200 an hour per key), never read back from the
// route. Single sport on purpose: the route reads no sport.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { OVERLAY_KEY_PARAM } from "@/lib/realtime-purpose";
import { SIGNAL_SPONSOR_START, sponsorLine } from "@/lib/overlay-compositor";
import { CAROUSEL_STYLE } from "@/components/overlay/sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { SPONSOR_STYLES } from "@/lib/sponsor-styles";
import { credentialKeyOf } from "@/server/api-v1/capture-http";
import { OverlayAiringRefusal, OverlayAiringsRecorded } from "@/server/api-v1/schemas";
import { log } from "@/server/logger";
import { phoneOverlayKeyFor } from "@/server/overlay/phone-overlay-key";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { createApiKey } from "@/server/usecases/api-keys";
import { captureRig, override, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { POST } from "../airings/route";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "overlay-airings-route-test-secret";
}
beforeAll(baseEnv);
beforeEach(baseEnv);
afterEach(() => __setRateLimitCounterForTests(null));
afterEach(() => vi.restoreAllMocks());
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** §7.1 and D10's numbers, typed from the spec. */
const SPEC = { batchMax: 16, bodyMaxBytes: 16_384, perKeyPerHour: 1_200 };
const SCENE = SPONSOR_CAROUSEL_SCENES[0]!;
const MIN = 60_000;

/** One org, one fixture, its code minted and paired for real; `session()` writes a phone session raw. */
async function rig() {
  const r = await captureRig({ sport: "generic", connectAfterMs: 3_600_000 });
  const { codeId, pairingId } = await r.pair(phoneId("route"));
  const key = phoneOverlayKeyFor({ kind: "code", streamCodeId: codeId })!;
  const [sp] = await sql<{ id: string }[]>`insert into sponsors (org_id, name, tier, on_stream) values (${r.auth.orgId}, 'Acme', 'partner', true) returning id`;
  return {
    r, key, fixtureId: r.fixtureId, sponsorId: sp!.id,
    async session() {
      const [s] = await sql<{ id: string }[]>`
        insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                             entitlement_via_override, pairing_id, live_at)
        select f.id, ${r.auth.orgId}, 'passthrough', 'live', ${await rigTarget(r.auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id,
               f.division_id, true, ${pairingId}, ${new Date(Date.now() - 30 * MIN)}
          from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
        returning id`;
      return s!.id;
    },
  };
}

/** A scene card's start, as the page's own line builder writes it, as the JSON object the report queue posts. */
function start(cardId: string, n: number, at = new Date()): Record<string, unknown> {
  const line = sponsorLine("start", { momentId: `scene:${SCENE}:${n}`, cardId, style: CAROUSEL_STYLE, source: "scene", breakKind: null, at: at.toISOString() });
  const space = line.indexOf(" ");
  expect(line.slice(0, space), "premise: a start line").toBe(SIGNAL_SPONSOR_START);
  return { kind: "start", ...(JSON.parse(line.slice(space + 1)) as object) };
}

const url = (fixtureId: string, query = "") => `http://app.test/api/v1/public/fixtures/${fixtureId}/overlay/airings${query}`;
function post(fixtureId: string, body: string, o: { auth?: string | null; query?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (o.auth !== null && o.auth !== undefined) headers.authorization = o.auth;
  return POST(new Request(url(fixtureId, o.query), { method: "POST", headers, body }), { params: Promise.resolve({ id: fixtureId }) });
}
const bearer = (key: string) => `Bearer ${key}`;
const batch = (items: unknown[]) => JSON.stringify({ items });

/** Every answer collected, so the cache headers are asserted on all of them at once (count reported). */
const answers: Response[] = [];
async function call(fixtureId: string, body: string, o: { auth?: string | null; query?: string } = {}) {
  const res = await post(fixtureId, body, o);
  answers.push(res);
  return { status: res.status, headers: res.headers, body: (await res.clone().json()) as Record<string, unknown> };
}

/** Redis at the limiter's seam: one fixed window; `prefill` places a bucket at a count. */
function fixedWindow() {
  const counts = new Map<string, number>();
  const spent: string[] = [];
  __setRateLimitCounterForTests(async (k) => {
    spent.push(k);
    const n = (counts.get(k) ?? 0) + 1;
    counts.set(k, n);
    return { count: n, ttlMs: 1_234_000 };
  });
  return { spent, prefill: (k: string, n: number) => counts.set(`rl:${k}`, n) };
}
const keyBucketOf = (key: string, fixtureId: string) =>
  `overlay-airing:${credentialKeyOf(new Request(url(fixtureId), { headers: { authorization: bearer(key) } }))}`;

describe.skipIf(!HAS_DB)("POST /public/fixtures/{id}/overlay/airings — the wire", () => {
  it("401 unauthorized: no Bearer; the key in the QUERY only; a wrong key; an org API key in Bearer (4, counted) — each spends no bucket", async () => {
    const w = fixedWindow();
    const p = await rig();
    await p.session();
    await override(p.r.auth.orgId, "api.access", true);
    const apiKey = await createApiKey(p.r.auth, { name: "airings-route", scopes: ["read"] });
    expect(apiKey.secret, "premise: a real org API key").toMatch(/^sc_/);
    const body = batch([start(p.sponsorId, 1)]);
    const cases: [string, { auth?: string | null; query?: string }][] = [
      ["no Bearer", { auth: null }],
      ["the key in the query only", { auth: null, query: `?${OVERLAY_KEY_PARAM}=${p.key}` }],
      ["a wrong key", { auth: bearer(phoneOverlayKeyFor({ kind: "code", streamCodeId: crypto.randomUUID() })!) }],
      ["an org API key", { auth: bearer(apiKey.secret) }],
    ];
    let checked = 0;
    for (const [label, o] of cases) {
      const res = await call(p.fixtureId, body, o);
      expect(res.status, label).toBe(401);
      expect(OverlayAiringRefusal.parse(res.body), label).toMatchObject({ code: "unauthorized" });
      checked++;
    }
    expect(checked).toBe(4);
    expect(w.spent, "a 401 spends nothing").toEqual([]);
    // The positive pair: the same body with the key in Bearer is written.
    expect((await call(p.fixtureId, body, { auth: bearer(p.key) })).status).toBe(200);
  });

  it(`413 too_large at ${SPEC.bodyMaxBytes + 1} bytes; a legal body of exactly ${SPEC.bodyMaxBytes} bytes is 200`, async () => {
    const p = await rig();
    await p.session();
    const json = batch([start(p.sponsorId, 1)]);
    const exact = json + " ".repeat(SPEC.bodyMaxBytes - Buffer.byteLength(json));
    expect(Buffer.byteLength(exact), "premise: the cap exactly").toBe(SPEC.bodyMaxBytes);
    const over = await call(p.fixtureId, exact + " ", { auth: bearer(p.key) });
    expect(over.status).toBe(413);
    expect(OverlayAiringRefusal.parse(over.body)).toMatchObject({ code: "too_large" });
    const at = await call(p.fixtureId, exact, { auth: bearer(p.key) });
    expect(at.status).toBe(200);
    expect(at.body).toEqual({ written: 1, refused: 0, why: [] });
  });

  it(`422 invalid: 0 items, ${SPEC.batchMax + 1} items, an extra envelope key, a body that is not JSON (4, counted)`, async () => {
    const p = await rig();
    await p.session();
    const one = start(p.sponsorId, 1);
    const cases: [string, string][] = [
      ["0 items", batch([])],
      [`${SPEC.batchMax + 1} items`, batch(Array.from({ length: SPEC.batchMax + 1 }, (_, i) => start(p.sponsorId, 100 + i)))],
      ["an extra envelope key", JSON.stringify({ items: [one], sid: "x" })],
      ["not JSON", "{items:"],
    ];
    let checked = 0;
    for (const [label, body] of cases) {
      const res = await call(p.fixtureId, body, { auth: bearer(p.key) });
      expect(res.status, label).toBe(422);
      expect(OverlayAiringRefusal.parse(res.body), label).toMatchObject({ code: "invalid" });
      checked++;
    }
    expect(checked).toBe(4);
    // The edge's positive pair: exactly 16 items is a batch.
    const sixteen = await call(p.fixtureId, batch(Array.from({ length: SPEC.batchMax }, (_, i) => start(p.sponsorId, 200 + i))), { auth: bearer(p.key) });
    expect(sixteen.status).toBe(200);
    expect(sixteen.body).toMatchObject({ written: SPEC.batchMax });
  });

  it("404 no_session: a live key whose code has no phone session streaming", async () => {
    const p = await rig();
    const res = await call(p.fixtureId, batch([start(p.sponsorId, 1)]), { auth: bearer(p.key) });
    expect(res.status).toBe(404);
    expect(OverlayAiringRefusal.parse(res.body)).toMatchObject({ code: "no_session" });
  });

  it("429 rate_limited with Retry-After from the key's OWN bucket (overlay-airing:<credential>), nothing written", async () => {
    const w = fixedWindow();
    const p = await rig();
    const sid = await p.session();
    w.prefill(keyBucketOf(p.key, p.fixtureId), SPEC.perKeyPerHour);
    const res = await call(p.fixtureId, batch([start(p.sponsorId, 1)]), { auth: bearer(p.key) });
    expect(res.status).toBe(429);
    expect(OverlayAiringRefusal.parse(res.body)).toMatchObject({ code: "rate_limited" });
    expect(res.headers.get("retry-after"), "the window's remaining seconds").toBe("1234");
    expect(w.spent).toEqual([`rl:${keyBucketOf(p.key, p.fixtureId)}`]);
    expect((await sql`select 1 from sponsor_airings where session_id = ${sid}`).length).toBe(0);
  });

  it("a dead key stays 401 past the per-key bucket's max, never 429 (the bucket is spent only after the key is accepted)", async () => {
    const w = fixedWindow();
    const p = await rig();
    await p.session();
    const dead = phoneOverlayKeyFor({ kind: "code", streamCodeId: crypto.randomUUID() })!;
    w.prefill(keyBucketOf(dead, p.fixtureId), SPEC.perKeyPerHour + 50);
    let checked = 0;
    for (let i = 0; i < 3; i++) {
      expect((await call(p.fixtureId, batch([start(p.sponsorId, 1)]), { auth: bearer(dead) })).status).toBe(401);
      checked++;
    }
    expect(checked).toBe(3);
    expect(w.spent, "never spent").toEqual([]);
  });

  it("200 is the bare {written, refused, why} — never startsWritten — and every answer of this file is private, no-store (count reported)", async () => {
    const p = await rig();
    await p.session();
    // A style no look has (was "chip" until per-sport overlay T4 made the chip a look; rebase onto #1339).
    const unknownStyle = "ticker";
    expect(SPONSOR_STYLES as readonly string[], "premise: no look is called this").not.toContain(unknownStyle);
    const res = await call(p.fixtureId, batch([start(p.sponsorId, 1), { ...start(p.sponsorId, 2), style: unknownStyle }]), { auth: bearer(p.key) });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ written: 1, refused: 1, why: ["invalid_item"] });
    expect(Object.keys(res.body).sort()).toEqual(["refused", "why", "written"]);
    expect(OverlayAiringsRecorded.parse(res.body)).toEqual(res.body);
    // Every answer this file collected, refusals included.
    expect(answers.length, "answers checked").toBeGreaterThanOrEqual(15);
    for (const a of answers) expect(a.headers.get("cache-control"), `${a.status}`).toBe("private, no-store");
  });

  it("the key is never logged: across a 200 that logs a refusal, a 401, a 404 and a 429, no log line carries it (lines counted)", async () => {
    const lines: string[] = [];
    for (const level of ["info", "warn", "error", "debug"] as const) {
      vi.spyOn(log, level).mockImplementation(((...args: unknown[]) => { lines.push(JSON.stringify(args)); }) as never);
    }
    const w = fixedWindow();
    const p = await rig();
    // 404: no session yet.
    expect((await call(p.fixtureId, batch([start(p.sponsorId, 1)]), { auth: bearer(p.key) })).status).toBe(404);
    await p.session();
    // 200, with an invalid item: the adapter logs its count.
    expect((await call(p.fixtureId, batch([start(p.sponsorId, 1), { ...start(p.sponsorId, 2), momentId: "../x" }]), { auth: bearer(p.key) })).status).toBe(200);
    // 401: the key in the query.
    expect((await call(p.fixtureId, batch([start(p.sponsorId, 3)]), { auth: null, query: `?${OVERLAY_KEY_PARAM}=${p.key}` })).status).toBe(401);
    // 429.
    w.prefill(keyBucketOf(p.key, p.fixtureId), SPEC.perKeyPerHour);
    expect((await call(p.fixtureId, batch([start(p.sponsorId, 4)]), { auth: bearer(p.key) })).status).toBe(429);
    expect(lines.length, "log lines checked").toBeGreaterThan(0);
    for (const line of lines) expect(line.includes(p.key), line).toBe(false);
  });
});
