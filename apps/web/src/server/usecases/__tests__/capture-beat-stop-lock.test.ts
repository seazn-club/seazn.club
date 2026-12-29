// The organiser's Stop beside the phone's beat (staging, 2026-12-29: a Stop answered 503, "deadlock detected").
//
// The beat locks the code (a claim), then the pairing, then the session. The Stop locks the session and updates it more than once in
// its transaction, and Postgres checks every foreign key of a row again when the same transaction updates it a second time: a
// FOR KEY SHARE on the session's pairing and code. A beat that holds either one FOR UPDATE refuses that, and each waits for the other.
//
// Both sides run for real. The order is forced: a gate holds the session until the Stop, and then the beat, wait for it.
// single-sport (generic): the race is in the lock strength, not in any sport's scoring.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { CaptureBeat } from "@/server/api-v1/capture-schemas";
import { postBeat } from "../capture-phone";
import { stopSession } from "../stream-sessions";
import { captureRig, phoneId, type CaptureRig } from "./_capture-rig";
import { RIG_SUPABASE_URL, stubRealtime } from "./_capture-realtime";

const HAS_DB = !!process.env.DATABASE_URL;
const ENV = { RELAY_KEK: randomBytes(32).toString("hex"), AUTH_SECRET: "capture-beat-stop-lock-secret", NEXT_PUBLIC_SUPABASE_URL: RIG_SUPABASE_URL };
const saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
beforeAll(() => { Object.assign(process.env, ENV); });
afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const CONNECT_MS = 3000;

const beat = (r: CaptureRig, phone: string, sid: string, claim: "resume" | null) =>
  postBeat(r.code, r.tok, CaptureBeat.parse({
    code: r.code, slot: 0, phone, claim, device: null, sid, at: r.now().toISOString(), state: "publishing",
    cause: null, notReady: null, startFailed: null, stopped: null, mode: "operator", transport: "srt", bitrateKbps: null,
    delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null, appVersion: "capture-test/1",
  }), r.deps, r.now());

/** Wait until `count` backends wait behind `pid`, directly or behind another waiter. */
async function untilWaiting(pid: number, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const [w] = await sql<{ n: number }[]>`
      with recursive behind as (
        select a.pid from pg_stat_activity a where ${pid}::int = any(pg_blocking_pids(a.pid))
        union
        select a.pid from pg_stat_activity a join behind b on b.pid = any(pg_blocking_pids(a.pid)))
      select count(*)::int as n from behind`;
    if (w!.n >= count) return;
    if (Date.now() > deadline) throw new Error(`timed out: ${w!.n} of ${count} waiting behind the gate`);
    await new Promise((done) => setTimeout(done, 25));
  }
}

const why = (r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? String(r.reason) : "ok");

describe.skipIf(!HAS_DB)("the organiser's Stop beside the phone's beat", () => {
  it.each([
    ["a plain beat, which locks its pairing", null],
    ["a resume claim, which locks the code as well", "resume"],
  ] as const)("%s: both finish, and the stream is stopped", async (_name, claim) => {
    const r = await captureRig({ credits: 2 });
    r.deps.realtime = stubRealtime();
    const phone = phoneId("a");
    const sid = await r.start(phone);
    r.tick(CONNECT_MS);
    expect(await beat(r, phone, sid, null), "PREMISE: the stream is live").toMatchObject({ state: "live", sid });

    let both!: Promise<PromiseSettledResult<unknown>[]>;
    await sql.begin(async (gate) => {
      const [me] = await gate<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await gate`select id from fixture_stream_sessions where id = ${sid} for update`;
      const stop = stopSession(r.auth, r.fixtureId, sid, r.deps);
      both = Promise.allSettled([stop]);
      await untilWaiting(me!.pid, 1);
      both = Promise.allSettled([stop, beat(r, phone, sid, claim)]);
      await untilWaiting(me!.pid, 2);
    });
    expect((await both).map(why), "[Stop, beat]").toEqual(["ok", "ok"]);
    const [s] = await sql<{ state: string; end_reason: string | null }[]>`select state, end_reason from fixture_stream_sessions where id = ${sid}`;
    expect(s).toEqual({ state: "completed", end_reason: "stopped" });
  });
});
