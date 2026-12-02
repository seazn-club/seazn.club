// Per-sport overlay T7b (spec 2026-11-29 R27 / R53): the Score timing is not a stored choice any more — no organiser or club
// override exists, so the delay a session copies at its start is the SERVER'S, fixed per kind of session:
//   - a composed MATCH session copies `RELAY_OVERLAY_DELAY_DEFAULT_MS`;
//   - a composed COURT session copies `COURT_PHONE_OVERLAY_DELAY_MS` (that half is stream-auto-court.test.ts's: its rig starts
//     a court session);
//   - a passthrough session copies 0 — the camera has no compositor to delay.
// (This file held the club's timing chain `match ?? club ?? default` until T7b stopped reading both stores.)
//
// DB-backed, through the REAL start paths on FAKE drivers: the organiser's Go live (`createSession`), and the one start the
// phone operator's start and the automatic start share (`startBroadcast`, source phone — Stage A: their own start streams the
// camera, so a composed one is started with its mode stated, capture-court.test.ts's form). The expected numbers are imported
// from `server/relay/config.ts`, never typed here, so the C11 re-measure moves this test with the constant; the match and the
// court values DIFFER, so a swapped branch dies (TEST-STRATEGY: a case whose right answer differs from the wrong one's).
//
// The sequence per path: a composed start, then a passthrough start of the SAME fixture once the first has ended (a second
// call), and both sports on the DB rig (generic and cricket) — the delay reads no sport, so a sport that moved it is a defect.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { CaptureBeat } from "@/server/api-v1/capture-schemas";
import type { StreamMode } from "@/server/api-v1/schemas";
import { COURT_PHONE_OVERLAY_DELAY_MS, RELAY_OVERLAY_DELAY_DEFAULT_MS } from "@/server/relay/config";
import { postBeat } from "../capture-phone";
import { createSession, currentSession, sessionFactsForJob, startBroadcast } from "../stream-sessions";
import { captureRig, phoneId, type CaptureRig } from "./_capture-rig";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "OAUTH_BASE_URL", "NEXT_PUBLIC_BASE_URL", "STREAM_PLAYBACK_HOST", "STREAM_SRT_ENABLED", "RELAY_DRIVERS", "RELAY_IMAGE"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "stream-start-delay-test-secret";
  process.env.RELAY_IMAGE = "registry.fly.io/seazn-relay:start-delay-test";   // the deployment can run a composed session
}
beforeAll(baseEnv);
beforeEach(baseEnv);
afterAll(() => { for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const sessionsOf = (fx: string) => sql<{ id: string; mode: StreamMode; start_cause: string; overlay_delay_ms: number }[]>`
  select id, mode, start_cause, overlay_delay_ms from fixture_stream_sessions where fixture_id = ${fx} order by created_at, id`;

type StartPath = { name: string; start: (r: CaptureRig, mode: StreamMode) => Promise<string>; cause: string };

/** The phone operator's and the automatic start: `startBroadcast` on the phone's own pairing, the mode stated by the caller
 *  (Stage A makes the real ones state `passthrough`; the composed copy under test stays in the code). */
async function phoneStart(r: CaptureRig, phone: string, startCause: "operator" | "automatic", mode: StreamMode): Promise<string> {
  const [p] = await sql<{ id: string }[]>`select id from fixture_stream_pairings where phone = ${phone} and ended_at is null`;
  return (await startBroadcast(
    { userId: r.auth.userId!, orgId: r.auth.orgId, source: "phone", pairingId: p!.id }, r.fixtureId,
    { targetId: r.target.id, startCause, phone: "present", mode }, r.deps,
  )).sessionId;
}
function beatBody(r: CaptureRig, phone: string, over: Partial<CaptureBeat> = {}): CaptureBeat {
  return CaptureBeat.parse({
    code: r.code, slot: 0, phone, claim: null, device: null, sid: null, at: r.now().toISOString(), state: "paired",
    cause: null, notReady: null, startFailed: null, stopped: null, mode: "operator", transport: null, bitrateKbps: null,
    delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null,
    appVersion: "stream-start-delay-test/1", ...over,
  });
}
/** The fixture's phone, claimed through the real beat — what the phone's own start rides. */
async function claimed(r: CaptureRig): Promise<string> {
  const A = phoneId("a");
  await postBeat(r.code, r.tok, beatBody(r, A, { claim: "new" }), r.deps, r.now());
  return A;
}

const PATHS: StartPath[] = [
  {
    name: "the organiser's Go live", cause: "organiser",
    start: async (r, mode) => { await r.pair(phoneId("a")); return (await createSession(r.auth, r.fixtureId, { mode, targetId: r.target.id }, r.deps)).sessionId; },
  },
  { name: "the phone operator's start", cause: "operator", start: async (r, mode) => phoneStart(r, await claimed(r), "operator", mode) },
  { name: "the automatic start", cause: "automatic", start: async (r, mode) => phoneStart(r, await claimed(r), "automatic", mode) },
];

describe.skipIf(!HAS_DB)("a session copies the server's fixed delay for its kind, on every start path (R27)", () => {
  it("the match and the court defaults differ, so a swapped branch cannot pass (premise)", () => {
    expect(RELAY_OVERLAY_DELAY_DEFAULT_MS).not.toBe(COURT_PHONE_OVERLAY_DELAY_MS);
  });

  it("composed → RELAY_OVERLAY_DELAY_DEFAULT_MS, passthrough → 0, on the organiser's, the phone's and the automatic start, for both sports", async () => {
    let checked = 0;
    for (const path of PATHS) {
      for (const [mode, want] of [["composed", RELAY_OVERLAY_DELAY_DEFAULT_MS], ["passthrough", 0]] as const) {
        for (const sport of ["generic", "cricket"] as const) {
          const r = await captureRig({ sport, credits: 3, connectAfterMs: 10 * 60_000 });
          expect((await sql`select 1 from fixture_stream_settings where fixture_id = ${r.fixtureId}`).length, "premise: no settings row — nothing stored to read a delay from").toBe(0);
          const sid = await path.start(r, mode);
          const [s] = await sessionsOf(r.fixtureId);
          expect(s, `${path.name} × ${mode} × ${sport}`).toMatchObject({ id: sid, mode, start_cause: path.cause, overlay_delay_ms: want });
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity: paths × modes × sports").toBe(PATHS.length * 2 * 2);
  });

  it("the Machine's overlay page and the session read carry the same delay — the producer's value reaches both consumers", async () => {
    let checked = 0;
    for (const path of PATHS) {
      const r = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
      const sid = await path.start(r, "composed");
      const facts = await sessionFactsForJob(sid, r.runner.created[0]!.jobToken, r.deps);
      expect(facts.overlayDelayMs, `${path.name}: the job's field`).toBe(RELAY_OVERLAY_DELAY_DEFAULT_MS);
      const url = new URL(facts.overlayUrl!);
      expect(url.searchParams.getAll("delay"), `${path.name}: the overlay URL's delay=`).toEqual([String(RELAY_OVERLAY_DELAY_DEFAULT_MS)]);
      // The URL names the match's overlay page; the sport's design is chosen THERE (per-sport overlay T7).
      expect(url.pathname, `${path.name}: the match's overlay page`).toBe(`/overlay/fixtures/${r.fixtureId}`);
      // The wire still carries `themeId`, always null (the phone app's `overlay` reads it): there is no template to name.
      expect((await currentSession(r.auth, r.fixtureId, r.deps))?.overlay, `${path.name}: currentSession`).toEqual({ themeId: null, delayMs: RELAY_OVERLAY_DELAY_DEFAULT_MS });
      expect(facts.themeId, "relay-job.v1 keeps the field, null").toBeNull();
      checked++;
    }
    expect(checked).toBe(PATHS.length);
  });

  it("a camera session has no overlay on the read; a second start of the same fixture copies the same value (a second call, not a first-call accident)", async () => {
    const r = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
    await r.pair(phoneId("a"));
    const first = await createSession(r.auth, r.fixtureId, { mode: "composed", targetId: r.target.id }, r.deps);
    await sql`update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now() where id = ${first.sessionId}`;
    await r.pair(phoneId("b"));
    await createSession(r.auth, r.fixtureId, { mode: "passthrough", targetId: r.target.id }, r.deps);
    expect((await sessionsOf(r.fixtureId)).map((s) => [s.mode, s.overlay_delay_ms]), "first the composed copy, then the camera's 0").toEqual([
      ["composed", RELAY_OVERLAY_DELAY_DEFAULT_MS], ["passthrough", 0],
    ]);
    expect((await currentSession(r.auth, r.fixtureId, r.deps))?.overlay, "a camera session carries none").toBeNull();
    await r.pair(phoneId("c"));
    await sql`update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now() where fixture_id = ${r.fixtureId} and state <> 'completed'`;
    await createSession(r.auth, r.fixtureId, { mode: "composed", targetId: r.target.id }, r.deps);
    expect((await sessionsOf(r.fixtureId)).map((s) => s.overlay_delay_ms), "the third start copies the default again").toEqual([RELAY_OVERLAY_DELAY_DEFAULT_MS, 0, RELAY_OVERLAY_DELAY_DEFAULT_MS]);
  });
});
