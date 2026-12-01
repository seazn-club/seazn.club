// Sponsor airtime (capture spec 2026-11-30 §6.2, §7.2; web plan T5, D4–D8, D15, D17): the phone's proof that a sponsor
// card was in its video — `POST /api/v1/capture/codes/{code}/sponsor-proofs`, Bearer tok — and the token-free frame core
// both the proof and the compositor's still write through (`writeAiringFrame`).
//
// Driven for real: the code and tok are the REAL `ensureStreamCode`'s, the pairing the REAL beat's (`pairPresentPhone`),
// every answer comes from the REAL route handler, and every answer's status is read from the PUBLISHED contract file
// (`$defs.statuses`), never typed from the code. Storage is the one fake: `supabaseAdmin` is replaced by an in-memory
// bucket store (frame.test.ts's shape), so the real helpers in lib/supabase-storage.ts run; the limiter's Redis is replaced
// at its own test seam. Sessions are written raw: only which session a proof may name is under test, never `decide`.
//
// The transitions (TEST-STRATEGY rule 1) and where each is pinned:
//   every refusal word, with the file's status ........................................ "the contract's answers"
//   the order the checks run in, pair by pair ......................................... "the order"
//   first proof (201), a second (200 resent, nothing stored), two racing, an image-null first then a pictured re-send,
//     a proof while its upload is in flight (unproven) .................................. "storage"
//   a storage failure then the retry; a put that stores then throws; the session deleted mid-upload .... "storage failure"
//   the bounds: 30 min after the end (both edges), capturedAt (behind accepted, 10 min ahead both edges), the body cap
//     (both edges), the picture's size (the bound, one past, 0) ........................... "bounds"
//   a foreign org's code, the code withdrawn, a terminal session with no end ........... "sequences"
//   a composed session: the phone refused, the compositor's frame still lands (root req 1) ..... "composed"
//   the frame core: the compositor never touches a phone row (D17), still replaces its own, its upsert never takes a
//     phone row, each kind's byte cap ........................................................ "the frame core"
//   retention (T8): never recorded ⇒ gone past the grace (pictured, blank, sent at the latest), recorded ⇒ kept .. "privacy (T8)"
// Single sport on purpose (generic): the route reads no sport, only the id; the moment sweep below runs every break kind
// every shipped sport declares, plus every carousel scene.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import sharp from "sharp";

/** The in-memory storage `supabaseAdmin()` hands the real helpers (frame.test.ts's fake): objects keyed `<bucket>\n<path>`,
 *  every call kept. `fail.upload` fails the next N uploads before storing; `fail.afterStore` stores, then fails (a timeout
 *  after the bytes landed). `hooks.beforeUpload` runs before an upload stores — a thing that happens WHILE a proof is in
 *  flight; `hooks.afterUpload` after it stored. */
const store = vi.hoisted(() => {
  const objects = new Map<string, Uint8Array>();
  const calls: { op: "upload" | "remove" | "sign"; bucket: string; paths: string[] }[] = [];
  const fail = { upload: 0, afterStore: 0 };
  const hooks = { beforeUpload: null as null | (() => Promise<void>), afterUpload: null as null | (() => Promise<void>) };
  return { objects, calls, fail, hooks };
});
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: () => ({
    storage: {
      from: (bucket: string) => ({
        async upload(path: string, bytes: Uint8Array) {
          store.calls.push({ op: "upload", bucket, paths: [path] });
          if (store.hooks.beforeUpload) await store.hooks.beforeUpload();
          if (store.fail.upload > 0) { store.fail.upload--; return { data: null, error: { message: "storage is down" } }; }
          store.objects.set(`${bucket}\n${path}`, new Uint8Array(bytes));
          if (store.hooks.afterUpload) await store.hooks.afterUpload();
          if (store.fail.afterStore > 0) { store.fail.afterStore--; return { data: null, error: { message: "the gateway timed out" } }; }
          return { data: { path }, error: null };
        },
        async remove(paths: string[]) {
          store.calls.push({ op: "remove", bucket, paths: [...paths] });
          for (const p of paths) store.objects.delete(`${bucket}\n${p}`);
          return { data: paths.map((name) => ({ name })), error: null };
        },
        async createSignedUrl(path: string, ttl: number) {
          store.calls.push({ op: "sign", bucket, paths: [path] });
          return { data: { signedUrl: `https://storage.test/${bucket}/${path}?ttl=${ttl}` }, error: null };
        },
      }),
    },
  }),
}));
vi.mock("@/lib/sentry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sentry")>();
  return { ...actual, captureError: vi.fn() };
});
// captureRoute reports every unmapped error through Sentry itself: kept, so "reported ONCE" can be counted.
vi.mock("@sentry/nextjs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sentry/nextjs")>();
  return { ...actual, captureException: vi.fn() };
});

import * as Sentry from "@sentry/nextjs";
import { builtinModules } from "@seazn/engine/sports";
import { sql, withTenant } from "@/lib/db";
import { captureError } from "@/lib/sentry";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { SPONSOR_FRAMES_BUCKET } from "@/lib/supabase-storage";
import { sponsorMomentId } from "@/lib/sponsor-plan";
import { CAROUSEL_STYLE, carouselMomentId } from "@/components/overlay/sponsor-card";
import { SPONSOR_CAROUSEL_SCENES } from "@/components/overlay/overlay-scenes";
import { CaptureSponsorProofOk, CaptureSponsorProofRefusal } from "@/server/api-v1/capture-schemas";
import { ROUTES, buildOpenApiDocument, requestExampleOf } from "@/server/api-v1/openapi";
import { RelayAiring } from "@/server/api-v1/schemas";
import { log } from "@/server/logger";
import { wipeStreamCodeTok } from "@/server/relay/secret-columns";
import { mintRelayToken } from "@/server/relay/tokens";
import { rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { captureRig, phoneId } from "@/server/usecases/__tests__/_capture-rig";
import { POST as PROOF } from "@/app/api/v1/capture/codes/[code]/sponsor-proofs/route";
import { FRAME_STORAGE_ROUTE, ORPHAN_FRAME_GRACE_MS, airingFramePath, purgeOrphanFrames, recordAirings, storeAiringFrame, writeAiringFrame } from "../airings";
import { PROOF_LATE_MS, postSponsorProof } from "../phone-proofs";

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "RELAY_DRIVERS"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "phone-proofs-test-secret";
}
beforeAll(baseEnv);
beforeEach(() => {
  baseEnv();
  store.objects.clear();
  store.calls.length = 0;
  store.fail.upload = 0;
  store.fail.afterStore = 0;
  store.hooks.beforeUpload = null;
  store.hooks.afterUpload = null;
  vi.mocked(captureError).mockClear();
  vi.mocked(Sentry.captureException).mockClear();
});
afterEach(() => __setRateLimitCounterForTests(null));
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

const SEC = 1000;
const MIN = 60 * SEC;
const NEVER = 3_600_000;

