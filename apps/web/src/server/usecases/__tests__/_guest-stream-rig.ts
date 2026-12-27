// The rig the guest streaming test files share (quick match streaming). NOT a test file (the _capture-rig.ts precedent).
//
// TAKING TURNS. Every quick match lives in ONE organisation, and that organisation may have three streams at once on the whole site
// (V608). Test files run side by side on one database, so without this a stream one file started takes a place from another file's,
// and its start answers `courts_at_once` for a reason no test controls. `takeGuestStreamTurn()` makes every test of every file that
// starts a guest stream wait for its own turn, and hands the next one an empty site. A new file that starts a guest stream calls it.
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect } from "vitest";
import { sql } from "@/lib/db";
import { parseCaptureQrV2 } from "@/lib/capture-qr";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { FakeIngest, FakeRecorder, FakeRunner } from "@/server/relay/fakes";
import { postBeat } from "../capture-phone";
import { ACTIVE_STATES, type SessionDeps } from "../stream-sessions";
import { phoneId } from "./_capture-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const TURN = "test:guest-streams";
/** Longer than any one test may run (30 s) times the files that take turns. */
const TURN_WAIT_MS = 240_000;
const ROOMY_STORAGE_MINUTES = 100_000_000;

/** End every guest stream still active, whoever left it: nobody else holds the turn, so it can only be a leftover. */
const endGuestStreams = () => sql`
  update fixture_stream_sessions set state = 'failed', ended_at = now()
   where org_id = ${QUICK_MATCH_SYSTEM_ORG_ID} and state in ${sql([...ACTIVE_STATES])}`;

/** Register the turn: call ONCE, at the top level of the test file. The lock is the connection's own, so a killed run gives it back. */
export function takeGuestStreamTurn(): void {
  if (!HAS_DB) return;
  let turn: ReturnType<typeof postgres>;
  beforeAll(() => { turn = postgres(process.env.DATABASE_URL!, { max: 1, idle_timeout: 0, max_lifetime: null }); });
  beforeEach(async () => {
    await turn`select pg_advisory_lock(hashtext(${TURN}))`;
    await endGuestStreams();
  }, TURN_WAIT_MS);
  afterEach(async () => {
    try {
      await endGuestStreams();
    } finally {
      await turn`select pg_advisory_unlock(hashtext(${TURN}))`;
    }
  });
  afterAll(() => turn.end());
}

const ENV = {
  SEAZN_HOSTED_LIVE: "true", SEAZN_VIDEO_ORIGINS: "seazn.club", RELAY_DRIVERS: "", STREAM_PLAYBACK_HOST: "",
  RELAY_IMAGE: "registry.fly.io/seazn-relay:guest-stream",
} as const;
/** What a guest stream needs of the deployment, put back after the file. RELAY_IMAGE is set, so a composed start is refused for being
 *  composed and never because this deployment could not run one. */
export function guestStreamEnv(): void {
  const keys = [...Object.keys(ENV), "RELAY_KEK", "AUTH_SECRET"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  beforeAll(() => {
    Object.assign(process.env, ENV, { RELAY_KEK: randomBytes(32).toString("hex") });
    process.env.AUTH_SECRET ??= "guest-stream-test-secret";
  });
  afterAll(() => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  });
}

/** The fake relay on its own clock. */
export function guestRelay(opts: { connectAfterMs?: number } = {}) {
  let now = Date.now();
  const recorder = new FakeRecorder();
  const ingest = new FakeIngest({ clock: () => now, connectAfterMs: opts.connectAfterMs ?? 3_000, recorder });
  ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
  const deps: SessionDeps = { drivers: { ingest, runner: new FakeRunner() }, now: () => new Date(now), appUrl: "http://app.test" };
  return { ingest, recorder, deps, tick: (ms: number) => { now += ms; } };
}
export type GuestRelay = ReturnType<typeof guestRelay>;

/** The phone that scanned the code the guest was shown: one real beat, read out of the code's own text. The first scan of a code claims
 *  the match for a new phone; a later one is that same phone, calling again. */
export async function phoneScans(text: string, o: { at: Date; battery?: number }): Promise<void> {
  const qr = parseCaptureQrV2(JSON.parse(text));
  if (!qr.ok) throw new Error(`the code shown is not a capture code: ${qr.reason}`);
  const [held] = await sql<{ phone: string }[]>`
    select p.phone from fixture_stream_pairings p join fixture_stream_codes c on c.id = p.code_id
     where c.code = ${qr.payload.code} and p.slot = 0 and p.ended_at is null`;
  const answer = await postBeat(qr.payload.code, qr.payload.tok, {
    code: qr.payload.code, slot: qr.payload.slot, phone: held?.phone ?? phoneId("guest"), claim: held ? null : "new", device: { model: "Pixel 8" },
    sid: null, at: o.at.toISOString(), state: "paired", cause: null, notReady: null, startFailed: null, stopped: null, mode: "operator",
    transport: null, bitrateKbps: null, delivery: "unknown", deliveredLagS: null, audioOk: null,
    battery: o.battery === undefined ? null : { percent: o.battery, charging: false, drainPctPerHour: null },
    thermal: null, dataUsedMB: null, appVersion: "guest-stream-rig",
  }, { ...guestRelay().deps, now: () => o.at }, o.at);
  expect(answer.state, "PREMISE: the phone holds the match").not.toMatch(/^(taken|replaced)$/);
}

/** The recording Cloudflare finished and the Seazn pass locked, under the stream's own camera input (a guest's stream is passthrough). */
export async function seedReplay(sessionId: string): Promise<string> {
  const [input] = await sql<{ id: string }[]>`select id from fixture_stream_inputs where session_id = ${sessionId} and role = 'camera'`;
  if (!input) throw new Error(`PREMISE: ${sessionId} has a camera input`);
  const videoId = `v-${sessionId}`;
  await sql`insert into seazn_locked_videos (cf_video_id, input_row_id, locked_at, ready_at) values (${videoId}, ${input.id}, now(), now())`;
  return videoId;
}

export const streamRow = async (sessionId: string) => (await sql<{
  state: string; started_at: Date | null; ended_at: Date | null; fixture_id: string | null; max_duration_minutes: number;
}[]>`select state, started_at, ended_at, fixture_id, max_duration_minutes from fixture_stream_sessions where id = ${sessionId}`)[0]!;
/** Every stream code and every stream of these matches: what a refused call must leave as it was. */
export async function streamRowsOf(fixtureIds: readonly string[]): Promise<{ codes: number; sessions: number }> {
  const [n] = await sql<{ codes: number; sessions: number }[]>`
    select (select count(*)::int from fixture_stream_codes where fixture_id in ${sql([...fixtureIds])}) as codes,
           (select count(*)::int from fixture_stream_sessions where fixture_id in ${sql([...fixtureIds])}) as sessions`;
  return n!;
}
export const matchesOf = async (competitionId: string): Promise<string[]> => (await sql<{ id: string }[]>`
  select f.id from fixtures f join divisions d on d.id = f.division_id
   where d.competition_id = ${competitionId} order by f.round_no, f.id`).map((r) => r.id);
