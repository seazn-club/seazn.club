// Sponsor airtime (capture spec 2026-11-30 §6.2.1; web plan T5, D10/D11): the proof route's own bucket, its numbers tied
// to the published contract's prose (one authority per fact: the file states each number once, the constant is the code's
// one copy, and this test is what binds them), and its credentials kept out of every log line.
//
// The REAL route and the REAL `capturePhoneRoute`; the limiter's Redis replaced at its own seam; storage faked at
// `supabaseAdmin` so the real helpers run. The proof handler's answers, its order and its storage rules are pinned in
// server/sponsors/__tests__/phone-proofs.test.ts.
//
// Transitions: the bucket's last admitted proof and the first refused (a second call past the edge); a 201 with a picture,
// a 401, a 404, a 413 and a 503 under the log spy. ONE SPORT, on purpose: not applicable — no limit and no log line reads
// a sport.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";

const store = vi.hoisted(() => ({ objects: new Map<string, Uint8Array>(), failUpload: 0 }));
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        async upload(path: string, bytes: Uint8Array) {
          if (store.failUpload > 0) { store.failUpload--; return { data: null, error: { message: "storage is down" } }; }
          store.objects.set(`${bucket}\n${path}`, new Uint8Array(bytes));
          return { data: { path }, error: null };
        },
        async remove(paths: string[]) { return { data: paths.map((name) => ({ name })), error: null }; },
      }),
    },
  }),
}));

import { sql } from "@/lib/db";
import { CAPTURE_SPONSOR_PROOF_LIMIT, __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { log } from "@/server/logger";
import { AIRING_CLOCK_SKEW_MS } from "@/server/sponsors/airings";
import { PROOF_LATE_MS } from "@/server/sponsors/phone-proofs";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { captureRig, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { POST as PROOF } from "../[code]/sponsor-proofs/route";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = randomBytes(32).toString("hex");
  process.env.AUTH_SECRET = "sponsor-proofs-route-test-secret";
});
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});
beforeEach(() => { store.objects.clear(); store.failUpload = 0; });
afterEach(() => __setRateLimitCounterForTests(null));

const MIN = 60_000;
/** The published file's prose: each number it states, read from the words. */
const CONTRACT = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../../../../../../docs/contracts/capture-sponsor-proof.v1.json"), "utf8")) as {
  $defs: { statuses: { properties: Record<string, { description: string }> } };
};
const prose = (word: string) => CONTRACT.$defs.statuses.properties[word]!.description;
function numberIn(text: string, re: RegExp): number {
  const m = re.exec(text);
  if (!m) throw new Error(`premise: the file's prose states it — ${re} in "${text}"`);
  return Number(m[1]);
}

/** One window: every key counts up; `startAt(prefix, n)` makes a key with that prefix count on from n. */
function counter() {
  const counts = new Map<string, number>();
  const spent: string[] = [];
  const offsets: [string, number][] = [];
  __setRateLimitCounterForTests(async (key) => {
    spent.push(key);
    const base = counts.get(key) ?? offsets.find(([p]) => key.startsWith(p))?.[1] ?? 0;
    counts.set(key, base + 1);
    return { count: base + 1, ttlMs: 1_800_500 };
  });
  return { spent, startAt: (prefix: string, n: number) => offsets.push([prefix, n]) };
}

async function rig() {
  const r = await captureRig({ credits: 1, connectAfterMs: 3_600_000, sport: "generic" });
  const { pairingId } = await r.pair(phoneId("proof-route"));
  const [s] = await sql<{ id: string }[]>`
    insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                         entitlement_via_override, pairing_id, live_at)
    select f.id, ${r.auth.orgId}, 'passthrough', 'live', ${await rigTarget(r.auth.orgId)}, ${await rigUser()}, d.sport_key, d.competition_id,
           f.division_id, true, ${pairingId}, ${new Date(Date.now() - 30 * MIN)}
      from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}
    returning id`;
  return { code: r.code, tok: r.tok, sid: s!.id };
}
let n = 0;
const proof = (sid: string, image: string | null) => ({
  sid, momentId: `${++n}:sponsor.over_end`, capturedAt: new Date().toISOString(), inVideoAtCapture: true, onAirMs: 8000, inVideoMs: 6000, image,
});
const post = (code: string, body: unknown, tok: string | null) =>
  PROOF(new Request(`https://test.local/api/v1/capture/codes/${code}/sponsor-proofs`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(tok === null ? {} : { authorization: `Bearer ${tok}` }) },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }), { params: Promise.resolve({ code }) });