// ---------------------------------------------------------------------------------------------------------------
// The spec's numbers, typed (never read back from the code under test).
// ---------------------------------------------------------------------------------------------------------------
/** §6.2.2: "the image decodes as base64 to at most 64 KiB". */
const SPEC_IMAGE_MAX = 64 * 1024;
/** D11: the body cap. */
const SPEC_BODY_MAX = 90_112;
/** §6.2.2: "its SOF says at most 640 × 360". */
const SPEC_W = 640, SPEC_H = 360;
/** §6.2.2: PROOF_LATE_MS = 30 min after `ended_at`. */
const SPEC_LATE = 30 * MIN;
/** D8: refused only more than 10 min AHEAD. */
const SPEC_AHEAD = 10 * MIN;
/** The compositor's frame cap (spec 2026-10-27 §3.6.3, "≤ 256 KiB", inclusive). */
const SPEC_FRAME_MAX = 256 * 1024;

/** Every break kind a shipped sport declares — the engine's declarations. */
const DECLARED_KINDS = [...new Set(builtinModules.flatMap((m) => (m.naturalBreaks?.kinds ?? []).map((k) => k.kind)))];
const OVER_END = "over_end";
const breakId = (seq: number) => sponsorMomentId(seq, OVER_END);

// ---------------------------------------------------------------------------------------------------------------
// The published contract, read as the phone reads it.
// ---------------------------------------------------------------------------------------------------------------
const CONTRACT = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../../../../docs/contracts/capture-sponsor-proof.v1.json"), "utf8")) as {
  $defs: { statuses: { properties: Record<string, { const: number }> } };
};
const FILE_STATUSES: Record<string, number> = Object.fromEntries(Object.entries(CONTRACT.$defs.statuses.properties).map(([w, p]) => [w, p.const]));
const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
ajv.addSchema(CONTRACT);
const fileAdmits = (pointer: "ok" | "refusal", body: unknown): boolean =>
  ajv.getSchema(`https://seazn.club/contracts/capture-sponsor-proof.v1.json#/$defs/${pointer}`)!(body) as boolean;

// ---------------------------------------------------------------------------------------------------------------
// Pictures (sharp is the oracle: each is made at a size it was told).
// ---------------------------------------------------------------------------------------------------------------
const pics = {} as Record<"a" | "b" | "w640" | "w641" | "w700" | "png700", Uint8Array>;
const jpeg = async (w: number, h: number, r: number) =>
  new Uint8Array(await sharp({ create: { width: w, height: h, channels: 3, background: { r, g: 40, b: 120 } } }).jpeg({ quality: 70 }).toBuffer());
beforeAll(async () => {
  pics.a = await jpeg(320, 180, 10);
  pics.b = await jpeg(320, 180, 250);
  pics.w640 = await jpeg(640, 360, 90);
  pics.w641 = await jpeg(641, 360, 90);
  pics.w700 = await jpeg(700, 400, 90);
  pics.png700 = new Uint8Array(await sharp({ create: { width: 700, height: 400, channels: 3, background: "#fff" } }).png().toBuffer());
});
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
/** `u` padded with zeros past its end to exactly `n` bytes (a reader stops at the frame header; the size is the route's). */
const padTo = (u: Uint8Array, n: number) => { const o = new Uint8Array(n); o.set(u); return o; };
/** SOI, a DHT, EOI: a JPEG start with no frame header. */
const DHT_ONLY = Uint8Array.from([0xff, 0xd8, 0xff, 0xc4, 0x00, 0x05, 0x00, 0x00, 0x00, 0xff, 0xd9]);
/** A frame header (SOF0) saying `h` × `w`, in an otherwise empty JPEG. */
const sof0 = (h: number, w: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 8, h >> 8, h & 0xff, w >> 8, w & 0xff, 1, 1, 0x11, 0, 0xff, 0xd9]);

// ---------------------------------------------------------------------------------------------------------------
// Rigs and the wire.
// ---------------------------------------------------------------------------------------------------------------
type SessionOpts = { state?: string; mode?: "passthrough" | "composed"; endedAt?: Date | null; liveAt?: Date | null };

/** One org, one fixture, its stream code minted by the REAL `ensureStreamCode`, slot 0 paired by the REAL beat, and one
 *  session of that pairing (live, went live 30 min ago, unless told otherwise). */
async function proofRig(o: SessionOpts = {}) {
  const r = await captureRig({ credits: 1, connectAfterMs: NEVER, sport: "generic" });
  const { codeId, pairingId } = await r.pair(phoneId("proof"));
  const session = async (s: SessionOpts & { pairingId?: string | null }) => {
    const targetId = await rigTarget(r.auth.orgId);
    const createdBy = await rigUser();
    const [row] = await sql<{ id: string }[]>`
      insert into fixture_stream_sessions (fixture_id, org_id, mode, state, target_id, created_by, sport_key, competition_id, division_id,
                                           entitlement_via_override, pairing_id, ended_at, live_at)
      select f.id, ${r.auth.orgId}, ${s.mode ?? "passthrough"}, ${s.state ?? "live"}, ${targetId}, ${createdBy}, d.sport_key, d.competition_id,
             f.division_id, true, ${s.pairingId === undefined ? pairingId : s.pairingId}, ${s.endedAt ?? null},
             ${s.liveAt === undefined ? new Date(Date.now() - 30 * MIN) : s.liveAt}
        from fixtures f join divisions d on d.id = f.division_id
       where f.id = ${r.fixtureId}
      returning id`;
    return row!.id;
  };
  const sid = await session(o);
  return { r, code: r.code, tok: r.tok, codeId, pairingId, orgId: r.auth.orgId, fixtureId: r.fixtureId, sid, session };
}
type ProofRig = Awaited<ReturnType<typeof proofRig>>;

