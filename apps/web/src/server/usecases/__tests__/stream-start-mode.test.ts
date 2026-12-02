// R2006 (owner ruling 2026-10-19, "Option C"): every start path streams the fixture's STORED mode — DB-backed, through
// the REAL settings writer (saveStreamSettings), the REAL claim and beat (postBeat), the phone's REAL start (postStart),
// the REAL automatic start (maybeAutoStart, fired by a beat) and the organiser's REAL Go live (createSession), all on
// FAKE drivers. "Composed available" is the deployment's own predicate (drivers.ts `composedUnavailable()`): RELAY_IMAGE
// set or unset, nothing mocked.
//
// Expected values come from the RULING, never from stream-codes.ts: "Score is the DEFAULT … 'Camera only' is a small
// secondary link … When composed is unavailable, Go live streams camera only … the organiser is never blocked."
//
// The sequence per path (TEST-STRATEGY: test the sequence): never chosen → Camera only → Add the score back, each a fresh
// fixture started once, plus the unavailable deployment with the score asked for. Two sports: the mode reads no sport.
//
// Stage A (plan Task 2, decision 21: no per-match choice; the phone draws the score) supersedes the ruling's "score is the
// default" for these two paths: whatever is stored and whatever the deployment can run, a server-side start streams the
// camera ("passthrough"). The organiser's own Go live still states its mode itself (the composed rows of the later suites).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { sql, type Tx } from "@/lib/db";
import { CaptureBeat } from "@/server/api-v1/capture-schemas";
import type { PutStreamSettings, StreamMode } from "@/server/api-v1/schemas";
import { RELAY_OVERLAY_DELAY_DEFAULT_MS } from "@/server/relay/config";
import { postBeat, postStart } from "../capture-phone";
import { markAutoStartBlocked, saveStreamSettings, startModeFor, streamPrefsOf, writeStreamMode } from "../stream-codes";
import { captureRig, phoneId, type CaptureRig } from "./_capture-rig";
import { startedDivisionWithFixture } from "./_rig";

const sentry = vi.hoisted(() => ({ captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: sentry.captureError }));

