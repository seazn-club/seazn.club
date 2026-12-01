// Seazn-hosted video, Phase 4 Task 38 (V558): the club's default Score timing reaches the sessions a club starts.
// (Per-sport overlay T7 retired the Score STYLE half of this file with the template choice: a sport has one design, so there is
// no style to chain and nothing to copy. The delay is what is left to carry, and `0` is still a real value at every link.)
// DB-backed, through the REAL writer (`saveOrgStreamDefaults`, as the route calls it), the REAL settings writer
// (`saveStreamSettings`), and the REAL start paths — the organiser's Go live (`createSession`), and the stored-settings start the
// phone's own start and the automatic start share (`startBroadcast` with no body; Stage A: stated composed) — on FAKE drivers. The court's half is
// stream-auto-court.test.ts's (its rig starts a court session).
//
// The expectations are the OWNER's chain (ledger 454 / 504), typed here, never read from start.ts:
//   timing: the match's own, else the club's, else the default (3.1 s) — a match stream only; `0` is a real value at every link;
//   a session COPIES it at its start, so a change to the club's defaults (or a match's) never moves a running stream;
//   the club's defaults are the CLUB's: another org's session never reads them.
//
// Two sports on the DB rig (generic and cricket) where a sport matters; the chain over EVERY sport is
// lib/__tests__/stream-settings.test.ts's, run through `forEachSport`.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { effectiveDelayMs } from "@/lib/stream-settings";
import { CaptureBeat } from "@/server/api-v1/capture-schemas";
import type { StreamMode } from "@/server/api-v1/schemas";
import { RELAY_OVERLAY_DELAY_DEFAULT_MS, overlayDelayDefaultMs } from "@/server/relay/config";
import { postBeat } from "../capture-phone";
import { orgStreamDefaultsOf, saveOrgStreamDefaults } from "../org-stream-defaults";
import { saveStreamSettings } from "../stream-codes";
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
  process.env.AUTH_SECRET = "stream-club-timing-test-secret";
  process.env.RELAY_IMAGE = "registry.fly.io/seazn-relay:club-timing-test";   // the deployment can run a composed session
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

const MATCH_DEFAULT = RELAY_OVERLAY_DELAY_DEFAULT_MS;
const sessionsOf = (fx: string) => sql<{ id: string; mode: StreamMode; start_cause: string; overlay_delay_ms: number }[]>`
  select id, mode, start_cause, overlay_delay_ms from fixture_stream_sessions where fixture_id = ${fx} order by created_at, id`;

/** A composed Go live on a fresh rig, after the fixture's own settings and the club's are written in that order. */
async function goLive(
  sport: "generic" | "cricket",
  o: { club?: { overlayDelayMs?: number | null }; match?: { overlayDelayMs?: number | null } },
): Promise<{ r: CaptureRig; sid: string; session: Awaited<ReturnType<typeof sessionsOf>>[number] }> {
  const r = await captureRig({ sport, credits: 3, connectAfterMs: 10 * 60_000 });
  if (o.club) await saveOrgStreamDefaults(r.auth, r.auth.orgId, o.club);
  if (o.match) await saveStreamSettings(r.auth, r.fixtureId, o.match);
  await r.pair(phoneId("a"));
  const { sessionId } = await createSession(r.auth, r.fixtureId, { mode: "composed", targetId: r.target.id }, r.deps);
  const [session] = await sessionsOf(r.fixtureId);
  expect(session, "premise: one composed session").toMatchObject({ id: sessionId, mode: "composed" });
  return { r, sid: sessionId, session: session! };
}