/** The phone's proof body (§7.2): a break card's id, its times, its picture. */
function proof(sid: string, o: Record<string, unknown> = {}): Record<string, unknown> {
  return { sid, momentId: breakId(7), capturedAt: new Date().toISOString(), inVideoAtCapture: true, onAirMs: 8000, inVideoMs: 6000, image: b64(pics.a), ...o };
}
const BASE = "https://test.local/api/v1/capture/codes";
function proofRequest(code: string, body: unknown, tok: string | null): Request {
  const headers: Record<string, string> = { "content-type": "application/json", "x-forwarded-for": "203.0.113.9, 10.0.0.1" };
  if (tok !== null) headers.authorization = `Bearer ${tok}`;
  return new Request(`${BASE}/${code}/sponsor-proofs`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
}
const post = (code: string, body: unknown, tok: string | null) => PROOF(proofRequest(code, body, tok), { params: Promise.resolve({ code }) });

/** The limiter's Redis replaced at its own seam: one window, every key counts up. `exhaust(prefix)` makes every key with
 *  that prefix read as far past any limit. */
function counter() {
  const counts = new Map<string, number>();
  const spent: string[] = [];
  const exhausted: string[] = [];
  __setRateLimitCounterForTests(async (key) => {
    spent.push(key);
    const n = exhausted.some((p) => key.startsWith(p)) ? 1_000_000 : (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return { count: n, ttlMs: 1_234_000 };
  });
  return { spent, exhaust: (prefix: string) => exhausted.push(prefix) };
}

// The published OpenAPI document, read as a client generator reads it (T9 whole-branch review m3: the 200 `resent` was never a
// declared response). Every real answer below is held to the response the document declares for ITS status.
const PROOF_PATH = "/api/v1/capture/codes/{code}/sponsor-proofs";
const declaredResponses = (): Record<string, { content?: { "application/json"?: { schema?: object } } }> =>
  (buildOpenApiDocument() as { paths: Record<string, { post: { responses: Record<string, { content?: { "application/json"?: { schema?: object } } }> } }> })
    .paths[PROOF_PATH]!.post.responses;
const declaredAdmits = (status: number, body: unknown): boolean => {
  const declared = declaredResponses()[String(status)]?.content?.["application/json"]?.schema;
  expect(declared, `the document declares a ${status} JSON response`).toBeDefined();
  return new Ajv2020({ strict: true, allErrors: true }).compile(declared!)(body) as boolean;
};

let answersChecked = 0;
/** Every answer: no-store, the status the FILE gives its word (or 201/200 for the ok), and its body admitted by BOTH the
 *  published file and the twin, and by the response the OpenAPI document declares for that status. Returns the body. */
async function answer(res: Response, expected: string): Promise<Record<string, unknown>> {
  expect(res.headers.get("cache-control"), expected).toBe("private, no-store");
  const body = (await res.json()) as Record<string, unknown>;
  expect(declaredAdmits(res.status, body), `the OpenAPI document's ${res.status} admits ${JSON.stringify(body)}`).toBe(true);
  if (expected === "stored" || expected === "resent") {
    expect(res.status, JSON.stringify(body)).toBe(expected === "stored" ? 201 : 200);
    expect(fileAdmits("ok", body), JSON.stringify(body)).toBe(true);
    expect(CaptureSponsorProofOk.parse(body)).toEqual({ result: expected });
  } else {
    expect(FILE_STATUSES[expected], `premise: the file names ${expected}`).toBeTypeOf("number");
    expect({ status: res.status, code: body.code }, JSON.stringify(body)).toEqual({ status: FILE_STATUSES[expected], code: expected });
    expect(fileAdmits("refusal", body), JSON.stringify(body)).toBe(true);
    expect(CaptureSponsorProofRefusal.parse(body)).toEqual(body);
  }
  answersChecked++;
  return body;
}

type FrameRow = { kind: string; path: string | null; captured_at: Date | null; in_video_at_capture: boolean | null; on_air_ms: number | null; in_video_ms: number | null };
const framesOf = (sid: string, momentId?: string) => sql<FrameRow[]>`
  select kind, path, captured_at, in_video_at_capture, on_air_ms, in_video_ms from sponsor_airing_frames
   where session_id = ${sid} ${momentId === undefined ? sql`` : sql`and moment_id = ${momentId}`}`;
const objectAt = (path: string) => store.objects.get(`${SPONSOR_FRAMES_BUCKET}\n${path}`);
const uploads = () => store.calls.filter((c) => c.op === "upload").length;
const tombstoned = async (path: string) => (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_frame_tombstones where path = ${path}`)[0]!.n;
function deferred() {
  let release!: () => void;
  const p = new Promise<void>((r) => { release = r; });
  return { p, release };
}

/** An airing row for `momentId` (a carousel showing of a sponsor of the org), written by the ONE writer, so the credited
 *  view has a row to read the proof against. */
async function airing(p: ProofRig, momentId: string, writer: "phone" | "compositor") {
  const [s] = await sql<{ id: string }[]>`insert into sponsors (org_id, name, tier, on_stream) values (${p.orgId}, 'Harbourside Timber', 'partner', true) returning id`;
  const item = RelayAiring.parse({ kind: "start", momentId, cardId: s!.id, style: CAROUSEL_STYLE, source: "scene", breakKind: null, at: new Date().toISOString() });
  const out = await sql.begin((tx) => recordAirings(tx, { sessionId: p.sid, orgId: p.orgId, fixtureId: p.fixtureId }, [item], new Date(), { writer }));
  expect(out.written, "premise: the airing row is written").toBe(1);
}
const viewOf = (p: ProofRig, momentId: string) =>
  withTenant(p.orgId, async (tx) => (await tx<{ verdict: string; frame_kind: string | null; frame_path: string | null }[]>`
    select verdict, frame_kind, frame_path from sponsor_airings_credited where session_id = ${p.sid} and moment_id = ${momentId}`)[0]);

// ---------------------------------------------------------------------------------------------------------------
describe.skipIf(!HAS_DB)("the contract's answers: every word of $defs.statuses through the real handler (root 25b8ae76, D15)", () => {
  it("each of the file's words is answered with the file's status and that word; Retry-After rides the 429 and no other 4xx (counted against the file)", async () => {
    const c = counter();
    const live = await proofRig();
    const ended = await proofRig({ state: "completed", endedAt: new Date(Date.now() - 31 * MIN) });
    const limited = await proofRig();
    answersChecked = 0;
    const drive: Record<string, () => Promise<Response>> = {
      code_ended: () => post(live.code, proof(live.sid), "Zq9rT4mW2xK7pL1vN8cB3d"),
      not_a_stream_code: () => post("not-a-code!", proof(live.sid), live.tok),
      invalid_moment: () => post(live.code, proof(live.sid, { momentId: "7:sponsor.nope" }), live.tok),
      invalid_item: () => post(live.code, proof(live.sid, { onAirMs: 4000, inVideoMs: 4001 }), live.tok),
      no_session: () => post(live.code, proof(randomUUID()), live.tok),
      too_late: () => post(ended.code, proof(ended.sid), ended.tok),
      too_large: () => post(live.code, proof(live.sid, { image: b64(padTo(pics.a, SPEC_IMAGE_MAX + 1)) }), live.tok),
      not_jpeg: () => post(live.code, proof(live.sid, { image: b64(pics.png700) }), live.tok),
      invalid: () => post(live.code, proof(live.sid, { extra: 1 }), live.tok),
      rate_limited: async () => { c.exhaust(`rl:capture-sponsor-proof:${limited.code}:`); return post(limited.code, proof(limited.sid), limited.tok); },
      unavailable: async () => { store.fail.upload = 1; return post(live.code, proof(live.sid, { momentId: breakId(91) }), live.tok); },
    };
    let checked = 0;
    let retryAfter = 0;
    for (const word of Object.keys(FILE_STATUSES)) {
      expect(drive[word], `the test drives ${word}`).toBeTypeOf("function");
      const res = await drive[word]!();
      await answer(res, word);
      const ra = res.headers.get("retry-after");
      if (word === "rate_limited") expect(Number(ra), "429 carries Retry-After").toBeGreaterThan(0);
      else expect(ra, `${word}: no Retry-After`).toBeNull();
      if (ra !== null) retryAfter++;
      checked++;
    }
    expect(checked).toBe(Object.keys(FILE_STATUSES).length);
    expect(checked, "the file's eleven words").toBe(11);
    expect(Object.keys(drive).sort()).toEqual(Object.keys(FILE_STATUSES).sort());
    expect(retryAfter).toBe(1);
    expect(answersChecked).toBe(11);
  });

  it("inVideoMs over onAirMs answers 400 invalid_item and stores nothing (no row, no object)", async () => {
    counter();
    const p = await proofRig();
    await answer(await post(p.code, proof(p.sid, { onAirMs: 4000, inVideoMs: 4001 }), p.tok), "invalid_item");
    expect(await framesOf(p.sid)).toHaveLength(0);
    expect(uploads()).toBe(0);
  });

  it("every break kind the engine declares, and each carousel scene, passes the moment check; an undeclared kind is 400 invalid_moment (count = kinds + scenes + 1)", async () => {
    counter();
    const p = await proofRig();
    let checked = 0;
    for (const kind of DECLARED_KINDS) {
      await answer(await post(p.code, proof(p.sid, { momentId: sponsorMomentId(12, kind), image: null }), p.tok), "stored");
      checked++;
    }
    for (const scene of SPONSOR_CAROUSEL_SCENES) {
      await answer(await post(p.code, proof(p.sid, { momentId: carouselMomentId(scene, Date.parse("2026-11-30T18:00:00Z")), image: null }), p.tok), "stored");
      checked++;
    }
    await answer(await post(p.code, proof(p.sid, { momentId: "12:sponsor.not_a_declared_kind" }), p.tok), "invalid_moment");
    checked++;
    expect(DECLARED_KINDS.length, "premise: the engine declares break kinds").toBeGreaterThan(0);
    expect(SPONSOR_CAROUSEL_SCENES.length, "premise: the carousel airs in some scene").toBeGreaterThan(0);
    expect(checked).toBe(DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length + 1);
    expect(await framesOf(p.sid)).toHaveLength(DECLARED_KINDS.length + SPONSOR_CAROUSEL_SCENES.length);
  });
});

describe.skipIf(!HAS_DB)("the order: when two checks fail, the earlier one answers (§6.2.2, plan T5)", () => {
  it("each pair answers its earlier check's word (14 pairs, counted)", async () => {
    counter();
    const p = await proofRig();
    const composed = await proofRig({ mode: "composed" });
    const late = await proofRig({ state: "completed", endedAt: new Date(Date.now() - 31 * MIN) });
    const nope = { momentId: "7:sponsor.nope" };
    const ahead = { capturedAt: new Date(Date.now() + 11 * MIN).toISOString() };
    const bigImage = b64(padTo(pics.w700, SPEC_IMAGE_MAX + 1));
    const pairs: [string, () => Promise<Response>, string][] = [
      ["bad tok + bad moment", () => post(p.code, proof(p.sid, nope), "Zq9rT4mW2xK7pL1vN8cB3d"), "code_ended"],
      ["oversize body + bad JSON", () => post(p.code, `{${"x".repeat(SPEC_BODY_MAX)}`, p.tok), "too_large"],
      ["bad shape + in-video rule", () => post(p.code, proof(p.sid, { extra: 1, onAirMs: 10, inVideoMs: 11 }), p.tok), "invalid"],
      ["in-video rule + capturedAt ahead", () => post(p.code, proof(p.sid, { ...ahead, onAirMs: 10, inVideoMs: 11 }), p.tok), "invalid_item"],
      ["in-video rule + foreign sid", () => post(p.code, proof(randomUUID(), { onAirMs: 10, inVideoMs: 11 }), p.tok), "invalid_item"],
      ["capturedAt ahead + foreign sid", () => post(p.code, proof(randomUUID(), ahead), p.tok), "invalid"],
      ["foreign sid + oversize image", () => post(p.code, proof(randomUUID(), { image: bigImage }), p.tok), "no_session"],
      ["composed + bad moment", () => post(composed.code, proof(composed.sid, nope), composed.tok), "no_session"],
      ["too late + bad moment", () => post(late.code, proof(late.sid, nope), late.tok), "too_late"],
      ["bad moment + oversize image", () => post(p.code, proof(p.sid, { ...nope, image: bigImage }), p.tok), "invalid_moment"],
      ["oversize image (a PNG) + no SOI", () => post(p.code, proof(p.sid, { image: b64(padTo(pics.png700, SPEC_IMAGE_MAX + 1)) }), p.tok), "too_large"],
      ["oversize image + SOF over the bound (700×400)", () => post(p.code, proof(p.sid, { image: bigImage }), p.tok), "too_large"],
      ["a PNG + 700×400", () => post(p.code, proof(p.sid, { image: b64(pics.png700) }), p.tok), "not_jpeg"],
      ["SOI with no frame header, nothing else wrong (415, never 422)", () => post(p.code, proof(p.sid, { image: b64(DHT_ONLY) }), p.tok), "not_jpeg"],
    ];
    let checked = 0;
    for (const [name, drive, word] of pairs) {
      const res = await drive();
      const body = await answer(res, word).catch((e: unknown) => { throw new Error(`${name}: ${String(e)}`); });
      expect(body.code, name).toBe(word);
      checked++;
    }
    expect(checked).toBe(14);
    expect(await framesOf(p.sid), "nothing was stored by any of them").toHaveLength(0);
    expect(uploads()).toBe(0);
  });
});

describe.skipIf(!HAS_DB)("storage: the first proof stands (§6.2.3, D6)", () => {
  it("stored: 201, a phone row with its facts, ONE object at airingFramePath with the picture's bytes, the path set only AFTER the put", async () => {
    counter();
    const p = await proofRig();
    const momentId = breakId(8);
    const path = airingFramePath(p.orgId, p.sid, momentId);
    const capturedAt = new Date(Date.now() - 5 * SEC);
    let pathDuringPut: (string | null)[] = [];
    store.hooks.afterUpload = async () => { pathDuringPut = (await framesOf(p.sid, momentId)).map((r) => r.path); };
    await answer(await post(p.code, proof(p.sid, { momentId, capturedAt: capturedAt.toISOString(), inVideoAtCapture: false, onAirMs: 9000, inVideoMs: 7000 }), p.tok), "stored");
    expect(pathDuringPut, "while the object was being put, the row was claimed with no path").toEqual([null]);
    expect(await framesOf(p.sid, momentId)).toEqual([{ kind: "phone", path, captured_at: capturedAt, in_video_at_capture: false, on_air_ms: 9000, in_video_ms: 7000 }]);
    expect(uploads()).toBe(1);
    expect(objectAt(path)).toEqual(pics.a);
  });

  it("a second proof for the card is 200 resent, stores nothing, and never replaces the first's bytes; an image-null first proof stands against a pictured re-send too", async () => {
    counter();
    const p = await proofRig();
    const m1 = breakId(9);
    await answer(await post(p.code, proof(p.sid, { momentId: m1 }), p.tok), "stored");
    await answer(await post(p.code, proof(p.sid, { momentId: m1, image: b64(pics.b), onAirMs: 1, inVideoMs: 1 }), p.tok), "resent");
    expect(uploads(), "put count").toBe(1);
    expect(objectAt(airingFramePath(p.orgId, p.sid, m1))).toEqual(pics.a);
    expect((await framesOf(p.sid, m1)).map((r) => r.on_air_ms)).toEqual([8000]);
    // The first proof had no picture: it still stands.
    const m2 = breakId(10);
    await answer(await post(p.code, proof(p.sid, { momentId: m2, image: null }), p.tok), "stored");
    await answer(await post(p.code, proof(p.sid, { momentId: m2 }), p.tok), "resent");
    expect(uploads()).toBe(1);
    expect((await framesOf(p.sid, m2)).map((r) => r.path)).toEqual([null]);
  });

  it("two proofs racing: one 201 and one 200, one row, one object — the 201's", async () => {
    counter();
    const p = await proofRig();
    const momentId = breakId(11);
    const [ra, rb] = await Promise.all([
      post(p.code, proof(p.sid, { momentId, image: b64(pics.a) }), p.tok),
      post(p.code, proof(p.sid, { momentId, image: b64(pics.b) }), p.tok),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 201]);
    const winner = ra.status === 201 ? pics.a : pics.b;
    expect(await framesOf(p.sid, momentId)).toHaveLength(1);
    expect(uploads()).toBe(1);
    expect(objectAt(airingFramePath(p.orgId, p.sid, momentId))).toEqual(winner);
  });

  it("while the first upload is in flight the row reads unproven, never proven; once it is stored it reads proven", async () => {
    counter();
    const p = await proofRig();
    const momentId = carouselMomentId(SPONSOR_CAROUSEL_SCENES[0]!, Date.now());
    await airing(p, momentId, "phone");
    const entered = deferred();
    const gate = deferred();
    store.hooks.beforeUpload = async () => { entered.release(); await gate.p; };
    const pending = post(p.code, proof(p.sid, { momentId }), p.tok);
    await entered.p;
    expect((await viewOf(p, momentId))?.verdict, "in flight").toBe("unproven");
    gate.release();
    await answer(await pending, "stored");
    expect(await viewOf(p, momentId)).toEqual({ verdict: "proven", frame_kind: "phone", frame_path: airingFramePath(p.orgId, p.sid, momentId) });
  });

  it("image null stores the times and no object", async () => {
    counter();
    const p = await proofRig();
    const momentId = breakId(12);
    await answer(await post(p.code, proof(p.sid, { momentId, image: null, onAirMs: 3000, inVideoMs: 0 }), p.tok), "stored");
    expect((await framesOf(p.sid, momentId)).map(({ kind, path, on_air_ms, in_video_ms }) => ({ kind, path, on_air_ms, in_video_ms })))
      .toEqual([{ kind: "phone", path: null, on_air_ms: 3000, in_video_ms: 0 }]);
    expect(uploads()).toBe(0);
    expect(store.objects.size).toBe(0);
  });
});

describe.skipIf(!HAS_DB)("storage failure (F5, R2-4): no row reads proven, the path is tombstoned, the drain does the rest", () => {
  it("a storage failure: 503 unavailable, no row left, its path tombstoned, reported ONCE under FRAME_STORAGE_ROUTE; the retry then stores 201 with its object, and purgeOrphanFrames keeps that object", async () => {
    counter();
    const p = await proofRig();
    const momentId = breakId(13);
    const path = airingFramePath(p.orgId, p.sid, momentId);
    store.fail.upload = 1;
    await answer(await post(p.code, proof(p.sid, { momentId }), p.tok), "unavailable");
    expect(await framesOf(p.sid, momentId), "no row").toHaveLength(0);
    expect(await tombstoned(path)).toBe(1);
    expect(vi.mocked(captureError).mock.calls.map((c) => (c[1] as { route?: string }).route)).toEqual([FRAME_STORAGE_ROUTE]);
    expect(vi.mocked(Sentry.captureException), "never a second report").not.toHaveBeenCalled();
    // The second call: the retry stores.
    await answer(await post(p.code, proof(p.sid, { momentId }), p.tok), "stored");
    expect((await framesOf(p.sid, momentId)).map((r) => r.path)).toEqual([path]);
    expect(objectAt(path)).toEqual(pics.a);
    const purge = await purgeOrphanFrames(new Date(), { orgIds: [p.orgId] });
    expect(purge.purged, "the row names the object: kept").toBe(0);
    expect(objectAt(path)).toEqual(pics.a);
    expect(await tombstoned(path), "the drain cleared the tombstone it read").toBe(0);
  });

  it("a put that stores and then throws (a timeout): 503, no row, the path tombstoned, and purgeOrphanFrames removes the object", async () => {
    counter();
    const p = await proofRig();
    const momentId = breakId(14);
    const path = airingFramePath(p.orgId, p.sid, momentId);
    store.fail.afterStore = 1;
    await answer(await post(p.code, proof(p.sid, { momentId }), p.tok), "unavailable");
    expect(objectAt(path), "premise: the bytes landed before the put failed").toEqual(pics.a);
    expect(await framesOf(p.sid, momentId)).toHaveLength(0);
    expect(await tombstoned(path)).toBe(1);
    const purge = await purgeOrphanFrames(new Date(), { orgIds: [p.orgId] });
    expect(purge.purged).toBe(1);
    expect(objectAt(path)).toBeUndefined();
  });

  it("the session deleted mid-upload: the path-set touches no row, the path is tombstoned, the answer is 503, and purgeOrphanFrames removes the object", async () => {
    counter();
    const p = await proofRig();
    const momentId = breakId(15);
    const path = airingFramePath(p.orgId, p.sid, momentId);
    const entered = deferred();
    const gate = deferred();
    store.hooks.beforeUpload = async () => { entered.release(); await gate.p; };
    const pending = post(p.code, proof(p.sid, { momentId }), p.tok);
    await entered.p;
    expect(await framesOf(p.sid, momentId), "premise: the row is claimed").toHaveLength(1);
    await sql`delete from fixture_stream_sessions where id = ${p.sid}`;
    gate.release();
    await answer(await pending, "unavailable");
    expect(objectAt(path), "premise: the put stored the bytes").toEqual(pics.a);
    expect(await tombstoned(path)).toBe(1);
    const purge = await purgeOrphanFrames(new Date(), { orgIds: [p.orgId] });
    expect(purge.purged).toBe(1);
    expect(objectAt(path)).toBeUndefined();
  });
});

describe.skipIf(!HAS_DB)("bounds", () => {
  it(`too late: exactly ended_at + ${SPEC_LATE / MIN} min is stored, one millisecond later is 410 (PROOF_LATE_MS is the spec's)`, async () => {
    expect(PROOF_LATE_MS).toBe(SPEC_LATE);
    counter();
    const endedAt = new Date(Date.now() - 2 * MIN);
    const p = await proofRig({ state: "completed", endedAt });
    const at = (ms: number) => new Date(endedAt.getTime() + ms);
    const call = (now: Date, momentId: string) =>
      postSponsorProof(p.code, p.tok, proofRequest(p.code, proof(p.sid, { momentId, capturedAt: endedAt.toISOString() }), p.tok), now);
    expect(await call(at(SPEC_LATE), breakId(20))).toEqual({ status: 201, body: { result: "stored" } });
    await expect(call(at(SPEC_LATE + 1), breakId(21))).rejects.toMatchObject({ status: FILE_STATUSES.too_late, code: "too_late" });
  });

  it(`capturedAt: 20 and 25 min BEHIND are stored, exactly ${SPEC_AHEAD / MIN} min ahead is stored, one millisecond more is 422 invalid (D8: ahead only)`, async () => {
    counter();
    const p = await proofRig();
    const now = new Date();
    const call = (capturedMs: number, momentId: string) =>
      postSponsorProof(p.code, p.tok, proofRequest(p.code, proof(p.sid, { momentId, capturedAt: new Date(now.getTime() + capturedMs).toISOString() }), p.tok), now);
    expect(await call(-20 * MIN, breakId(30))).toEqual({ status: 201, body: { result: "stored" } });
    expect(await call(-25 * MIN, breakId(31))).toEqual({ status: 201, body: { result: "stored" } });
    expect(await call(SPEC_AHEAD, breakId(32))).toEqual({ status: 201, body: { result: "stored" } });
    await expect(call(SPEC_AHEAD + 1, breakId(33))).rejects.toMatchObject({ status: FILE_STATUSES.invalid, code: "invalid" });
  });

  it(`the body cap: a legal proof of exactly ${SPEC_BODY_MAX} bytes is stored, one byte more is 413`, async () => {
    counter();
    const p = await proofRig();
    const sized = (momentId: string, n: number) => {
      const json = JSON.stringify(proof(p.sid, { momentId }));
      expect(json.length, "premise: the proof fits").toBeLessThan(n);
      return json + " ".repeat(n - json.length);
    };
    const exact = sized(breakId(40), SPEC_BODY_MAX);
    expect(Buffer.byteLength(exact)).toBe(SPEC_BODY_MAX);
    await answer(await post(p.code, exact, p.tok), "stored");
    await answer(await post(p.code, sized(breakId(41), SPEC_BODY_MAX + 1), p.tok), "too_large");
  });

  it(`the picture: ${SPEC_IMAGE_MAX} bytes is stored and one more is 413; ${SPEC_W}×${SPEC_H} is stored, ${SPEC_W + 1}×${SPEC_H} and a 0-tall header are 422; a header cut before its width is 415 (6, counted)`, async () => {
    counter();
    const p = await proofRig();
    // A real 320×180 picture cut at its frame header's height: SOI … FF C0 Lh Ll P Yh Yl Xh — no whole width.
    const sofAt = pics.a.findIndex((b, i) => b === 0xff && pics.a[i + 1] === 0xc0);
    expect(sofAt, "premise: sharp wrote SOF0").toBeGreaterThan(0);
    const rows: [string, Uint8Array, string][] = [
      ["exactly 64 KiB", padTo(pics.a, SPEC_IMAGE_MAX), "stored"],
      ["64 KiB + 1", padTo(pics.a, SPEC_IMAGE_MAX + 1), "too_large"],
      [`${SPEC_W}×${SPEC_H}`, pics.w640, "stored"],
      [`${SPEC_W + 1}×${SPEC_H}`, pics.w641, "invalid"],
      ["0 tall", sof0(0, 320), "invalid"],
      ["cut before its width", pics.a.slice(0, sofAt + 8), "not_jpeg"],
    ];
    let checked = 0;
    for (const [name, bytes, word] of rows) {
      const body = await answer(await post(p.code, proof(p.sid, { momentId: breakId(50 + checked), image: b64(bytes) }), p.tok), word)
        .catch((e: unknown) => { throw new Error(`${name}: ${String(e)}`); });
      void body;
      checked++;
    }
    expect(checked).toBe(6);
  });
});

// T5 review m2, m3, m5: three answers the route gave wrongly before the review.
describe.skipIf(!HAS_DB)("T5 review: a time the database cannot store, the published example, a frame header too short for its size", () => {
  // m2: the contract's capturedAt pattern admits year 0000 (and a +23:59 offset that normalises to it), which Postgres cannot
  // store, so the write threw and the route answered a RETRYABLE 503 the phone re-sent for 30 minutes, each one a Sentry event.
  // No device clock reads a time before the Unix epoch: such a capturedAt is malformed, 422 invalid (the contract's "a malformed
  // field"), and refused before anything is written.
  it("capturedAt before the Unix epoch (year 0, a +23:59 offset normalising to year 0, 1969's last second) is 422 invalid, never a retryable 503, nothing reported; the epoch itself is stored (4, counted)", async () => {
    counter();
    const p = await proofRig();
    const rows: [string, string][] = [
      ["0000-01-01T00:00:00Z", "invalid"],
      ["0001-01-01T00:00:00+23:59", "invalid"],
      ["1969-12-31T23:59:59Z", "invalid"],
      ["1970-01-01T00:00:00Z", "stored"],
    ];
    let checked = 0;
    for (const [capturedAt, word] of rows) {
      await answer(await post(p.code, proof(p.sid, { momentId: breakId(80 + checked), capturedAt }), p.tok), word)
        .catch((e: unknown) => { throw new Error(`${capturedAt}: ${String(e)}`); });
      checked++;
    }
    expect(checked).toBe(4);
    expect((await framesOf(p.sid)).length, "only the epoch's").toBe(1);
    expect(vi.mocked(Sentry.captureException), "no refusal here is an error report").not.toHaveBeenCalled();
  });

  // m3: the published request example named the generator's moment id ("example", which names no airing: 400 invalid_moment)
  // and a cut JPEG. The example a client copies must be ACCEPTED: only what no static example can know (the session) replaced.
  it("the published OpenAPI request example, posted as it stands with the rig's own session, is stored (201)", async () => {
    counter();
    const route = ROUTES.find((r) => r.method === "post" && r.path === "/capture/codes/{code}/sponsor-proofs");
    expect(route, "premise: the proof route is published").toBeDefined();
    const example = requestExampleOf(route!) as Record<string, unknown>;
    const p = await proofRig();
    await answer(await post(p.code, { ...example, sid: p.sid }, p.tok), "stored");
    expect(await framesOf(p.sid, String(example.momentId)), "the example's own moment").toHaveLength(1);
  });

  // m5: a frame header's length (Lf) is 8 + 3 × Nf (ITU-T T.81 B.2.2), so one under 8 cannot hold its own height and width; the
  // reader took them from the bytes after it. Such a picture is no JPEG this reads: 415 not_jpeg, and nothing stored.
  it("a picture whose frame header is too short to hold its size (Lf 2, size-shaped bytes after it) is 415 not_jpeg, and nothing is stored", async () => {
    counter();
    const p = await proofRig();
    const hostile = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x02, 8, 0x01, 0x68, 0x02, 0x80, 1, 1, 0x11, 0, 0xff, 0xd9]);
    await answer(await post(p.code, proof(p.sid, { momentId: breakId(90), image: b64(hostile) }), p.tok), "not_jpeg");
    expect(await framesOf(p.sid)).toHaveLength(0);
  });
});