const HAS_DB = !!process.env.DATABASE_URL;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET", "OAUTH_BASE_URL", "NEXT_PUBLIC_BASE_URL", "STREAM_PLAYBACK_HOST", "STREAM_SRT_ENABLED", "RELAY_DRIVERS", "RELAY_IMAGE"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const KEK = randomBytes(32).toString("hex");
const IMAGE = "registry.fly.io/seazn-relay:start-mode-test";
function baseEnv() {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.RELAY_KEK = KEK;
  process.env.AUTH_SECRET = "stream-start-mode-test-secret";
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

/** The deployment can (or cannot) run a composed session: the compositor image is configured, or not. */
const deployment = (composedAvailable: boolean) => {
  if (composedAvailable) process.env.RELAY_IMAGE = IMAGE;
  else delete process.env.RELAY_IMAGE;
};

function beatBody(r: CaptureRig, phone: string, over: Partial<CaptureBeat> = {}): CaptureBeat {
  return CaptureBeat.parse({
    code: r.code, slot: 0, phone, claim: null, device: null, sid: null, at: r.now().toISOString(), state: "paired",
    cause: null, notReady: null, startFailed: null, stopped: null, mode: "operator", transport: null, bitrateKbps: null,
    delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null,
    appVersion: "stream-start-mode-test/1", ...over,
  });
}
const sessionsOf = (fx: string) => sql<{ id: string; mode: StreamMode; start_cause: string; overlay_delay_ms: number }[]>`
  select id, mode, start_cause, overlay_delay_ms from fixture_stream_sessions where fixture_id = ${fx} order by created_at, id`;

/** The organiser's preference writes, in order — each through the real PUT usecase. */
type Choice = { label: string; writes: PutStreamSettings[] };
const NEVER_CHOSEN: Choice = { label: "never chosen", writes: [] };
const CAMERA_ONLY: Choice = { label: "Camera only", writes: [{ streamMode: "passthrough" }] };
const SCORE_BACK: Choice = { label: "Camera only, then Add the score back", writes: [{ streamMode: "passthrough" }, { streamMode: "composed" }] };

/** The ruling's table: [the organiser's choice, the deployment can run composed, what the start streams]. Stage A
 *  (decision 21): the camera on every row — the stored choice and the deployment no longer move it. */
const TABLE: [Choice, boolean, StreamMode][] = [
  [NEVER_CHOSEN, true, "passthrough"],
  [CAMERA_ONLY, true, "passthrough"],
  [SCORE_BACK, true, "passthrough"],
  [SCORE_BACK, false, "passthrough"],
  [NEVER_CHOSEN, false, "passthrough"],
];

async function chosen(r: CaptureRig, c: Choice): Promise<void> {
  for (const body of c.writes) await saveStreamSettings(r.auth, r.fixtureId, body);
}

/** The phone operator's own start (cause operator): the current phone with the rig's destination picked. */
async function phoneStart(sport: "generic" | "cricket", c: Choice): Promise<{ r: CaptureRig; sid: string }> {
  const r = await captureRig({ sport, credits: 3 });
  const A = phoneId("a");
  await postBeat(r.code, r.tok, beatBody(r, A, { claim: "new" }), r.deps, r.now());
  await saveStreamSettings(r.auth, r.fixtureId, { targetId: r.target.id });
  await chosen(r, c);
  const { sid } = await postStart(r.code, r.tok, { phone: A }, r.deps, r.now());
  return { r, sid };
}

/** The automatic start (cause automatic): the switch on, the match in play, and the automatic phone's next beat. */
async function autoStart(sport: "generic" | "cricket", c: Choice): Promise<{ r: CaptureRig; sid: string }> {
  const r = await captureRig({ sport, credits: 3, connectAfterMs: 10 * 60_000 });
  const A = phoneId("a");
  await postBeat(r.code, r.tok, beatBody(r, A, { claim: "new" }), r.deps, r.now());
  await saveStreamSettings(r.auth, r.fixtureId, { autoStream: true });
  await chosen(r, c);
  await sql`update fixtures set status = 'in_play' where id = ${r.fixtureId}`;
  await postBeat(r.code, r.tok, beatBody(r, A, { mode: "automatic" }), r.deps, r.now());
  const [s] = await sessionsOf(r.fixtureId);
  expect(s, "the automatic start fired").toBeDefined();
  return { r, sid: s!.id };
}

describe.skipIf(!HAS_DB)("R2006: the phone's own start and the automatic start stream the fixture's stored mode", () => {
  const paths: [string, typeof phoneStart, string][] = [
    ["the phone operator's start", phoneStart, "operator"],
    ["the automatic start", autoStart, "automatic"],
  ];
  let checked = 0;
  for (const [pathName, run, cause] of paths) {
    for (const [choice, available, want] of TABLE) {
      it(`${pathName}: ${choice.label} × composed ${available ? "available" : "unavailable"} → ${want}`, async () => {
        deployment(available);
        const { r, sid } = await run("generic", choice);
        const [s] = await sessionsOf(r.fixtureId);
        // R27 (T7b): the delay is the server's alone: a camera session copies 0, a composed match session the config's default.
        const wantDelay = want === "composed" ? RELAY_OVERLAY_DELAY_DEFAULT_MS : 0;
        expect(s, "the start is never blocked").toMatchObject({ id: sid, mode: want, start_cause: cause, overlay_delay_ms: wantDelay });
        checked++;
      });
    }
  }
  it("another sport (cricket): the mode reads no sport — Camera only and the default both stream the camera (Stage A)", async () => {
    deployment(true);
    const cam = await phoneStart("cricket", CAMERA_ONLY);
    expect((await sessionsOf(cam.r.fixtureId))[0]!.mode).toBe("passthrough");
    const def = await autoStart("cricket", NEVER_CHOSEN);
    expect((await sessionsOf(def.r.fixtureId))[0]!.mode).toBe("passthrough");
    checked += 2;
  });
  it("anti-vacuity: every row of the ruling's table ran on both paths", () => {
    expect(checked).toBe(paths.length * TABLE.length + 2);
  });
});

describe.skipIf(!HAS_DB)("R2006: startModeFor — the one stored-mode reader the two server-side paths share", () => {
  it("a fixture with NO settings row: the camera, whether the deployment can run composed or not (Stage A)", async () => {
    const r = await captureRig();
    expect((await sql`select 1 from fixture_stream_settings where fixture_id = ${r.fixtureId}`).length, "PREMISE: no row").toBe(0);
    deployment(true);
    expect(startModeFor()).toBe("passthrough");
    deployment(false);
    expect(startModeFor()).toBe("passthrough");
  });

  it("startModeFor is passthrough for a seazn destination: the Seazn pre-pick with the score stored, on a deployment that can run composed", async () => {
    const r = await captureRig();
    const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${r.auth.orgId} and kind = 'seazn'`;
    expect(seazn, "PREMISE: the org's Seazn destination").toBeDefined();
    await sql`insert into fixture_stream_settings (fixture_id, org_id, target_id, target_chosen, stream_mode)
              values (${r.fixtureId}, ${r.auth.orgId}, ${seazn!.id}, true, 'composed')`;
    deployment(true);
    expect(startModeFor()).toBe("passthrough");
    // And a YouTube pick (the rig's own target), the score stored: the camera too.
    await sql`update fixture_stream_settings set target_id = ${r.target.id} where fixture_id = ${r.fixtureId}`;
    expect(startModeFor()).toBe("passthrough");
  });
});

describe.skipIf(!HAS_DB)("R2006: the panel reads — the stored preference (streamPrefsOf)", () => {
  it("streamPrefsOf: one row per listed fixture of THIS org, as stored; a fixture with no row, or another org's, is left out; no ids reads nothing", async () => {
    const a = await captureRig();
    const b = await captureRig();
    const savedA = await saveStreamSettings(a.auth, a.fixtureId, { streamMode: "passthrough" });
    const savedB = await saveStreamSettings(b.auth, b.fixtureId, { streamMode: "composed" });
    const { fixtureId: none } = await startedDivisionWithFixture(a.auth);
    const got = await streamPrefsOf(a.auth.orgId, [a.fixtureId, b.fixtureId, none]);
    // Each read carries its row's revision: the same number the row's last answer carried (PR #989 confirm N1).
    expect(typeof savedA.revision, "PREMISE: the answer carries a revision").toBe("number");
    expect(got).toEqual({ [a.fixtureId]: { streamMode: "passthrough", revision: savedA.revision } });
    expect(await streamPrefsOf(b.auth.orgId, [b.fixtureId])).toEqual({ [b.fixtureId]: { streamMode: "composed", revision: savedB.revision } });
    expect(await streamPrefsOf(a.auth.orgId, [])).toEqual({});
  });
});

describe.skipIf(!HAS_DB)("PR #989: the settings row's revision — a counter every writer bumps under the row lock (V466) — orders every read and answer", () => {
  const revisionOf = async (fixtureId: string): Promise<number | null> => {
    const [row] = await sql<{ revision: number }[]>`select revision::float8 as revision from fixture_stream_settings where fixture_id = ${fixtureId}`;
    return row?.revision ?? null;
  };

  it("EVERY writer through the settings route answers a strictly higher revision — the pick, the switch and the mode, an identical write included — and the page's read carries the latest", async () => {
    const r = await captureRig();
    // One body per writer saveStreamSettings drives, each twice (the identical second write is still a write).
    const bodies: { writer: string; body: PutStreamSettings }[] = [
      { writer: "writeAutoStream", body: { autoStream: true } },
      { writer: "writeAutoStream", body: { autoStream: true } },
      { writer: "writeStreamSettings (the pick)", body: { targetId: r.target.id } },
      { writer: "writeStreamSettings (the pick)", body: { targetId: r.target.id } },
      { writer: "writeStreamMode", body: { streamMode: "passthrough" } },
      { writer: "writeStreamMode", body: { streamMode: "passthrough" } },
      { writer: "writeStreamMode", body: { streamMode: null } },
    ];
    expect(await revisionOf(r.fixtureId), "the empty case first: no row, no revision").toBeNull();
    let prev = Number.NEGATIVE_INFINITY;
    const covered = new Set<string>();
    for (const { writer, body } of bodies) {
      const answer = await saveStreamSettings(r.auth, r.fixtureId, body);
      expect(typeof answer.revision, `${writer} ${JSON.stringify(body)}: a revision`).toBe("number");
      expect(answer.revision!, `${writer} ${JSON.stringify(body)} answers newer than the write before it`).toBeGreaterThan(prev);
      expect(await revisionOf(r.fixtureId), `${writer}: the answer is the row's revision`).toBe(answer.revision);
      prev = answer.revision!;
      covered.add(writer);
    }
    expect([...covered].sort(), "every writer the route drives was driven").toEqual(
      ["writeAutoStream", "writeStreamMode", "writeStreamSettings (the pick)"]);
    expect((await streamPrefsOf(r.auth.orgId, [r.fixtureId]))[r.fixtureId]).toEqual({
      streamMode: null, revision: prev,
    });
  });

  it("the A12 Stop stamp bumps the revision on its FIRST stamp only (a later Stop is a true no-op), and a row it creates starts above no row", async () => {
    const r = await captureRig();
    await markAutoStartBlocked(r.auth.orgId, r.fixtureId, new Date(), r.auth.userId);
    const created = await revisionOf(r.fixtureId);
    expect(created, "a row the Stop created has a revision").not.toBeNull();
    const before = (await saveStreamSettings(r.auth, r.fixtureId, { autoStream: true })).revision!;
    expect(before, "a later write lands above it").toBeGreaterThan(created!);
    const r2 = await captureRig();
    await saveStreamSettings(r2.auth, r2.fixtureId, { autoStream: true });
    const unstamped = (await revisionOf(r2.fixtureId))!;
    await markAutoStartBlocked(r2.auth.orgId, r2.fixtureId, new Date(), r2.auth.userId);
    const stamped = (await revisionOf(r2.fixtureId))!;
    expect(stamped, "the first Stop on an existing row bumps it").toBeGreaterThan(unstamped);
    await markAutoStartBlocked(r2.auth.orgId, r2.fixtureId, new Date(), r2.auth.userId);
    expect(await revisionOf(r2.fixtureId), "a second Stop writes nothing, so the revision stays").toBe(stamped);
  });

  // Two writers on ONE row, the second WAITING on the first's row lock: the waiter's bump is taken after the lock, so it
  // reads the holder's committed revision and lands above it. Swept over every preference writer (the mode; the timing writer went with T7b).
  /** Each preference writer, writing a value of its own — the holder's, then the waiter's (they differ, so both land). */
  const PREFERENCE_WRITERS: readonly {
    name: string;
    write: (tx: Tx, r: CaptureRig, turn: "holder" | "waiter") => Promise<void>;
  }[] = [
    { name: "writeStreamMode", write: (tx, r, turn) =>
      writeStreamMode(tx, { orgId: r.auth.orgId, fixtureId: r.fixtureId, streamMode: turn === "holder" ? "passthrough" : "composed", updatedBy: r.auth.userId }) },
  ];

  it("the lock sweep covers every preference writer (anti-vacuity: an empty table would run no case)", () => {
    expect(PREFERENCE_WRITERS.map((w) => w.name)).toEqual(["writeStreamMode"]);
  });

  it.each(PREFERENCE_WRITERS.map((w) => [w.name, w] as const))("%s: a write that WAITED on another's row lock reads above it (the bump is taken under the lock)", async (_name, w) => {
    const r = await captureRig();
    await saveStreamSettings(r.auth, r.fixtureId, { autoStream: false }); // the row exists: both writes take the update path
    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    let held!: () => void;
    const holding = new Promise<void>((res) => { held = res; });
    let holderRevision = 0;
    // The holder writes and keeps its transaction (and the row lock) open until released.
    const holder = sql.begin(async (tx) => {
      await w.write(tx, r, "holder");
      const [row] = await tx<{ revision: number }[]>`select revision::float8 as revision from fixture_stream_settings where fixture_id = ${r.fixtureId}`;
      holderRevision = row!.revision;
      held();
      await gate;
    });
    await holding;
    // The waiter, on its own connection: it names its backend so the test can SEE it wait on the lock.
    let waiterPid = 0;
    let waiterRevision = 0;
    let waiterStarted!: () => void;
    const started = new Promise<void>((res) => { waiterStarted = res; });
    const waiter = sql.begin(async (tx) => {
      const [me] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      waiterPid = me!.pid;
      waiterStarted();
      await w.write(tx, r, "waiter");
      const [row] = await tx<{ revision: number }[]>`select revision::float8 as revision from fixture_stream_settings where fixture_id = ${r.fixtureId}`;
      waiterRevision = row!.revision;
    });
    await started;
    let waited = false;
    for (let i = 0; i < 200 && !waited; i++) {
      const [a] = await sql<{ wait_event_type: string | null }[]>`select wait_event_type from pg_stat_activity where pid = ${waiterPid}`;
      waited = a?.wait_event_type === "Lock";
      if (!waited) await new Promise((res) => setTimeout(res, 10));
    }
    expect(waited, "PREMISE: the waiter blocked on the holder's row lock").toBe(true);
    release();
    await holder;
    await waiter;
    expect(waiterRevision, "the waiter's bump is taken after the lock: above the holder's").toBeGreaterThan(holderRevision);
    expect(await revisionOf(r.fixtureId), "and the row reads the waiter's").toBe(waiterRevision);
  });
});