let picture = "";
beforeAll(async () => {
  picture = (await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer()).toString("base64");
});

describe("the proof route's numbers are the published file's (one authority per fact)", () => {
  it("240 proofs an hour (CAPTURE_SPONSOR_PROOF_LIMIT), 30 minutes after the end (PROOF_LATE_MS), 10 minutes ahead (AIRING_CLOCK_SKEW_MS) — each read from the file's words (3, counted)", () => {
    let checked = 0;
    expect(CAPTURE_SPONSOR_PROOF_LIMIT).toEqual({ max: numberIn(prose("rate_limited"), /more than (\d+) proofs an hour/), windowSeconds: 3600 });
    checked++;
    expect(PROOF_LATE_MS).toBe(numberIn(prose("too_late"), /more than (\d+) minutes ago/) * MIN);
    checked++;
    expect(AIRING_CLOCK_SKEW_MS).toBe(numberIn(prose("invalid"), /more than (\d+) minutes ahead/) * MIN);
    checked++;
    expect(checked).toBe(3);
  });
});

describe.skipIf(!HAS_DB)("POST /api/v1/capture/codes/{code}/sponsor-proofs: its own bucket (§6.2.1)", () => {
  it("a proof spends ONLY its own capture-sponsor-proof:<code> bucket — nothing of the code's shared budget; the 240th proof in the hour is admitted and the 241st is 429 with Retry-After", async () => {
    const SPEC = { max: 240, windowSeconds: 3600 };
    const c = counter();
    const p = await rig();
    expect((await post(p.code, proof(p.sid, null), p.tok)).status).toBe(201);
    expect(c.spent.filter((k) => k.startsWith("rl:capture-sponsor-proof:")), "its own bucket, once").toHaveLength(1);
    expect(c.spent.filter((k) => k.startsWith(`rl:capture-sponsor-proof:${p.code}:`))).toHaveLength(1);
    expect(c.spent.filter((k) => k.startsWith("rl:capture-code:")), "nothing of the code's shared budget").toHaveLength(0);
    // The edge: a fresh code whose bucket has spent 238; the next two proofs are the 239th and 240th, then the 241st.
    const q = await rig();
    c.startAt(`rl:capture-sponsor-proof:${q.code}:`, SPEC.max - 2);
    expect((await post(q.code, proof(q.sid, null), q.tok)).status).toBe(201);
    expect((await post(q.code, proof(q.sid, null), q.tok)).status, "the 240th").toBe(201);
    const refused = await post(q.code, proof(q.sid, null), q.tok);
    expect(refused.status, "the 241st").toBe(429);
    expect(await refused.json()).toMatchObject({ code: "rate_limited" });
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("private, no-store");
  });

  it("the tok and the picture are in no log line: across a 201 with a picture, a 401, a 404, a 413 and a 503 (lines counted)", async () => {
    counter();
    const p = await rig();
    const lines: string[] = [];
    const spies = (["info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(log, level).mockImplementation(((...args: unknown[]) => { lines.push(JSON.stringify(args)); }) as never));
    const statuses: number[] = [];
    try {
      statuses.push((await post(p.code, proof(p.sid, picture), p.tok)).status);
      statuses.push((await post(p.code, proof(p.sid, picture), "Zq9rT4mW2xK7pL1vN8cB3d")).status);
      statuses.push((await post(p.code, proof(randomUUID(), picture), p.tok)).status);
      statuses.push((await post(p.code, `{"image":"${picture}${"A".repeat(91_000)}"}`, p.tok)).status);
      store.failUpload = 1;
      statuses.push((await post(p.code, proof(p.sid, picture), p.tok)).status);
    } finally {
      for (const s of spies) s.mockRestore();
    }
    expect(statuses).toEqual([201, 401, 404, 413, 503]);
    expect(lines.length, "log lines checked").toBeGreaterThan(0);
    const probes = [p.tok, picture.slice(0, 24), picture.slice(-24)];
    let checked = 0;
    for (const line of lines) {
      for (const probe of probes) expect(line.includes(probe), `a log line carries ${probe === p.tok ? "the tok" : "the picture"}`).toBe(false);
      checked++;
    }
    expect(checked).toBe(lines.length);
  });
});