describe.skipIf(!HAS_DB)("sequences: another org, a withdrawal, an assumption", () => {
  it("another org's code and tok naming this org's session is 404 no_session (nothing learned), and stores nothing", async () => {
    counter();
    const mine = await proofRig();
    const theirs = await proofRig();
    await answer(await post(theirs.code, proof(mine.sid), theirs.tok), "no_session");
    expect(await framesOf(mine.sid)).toHaveLength(0);
  });

  it("the code withdrawn mid-broadcast (D5, the RECORD rule): a held proof for the broadcast it opened before the withdrawal is still stored; once that broadcast has ended and the code's 24 h tail has run out, the next is 401 code_ended", async () => {
    counter();
    const p = await proofRig();
    await answer(await post(p.code, proof(p.sid, { momentId: breakId(60) }), p.tok), "stored");
    await sql.begin((tx) => wipeStreamCodeTok(tx, p.codeId, "withdrawn", null));
    // The contract's code_ended prose: "an ended one while the broadcast it opened before the end is still open".
    await answer(await post(p.code, proof(p.sid, { momentId: breakId(61) }), p.tok), "stored");
    const endedAt = new Date();
    await sql`update fixture_stream_sessions set state = 'completed', ended_at = ${endedAt} where id = ${p.sid}`;
    // "…and for 24 h after": 25 h past both ends, the tok serves no proof — refused before anything else is read.
    const later = new Date(endedAt.getTime() + 25 * 60 * MIN);
    await expect(postSponsorProof(p.code, p.tok, proofRequest(p.code, proof(p.sid, { momentId: breakId(62) }), p.tok), later))
      .rejects.toMatchObject({ status: FILE_STATUSES.code_ended, code: "code_ended" });
    expect((await framesOf(p.sid)).length, "the two stored before").toBe(2);
  });

  it("a terminal session with no ended_at (cannot happen: refused by name, never stored as if it ran on) is 410 too_late", async () => {
    counter();
    const p = await proofRig({ state: "failed", endedAt: null });
    await answer(await post(p.code, proof(p.sid), p.tok), "too_late");
    expect(await framesOf(p.sid)).toHaveLength(0);
  });
});