describe.skipIf(!HAS_DB)("the Score TIMING chain on a match stream: match ?? club ?? default (0 is real at every link)", () => {
  it("every link, through the organiser's Go live with the body absent (the phone's and the automatic start send none)", async () => {
    expect(MATCH_DEFAULT, "premise: the default is not any value below").not.toBe(4500);
    const rows: { name: string; club: number | null | undefined; match: number | null | undefined; want: number }[] = [
      { name: "neither set: the default", club: undefined, match: undefined, want: MATCH_DEFAULT },
      { name: "the club's timing reaches a match with none of its own", club: 4500, match: undefined, want: 4500 },
      { name: "the match's own beats the club's", club: 4500, match: 2500, want: 2500 },
      { name: "the match's own 0 beats the club's (0 is a real override, not 'unset')", club: 4500, match: 0, want: 0 },
      { name: "the club's 0 is a real value (not 'unset' → the default)", club: 0, match: undefined, want: 0 },
      { name: "the match's override cleared (null) falls back to the CLUB's, not the default", club: 4500, match: null, want: 4500 },
      { name: "the club's cleared (null) falls back to the default", club: null, match: undefined, want: MATCH_DEFAULT },
    ];
    let checked = 0;
    for (const row of rows) {
      for (const sport of ["generic", "cricket"] as const) {
        const { r, sid } = await goLive(sport, {
          club: row.club === undefined ? undefined : { overlayDelayMs: row.club },
          match: row.match === undefined ? undefined : { overlayDelayMs: row.match },
        });
        const session = (await sessionsOf(r.fixtureId))[0]!;
        expect(session.overlay_delay_ms, `${sport}: ${row.name}`).toBe(row.want);
        // The panel's own rule (lib/stream-settings.ts) names the same number: the display and the session cannot disagree.
        expect(effectiveDelayMs({ match: row.match ?? null, club: row.club ?? null, court: false, matchDefaultMs: MATCH_DEFAULT, courtDefaultMs: overlayDelayDefaultMs(true) }), `${row.name}: the panel's rule`).toBe(row.want);
        // …and the Machine's overlay page delays by the same.
        const facts = await sessionFactsForJob(sid, r.runner.created[0]!.jobToken, r.deps);
        expect(new URL(facts.overlayUrl!).searchParams.getAll("delay"), `${sport}: ${row.name}: the job facts`).toEqual([String(row.want)]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: rows × sports").toBe(rows.length * 2);
  });

  it("each shape of the Go live body against a club 4.5 s and a stored 2.5 s: absent reads the stored, null the CLUB's (not the default), 0 a real 0, a number that number; passthrough keeps 0", async () => {
    const rows: { name: string; mode: "composed" | "passthrough"; body: number | null | undefined; want: number }[] = [
      { name: "absent: the match's stored timing", mode: "composed", body: undefined, want: 2500 },
      { name: "null: the club's timing, never the stored 2.5 s and never the default", mode: "composed", body: null, want: 4500 },
      { name: "0: a real 0", mode: "composed", body: 0, want: 0 },
      { name: "a number: that number", mode: "composed", body: 1200, want: 1200 },
      { name: "passthrough: no compositor to delay", mode: "passthrough", body: 1200, want: 0 },
    ];
    let checked = 0;
    for (const row of rows) {
      const r = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
      await saveOrgStreamDefaults(r.auth, r.auth.orgId, { overlayDelayMs: 4500 });
      await saveStreamSettings(r.auth, r.fixtureId, { overlayDelayMs: 2500 });
      await r.pair(phoneId("a"));
      await createSession(r.auth, r.fixtureId, { mode: row.mode, targetId: r.target.id, ...(row.body === undefined ? {} : { overlayDelayMs: row.body }) }, r.deps);
      expect((await sessionsOf(r.fixtureId))[0]!.overlay_delay_ms, row.name).toBe(row.want);
      checked++;
    }
    expect(checked).toBe(rows.length);
  });
});

describe.skipIf(!HAS_DB)("a session COPIES the club's timing at its start: a later change never moves a running stream; the next stream takes the new value", () => {
  it("club 4.5 s, a session started; the club moves to 0 s mid-session → the running session is unchanged (row, currentSession and job facts)", async () => {
    const { r, sid } = await goLive("generic", { club: { overlayDelayMs: 4500 } });
    // The wire still carries `themeId`, always null (the phone app's `overlay` reads it): there is no template to name.
    expect((await currentSession(r.auth, r.fixtureId, r.deps))?.overlay).toEqual({ themeId: null, delayMs: 4500 });
    const moved = await saveOrgStreamDefaults(r.auth, r.auth.orgId, { overlayDelayMs: 0 });
    expect(moved, "premise: the club's defaults moved").toMatchObject({ overlayDelayMs: 0 });
    expect((await currentSession(r.auth, r.fixtureId, r.deps))?.overlay, "the running session never moves").toEqual({ themeId: null, delayMs: 4500 });
    expect((await sessionsOf(r.fixtureId))[0], "the row").toMatchObject({ overlay_delay_ms: 4500 });
    const facts = await sessionFactsForJob(sid, r.runner.created[0]!.jobToken, r.deps);
    expect(new URL(facts.overlayUrl!).searchParams.getAll("delay")).toEqual(["4500"]);
    expect(facts.themeId, "relay-job.v1 keeps the field, null").toBeNull();
  });

  it("the same org's NEXT stream takes the new defaults (stop the first, start again on the same fixture)", async () => {
    const r = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
    await saveOrgStreamDefaults(r.auth, r.auth.orgId, { overlayDelayMs: 4500 });
    await r.pair(phoneId("a"));
    const first = await createSession(r.auth, r.fixtureId, { mode: "composed", targetId: r.target.id }, r.deps);
    await sql`update fixture_stream_sessions set state = 'completed', end_reason = 'stopped', ended_at = now() where id = ${first.sessionId}`;
    await saveOrgStreamDefaults(r.auth, r.auth.orgId, { overlayDelayMs: 0 });
    await r.pair(phoneId("b"));
    await createSession(r.auth, r.fixtureId, { mode: "composed", targetId: r.target.id }, r.deps);
    const rows = await sessionsOf(r.fixtureId);
    expect(rows.map((s) => s.overlay_delay_ms), "first the old default, then the new").toEqual([4500, 0]);
  });
});

describe.skipIf(!HAS_DB)("the club's defaults are the CLUB's: another org's session never reads them", () => {
  it("org A sets 4.5 s; org B's session on the same day carries the default; org B's own defaults reach B alone", async () => {
    const a = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
    const b = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
    expect(a.auth.orgId, "premise: two orgs").not.toBe(b.auth.orgId);
    await saveOrgStreamDefaults(a.auth, a.auth.orgId, { overlayDelayMs: 4500 });
    await b.pair(phoneId("b"));
    await createSession(b.auth, b.fixtureId, { mode: "composed", targetId: b.target.id }, b.deps);
    expect((await sessionsOf(b.fixtureId))[0], "B carries nothing of A's").toMatchObject({ overlay_delay_ms: MATCH_DEFAULT });
    await saveOrgStreamDefaults(b.auth, b.auth.orgId, { overlayDelayMs: 1000 });
    expect((await orgStreamDefaultsOf(a.auth.orgId)).overlayDelayMs, "…and B's save did not touch A's row").toBe(4500);
  });
});

describe.skipIf(!HAS_DB)("the phone's own start and the automatic start take the club's timing too (the stored-settings paths, no body)", () => {
  // Stage A (decision 21): the phone's own start and the automatic start stream the camera (`startModeFor`), and the delay is
  // copied for a COMPOSED session only. So the copy under test is started through the one start path those callers use
  // (`startBroadcast`, with no delay in the body: the stored settings), its mode stated — capture-court.test.ts's form.
  async function composedStart(r: CaptureRig, phone: string, startCause: "operator" | "automatic") {
    const [p] = await sql<{ id: string }[]>`select id from fixture_stream_pairings where phone = ${phone} and ended_at is null`;
    return startBroadcast(
      { userId: r.auth.userId!, orgId: r.auth.orgId, source: "phone", pairingId: p!.id }, r.fixtureId,
      { targetId: r.target.id, startCause, phone: "present", mode: "composed" }, r.deps,
    );
  }
  function beatBody(r: CaptureRig, phone: string, over: Partial<CaptureBeat> = {}): CaptureBeat {
    return CaptureBeat.parse({
      code: r.code, slot: 0, phone, claim: null, device: null, sid: null, at: r.now().toISOString(), state: "paired",
      cause: null, notReady: null, startFailed: null, stopped: null, mode: "operator", transport: null, bitrateKbps: null,
      delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null,
      appVersion: "stream-club-timing-test/1", ...over,
    });
  }
  it("the phone operator's start: club 4.5 s, the match sets nothing → the session copies it; with the match's own 2.5 s → 2.5 s", async () => {
    let checked = 0;
    for (const matchDelay of [undefined, 2500] as const) {
      const r = await captureRig({ credits: 3 });
      const A = phoneId("a");
      await postBeat(r.code, r.tok, beatBody(r, A, { claim: "new" }), r.deps, r.now());
      await saveStreamSettings(r.auth, r.fixtureId, { targetId: r.target.id, ...(matchDelay === undefined ? {} : { overlayDelayMs: matchDelay }) });
      await saveOrgStreamDefaults(r.auth, r.auth.orgId, { overlayDelayMs: 4500 });
      await composedStart(r, A, "operator");
      expect((await sessionsOf(r.fixtureId))[0], `match ${matchDelay}`).toMatchObject({ mode: "composed", start_cause: "operator", overlay_delay_ms: matchDelay ?? 4500 });
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("the automatic start: club 4.5 s → the session copies it", async () => {
    const r = await captureRig({ credits: 3, connectAfterMs: 10 * 60_000 });
    const A = phoneId("a");
    await postBeat(r.code, r.tok, beatBody(r, A, { claim: "new" }), r.deps, r.now());
    await saveStreamSettings(r.auth, r.fixtureId, { autoStream: true });
    await saveOrgStreamDefaults(r.auth, r.auth.orgId, { overlayDelayMs: 4500 });
    await sql`update fixtures set status = 'in_play' where id = ${r.fixtureId}`;
    await composedStart(r, A, "automatic");
    const [s] = await sessionsOf(r.fixtureId);
    expect(s, "the automatic start's session").toMatchObject({ mode: "composed", start_cause: "automatic", overlay_delay_ms: 4500 });
  });
});