describe.skipIf(!HAS_DB)("composed (D4, root req 1): the phone makes no proof; the compositor's frame still lands", () => {
  it("a phone proof for a composed session is 404 no_session, logged reason composed; the compositor's frame for the same moment then lands, kind compositor, and the credited view's join finds it", async () => {
    counter();
    const p = await proofRig({ mode: "composed" });
    const momentId = carouselMomentId(SPONSOR_CAROUSEL_SCENES[0]!, Date.now());
    const infos: unknown[] = [];
    const spy = vi.spyOn(log, "info").mockImplementation(((...a: unknown[]) => { infos.push(a); }) as never);
    try {
      await answer(await post(p.code, proof(p.sid, { momentId }), p.tok), "no_session");
    } finally {
      spy.mockRestore();
    }
    expect(JSON.stringify(infos)).toContain("\"reason\":\"composed\"");
    expect(await framesOf(p.sid)).toHaveLength(0);
    const token = await mintRelayToken({ sid: p.sid, scope: "relay-job", expiresAt: new Date(Date.now() + 3_600_000), attempt: 1 });
    await storeAiringFrame(p.sid, token, momentId, pics.b);
    const path = airingFramePath(p.orgId, p.sid, momentId);
    expect((await framesOf(p.sid, momentId)).map((r) => ({ kind: r.kind, path: r.path }))).toEqual([{ kind: "compositor", path }]);
    expect(objectAt(path)).toEqual(pics.b);
    await airing(p, momentId, "compositor");
    expect(await viewOf(p, momentId)).toEqual({ verdict: "compositor", frame_kind: "compositor", frame_path: path });
  });
});

describe.skipIf(!HAS_DB)("the frame core: writeAiringFrame (D17, §6.2.3, the cap guard)", () => {
  const phone = (p: ProofRig, momentId: string, bytes: Uint8Array | null) =>
    writeAiringFrame({ kind: "phone", sessionId: p.sid, orgId: p.orgId, momentId, bytes, capturedAt: new Date(), inVideoAtCapture: true, onAirMs: 8000, inVideoMs: 6000 });
  const compositor = (p: ProofRig, momentId: string, bytes: Uint8Array) =>
    writeAiringFrame({ kind: "compositor", sessionId: p.sid, orgId: p.orgId, momentId, bytes });

  it("a compositor frame for a moment that holds a phone row puts no object, changes no row, logs one error and answers resent", async () => {
    const p = await proofRig();
    const momentId = breakId(70);
    expect(await phone(p, momentId, pics.a)).toBe("stored");
    const before = await framesOf(p.sid, momentId);
    const errors: unknown[] = [];
    const spy = vi.spyOn(log, "error").mockImplementation(((...a: unknown[]) => { errors.push(a); }) as never);
    try {
      expect(await compositor(p, momentId, pics.b)).toBe("resent");
    } finally {
      spy.mockRestore();
    }
    expect(uploads(), "put count: the phone's one").toBe(1);
    expect(await framesOf(p.sid, momentId)).toEqual(before);
    expect(objectAt(airingFramePath(p.orgId, p.sid, momentId))).toEqual(pics.a);
    expect(errors).toHaveLength(1);
  });

  it("the positive pair: the compositor still replaces its OWN frame (one row, the second's bytes)", async () => {
    const p = await proofRig({ mode: "composed" });
    const momentId = breakId(71);
    expect(await compositor(p, momentId, pics.a)).toBe("stored");
    expect(await compositor(p, momentId, pics.b)).toBe("stored");
    expect(uploads()).toBe(2);
    expect((await framesOf(p.sid, momentId)).map((r) => r.kind)).toEqual(["compositor"]);
    expect(objectAt(airingFramePath(p.orgId, p.sid, momentId))).toEqual(pics.b);
  });

  it("the compositor upsert never takes a phone row: a phone proof (no picture) landing while the compositor's object is put keeps its null path — it never reads proven off the compositor's still", async () => {
    const p = await proofRig();
    const momentId = breakId(72);
    store.hooks.afterUpload = async () => {
      store.hooks.afterUpload = null;
      await sql`
        insert into sponsor_airing_frames (session_id, moment_id, org_id, path, kind, captured_at, in_video_at_capture, on_air_ms, in_video_ms)
        values (${p.sid}, ${momentId}, ${p.orgId}, null, 'phone', now(), true, 8000, 6000)`;
    };
    const errors: unknown[] = [];
    const spy = vi.spyOn(log, "error").mockImplementation(((...a: unknown[]) => { errors.push(a); }) as never);
    let answered: string;
    try {
      answered = await compositor(p, momentId, pics.b);
    } finally {
      spy.mockRestore();
    }
    expect(answered).toBe("resent");
    expect((await framesOf(p.sid, momentId)).map((r) => ({ kind: r.kind, path: r.path }))).toEqual([{ kind: "phone", path: null }]);
    expect(errors).toHaveLength(1);
  });

  it(`refuses bytes over each kind's cap with RangeError and writes nothing; at the cap it stores (compositor ${SPEC_FRAME_MAX}, phone ${SPEC_IMAGE_MAX}; 2 kinds × 2)`, async () => {
    const p = await proofRig();
    let checked = 0;
    await expect(compositor(p, breakId(80), new Uint8Array(SPEC_FRAME_MAX + 1))).rejects.toBeInstanceOf(RangeError);
    checked++;
    await expect(phone(p, breakId(81), new Uint8Array(SPEC_IMAGE_MAX + 1))).rejects.toBeInstanceOf(RangeError);
    checked++;
    expect(uploads(), "nothing put").toBe(0);
    expect(await framesOf(p.sid), "nothing written").toHaveLength(0);
    expect(await compositor(p, breakId(82), new Uint8Array(SPEC_FRAME_MAX))).toBe("stored");
    checked++;
    expect(await phone(p, breakId(83), new Uint8Array(SPEC_IMAGE_MAX))).toBe("stored");
    checked++;
    expect(checked).toBe(4);
    expect(uploads()).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Privacy (web plan T8, owner R66): the privacy page says a phone picture whose showing was never recorded is deleted
// within the stills' bound after the stream ends, and that one whose showing was recorded stays with the organisation's
// records. That is the compositor's sweep (`purgeOrphanFrames`, which reads no kind) applied to phone rows: driven here
// through the REAL proof route, with a proof sent as late as the route takes one (PROOF_LATE_MS after the end). The
// page's words and durations are pinned in app/legal/__tests__/privacy-sponsors.test.tsx.
// ---------------------------------------------------------------------------------------------------------------
describe.skipIf(!HAS_DB)("privacy (T8): a phone picture is kept and deleted as the privacy page says", () => {
  it("a picture whose showing was never recorded (pictured, no picture, or sent PROOF_LATE_MS after the end) goes once the stream is over past ORPHAN_FRAME_GRACE_MS, row and object; at exactly the grace all stay; a recorded showing's picture stays; a second pass removes nothing more", async () => {
    expect(PROOF_LATE_MS, "premise: a proof can land no later than the grace, so the grace is the bound").toBeLessThanOrEqual(ORPHAN_FRAME_GRACE_MS);
    counter();
    const p = await proofRig();
    const aired = carouselMomentId(SPONSOR_CAROUSEL_SCENES[0]!, Date.now());
    const unaired = breakId(90);
    const blank = breakId(91);
    const late = breakId(92);
    await airing(p, aired, "phone");
    await answer(await post(p.code, proof(p.sid, { momentId: aired, image: b64(pics.a) }), p.tok), "stored");
    await answer(await post(p.code, proof(p.sid, { momentId: unaired, image: b64(pics.b) }), p.tok), "stored");
    await answer(await post(p.code, proof(p.sid, { momentId: blank, image: null, inVideoMs: 0 }), p.tok), "stored");
    const endedAt = new Date(Date.now() - MIN);
    await sql`update fixture_stream_sessions set state = 'completed', ended_at = ${endedAt} where id = ${p.sid}`;
    // The latest a proof is taken: exactly PROOF_LATE_MS after the end.
    const lateAt = new Date(endedAt.getTime() + PROOF_LATE_MS);
    expect(await postSponsorProof(p.code, p.tok, proofRequest(p.code, proof(p.sid, { momentId: late, capturedAt: endedAt.toISOString(), image: b64(pics.a) }), p.tok), lateAt))
      .toEqual({ status: 201, body: { result: "stored" } });
    const pathOf = (m: string) => airingFramePath(p.orgId, p.sid, m);
    const rows = async () => (await sql<{ moment_id: string; path: string | null }[]>`
      select moment_id, path from sponsor_airing_frames where session_id = ${p.sid} order by moment_id`).map((r) => [r.moment_id, r.path]);
    expect(await rows(), "premise: four phone rows, three with a picture").toEqual(
      [[aired, pathOf(aired)], [unaired, pathOf(unaired)], [blank, null], [late, pathOf(late)]].sort((a, b) => (a[0]! < b[0]! ? -1 : 1)));
    for (const m of [aired, unaired, late]) expect(objectAt(pathOf(m)), `premise: ${m}'s object is stored`).toBeDefined();

    const atGrace = new Date(endedAt.getTime() + ORPHAN_FRAME_GRACE_MS);
    expect(await purgeOrphanFrames(atGrace, { orgIds: [p.orgId] }), "exactly the grace: nothing goes").toEqual({ orphans: 0, purged: 0, failed: 0 });
    expect(await rows()).toHaveLength(4);

    const past = new Date(atGrace.getTime() + 1);
    expect(await purgeOrphanFrames(past, { orgIds: [p.orgId] })).toEqual({ orphans: 3, purged: 2, failed: 0 });
    expect(await rows(), "the recorded showing's picture stays").toEqual([[aired, pathOf(aired)]]);
    expect(objectAt(pathOf(aired)), "and its object").toBeDefined();
    let gone = 0;
    for (const m of [unaired, late]) {
      expect(objectAt(pathOf(m)), `${m}'s object`).toBeUndefined();
      expect(await tombstoned(pathOf(m)), `${m}'s tombstone was drained`).toBe(0);
      gone++;
    }
    expect(gone).toBe(2);
    const removed = store.calls.filter((c) => c.op === "remove").flatMap((c) => c.paths).sort();
    expect(removed, "storage was asked to remove exactly the two pictured orphans").toEqual([pathOf(unaired), pathOf(late)].sort());

    expect(await purgeOrphanFrames(past, { orgIds: [p.orgId] }), "a second pass").toEqual({ orphans: 0, purged: 0, failed: 0 });
    expect(objectAt(pathOf(aired))).toBeDefined();
  });
});
