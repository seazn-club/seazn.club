// Quick match streaming, Task 1: the free trial's limits, inside the ONE start path (`startBroadcast`), so a guest's Go live
// (`createSession` as the system user) and the phone's own start (`postStart`) obey the same rules. Real Postgres, a real quick
// match (`createQuickMatchTree`), the fake relay on an injected clock.
//
// Expected values come from the design's limits table (docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §6),
// typed here: 60 minutes a stream, 3 streams a quick match, 1 at once in one quick match, 3 at once on the whole site, 300
// recording minutes left for clubs, 0 credits. A club's 180 minutes and 1 credit are the rules it had before. Never read from
// the module under test.
//
// Every quick match shares ONE organisation, so a stream left running by one test takes a place from the next, in this file or in
// another: every test takes its turn (_guest-stream-rig.ts), and `afterEach` ends whatever this file started, a club's too.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): the start path never reads a sport rule; every quick match here is badminton.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
const sent = vi.hoisted(() => vi.fn<(a: { event: string; properties?: Record<string, unknown> }) => Promise<void>>(async () => {}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: sent }));
/** The quick match's seven-day clock, which one test breaks. */
const clock = vi.hoisted(() => ({ broken: false }));
vi.mock("../quick-match-activity", async (orig) => {
  const real = await orig<typeof import("../quick-match-activity")>();
  return {
    ...real,
    touchQuickMatchActivityForFixture: async (...a: Parameters<typeof real.touchQuickMatchActivityForFixture>) => {
      if (clock.broken) throw new Error("the clock is down");
      return real.touchQuickMatchActivityForFixture(...a);
    },
  };
});

import { sql, statementTexts } from "@/lib/db";
import { flushDeferred } from "@/lib/deferred";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { systemAuth } from "@/lib/quick-match-auth";
import { DESTINATION_NOT_ALLOWED } from "@/lib/stream-destinations";
import type { AuthCtx } from "@/server/api-v1/auth";
import { log } from "@/server/logger";
import { FakeIngest, FakeRunner } from "@/server/relay/fakes";
import { pairPresentPhone, rigTarget, rigUser } from "@/server/relay/__tests__/_session-rig";
import { postStart } from "../capture-phone";
import { createQuickMatchTree, sealNewHomeToken } from "../quick-match-create";
import { hashVisitorKey, mintVisitorKey } from "../quick-match-tokens";
import { ensureStreamCode } from "../stream-codes";
import { creditBalance, ensureMonthlyStreamGrant, grantCredits } from "../stream-credits";
import {
  ACTIVE_STATES, type SessionDeps, createSession, currentSession, stopSession, storageReservations, tickSession,
} from "../stream-sessions";
import { trialUse } from "../stream-sessions/trial";
import { phoneId } from "./_capture-rig";
import { takeGuestStreamTurn } from "./_guest-stream-rig";
import { seedOrg, startedDivisionWithFixture } from "./_rig";

const HAS_DB = !!process.env.DATABASE_URL;
const SYSTEM_ORG = QUICK_MATCH_SYSTEM_ORG_ID;
const SEC = 1000;
const MIN = 60 * SEC;
const ROOMY_STORAGE_MINUTES = 100_000_000;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
let badminton: string;
let trialTarget: string;

beforeAll(async () => {
  process.env.RELAY_KEK = randomBytes(32).toString("hex");
  process.env.AUTH_SECRET ??= "stream-trial-test-secret";
  if (!HAS_DB) return;
  const [variant] = await sql<{ key: string }[]>`
    select key from sport_variants where sport_key = 'badminton' and is_system and org_id is null order by key limit 1`;
  if (!variant) throw new Error("no system badminton variant: run `npm run sync:sports` against this database");
  badminton = variant.key;
  const [seazn] = await sql<{ id: string }[]>`
    select id from org_stream_targets where org_id = ${SYSTEM_ORG} and kind = 'seazn' and archived_at is null`;
  if (!seazn) throw new Error("the quick match system org has no Seazn destination (V541)");
  trialTarget = seazn.id;
});
takeGuestStreamTurn();
beforeEach(() => {
  vi.stubEnv("SEAZN_HOSTED_LIVE", "true");
  vi.stubEnv("SEAZN_VIDEO_ORIGINS", "seazn.club");
});

/** Every session this file started, so none outlives its test. */
const started: string[] = [];
const retire = (ids: readonly string[]) => sql`
  update fixture_stream_sessions set state = 'failed', ended_at = now()
   where id in ${sql([...ids])} and state in ${sql([...ACTIVE_STATES])}`;
afterEach(async () => {
  vi.unstubAllEnvs();
  if (started.length > 0) await retire(started.splice(0));
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** The fake relay on its own clock. `connectAfterMs` past the ten warming minutes is a phone whose picture never arrives. */
function relay(opts: { connectAfterMs?: number } = {}) {
  let now = Date.now();
  const ingest = new FakeIngest({ clock: () => now, connectAfterMs: opts.connectAfterMs ?? 3 * SEC });
  ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
  const deps: SessionDeps = { drivers: { ingest, runner: new FakeRunner() }, now: () => new Date(now), appUrl: "http://app.test" };
  return { ingest, deps, tick: (ms: number) => { now += ms; } };
}
type Relay = ReturnType<typeof relay>;

/** A real quick match, four sides in a league: six matches. */
async function quickMatch(): Promise<{ competitionId: string; matches: string[] }> {
  const made = await createQuickMatchTree(
    {
      name: `Trial ${randomUUID().slice(0, 8)}`, sport_key: "badminton", variant_key: badminton, format: "league",
      sides: ["Ravi & Sam", "Priya & Tom", "Lee & Ana", "Jo & Max"], plays: 1, email: null, locale: "en",
    },
    "pair",
    { visitorHash: hashVisitorKey(mintVisitorKey()), home: sealNewHomeToken() },
  );
  const rows = await sql<{ id: string; competition_id: string }[]>`
    select f.id, d.competition_id from fixtures f join divisions d on d.id = f.division_id
      join quick_matches q on q.competition_id = d.competition_id
     where q.id = ${made.id} order by f.round_no, f.id`;
  expect(rows.length, "PREMISE: a league of four has six matches").toBe(6);
  return { competitionId: rows[0]!.competition_id, matches: rows.map((r) => r.id) };
}

/** The guest's Go live as Task 2 will call it: a present phone, then `createSession` as the system user. */
async function goLive(r: Relay, fixtureId: string, opts: { auth?: AuthCtx; targetId?: string } = {}): Promise<string> {
  await pairPresentPhone(fixtureId, { at: r.deps.now() });
  const { sessionId } = await createSession(
    opts.auth ?? systemAuth(), fixtureId, { mode: "passthrough", targetId: opts.targetId ?? trialTarget }, r.deps);
  started.push(sessionId);
  return sessionId;
}
const row = async (sid: string) => (await sql<{
  state: string; started_at: Date | null; end_reason: string | null; max_duration_minutes: number; credit_cost: number;
}[]>`select state, started_at, end_reason, max_duration_minutes, credit_cost from fixture_stream_sessions where id = ${sid}`)[0]!;
/** The phone's picture arrives: warming to live. */
async function pictureArrives(r: Relay, sid: string) {
  r.tick(4 * SEC);
  await tickSession(sid, r.deps, "sweep");
  expect(await row(sid), "PREMISE: the stream is live").toMatchObject({ state: "live", started_at: expect.anything() });
}
async function stop(r: Relay, fixtureId: string, sid: string) {
  await stopSession(systemAuth(), fixtureId, sid, r.deps);
  for (let i = 0; i < 3 && (await row(sid)).state !== "completed"; i++) await currentSession(systemAuth(), fixtureId, r.deps);
  expect((await row(sid)).state, "PREMISE: the stream ended").toBe("completed");
}
/** One whole stream on a match: Go live, a picture, Stop. */
async function streamOnce(r: Relay, fixtureId: string) {
  const sid = await goLive(r, fixtureId);
  await pictureArrives(r, sid);
  await stop(r, fixtureId, sid);
}
const refusalOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const sessionsOn = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixture_stream_sessions where fixture_id = ${fixtureId}`)[0]!.n;

/** A club with one started match, a phone, and its own Seazn destination. */
async function club() {
  const seeded = await seedOrg();
  const auth = { ...seeded.auth, userId: await rigUser() };
  const { fixtureId } = await startedDivisionWithFixture(auth);
  await grantCredits({ orgId: auth.orgId, delta: 2, createdBy: await rigUser(), note: "trial test club", idempotencyKey: randomUUID() });
  const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${auth.orgId} and kind = 'seazn'`;
  return { auth, fixtureId, targetId: seazn!.id };
}

describe.skipIf(!HAS_DB)("the free trial — length and price", () => {
  it("a trial start runs 60 minutes and costs no credit", async () => {
    const r = relay();
    const qm = await quickMatch();
    await ensureMonthlyStreamGrant(SYSTEM_ORG);   // the first start of a month would grant it, and move the balance for that reason
    const balanceBefore = await creditBalance(sql, SYSTEM_ORG);
    const sid = await goLive(r, qm.matches[0]!);
    await pictureArrives(r, sid);
    expect(await row(sid)).toMatchObject({ max_duration_minutes: 60, credit_cost: 0 });
    expect(await creditBalance(sql, SYSTEM_ORG), "going live took no credit").toBe(balanceBefore);
    // The hour is the session's own: live a minute before it, ending a minute after it.
    r.tick(58 * MIN);
    await tickSession(sid, r.deps, "sweep");
    expect((await row(sid)).state, "still live inside the hour").toBe("live");
    r.tick(3 * MIN);
    await tickSession(sid, r.deps, "sweep");
    expect((await row(sid)).end_reason, "the hour is up").toBe("max_duration");
  });

  it("a club's start still runs 180 minutes and costs one credit", async () => {
    const r = relay();
    const c = await club();
    await ensureMonthlyStreamGrant(c.auth.orgId);
    const balanceBefore = await creditBalance(sql, c.auth.orgId);
    const sid = await goLive(r, c.fixtureId, c);
    await pictureArrives(r, sid);
    expect(await row(sid)).toMatchObject({ max_duration_minutes: 180, credit_cost: 1 });
    expect(await creditBalance(sql, c.auth.orgId)).toBe(balanceBefore - 1);
  });

  it("the phone's own start obeys the trial too: 60 minutes, no credit, busy then used up, each in the phone's own words", async () => {
    const r = relay();
    const qm = await quickMatch();
    const [m1, m2] = qm.matches as [string, string];
    const phoneStart = async (fixtureId: string) => {
      const { qr } = await ensureStreamCode(systemAuth(), fixtureId);
      const { phone } = await pairPresentPhone(fixtureId, { phone: phoneId("trial"), at: r.deps.now() });
      const { sid } = await postStart(qr.code, qr.tok, { phone }, r.deps, r.deps.now());
      started.push(sid);
      return sid;
    };
    const sid = await phoneStart(m1);
    expect(await row(sid)).toMatchObject({ max_duration_minutes: 60, credit_cost: 0 });
    expect(await refusalOf(phoneStart(m2)), "another match is on air: try again").toMatchObject({ status: 503, code: "unavailable" });
    await pictureArrives(r, sid);
    await stop(r, m1, sid);
    await streamOnce(r, m1);
    await streamOnce(r, m2);
    expect(await refusalOf(phoneStart(m1)), "all three are used").toMatchObject({ status: 402, code: "no_credit" });
  });
});

describe.skipIf(!HAS_DB)("the free trial — a quick match never expires while it streams", () => {
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const expiresAt = async (competitionId: string) =>
    (await sql<{ expires_at: Date }[]>`select expires_at from quick_matches where competition_id = ${competitionId}`)[0]!.expires_at.getTime();
  /** An unsaved quick match with an hour to live. */
  async function nearlyExpired(r: Relay) {
    const qm = await quickMatch();
    const soon = new Date(r.deps.now().getTime() + HOUR);
    await sql`update quick_matches set expires_at = ${soon} where competition_id = ${qm.competitionId}`;
    return { ...qm, soon: soon.getTime() };
  }
  /** The phone's own start: no guest and no page has a part in it. */
  async function phoneStart(r: Relay, fixtureId: string): Promise<string> {
    const { qr } = await ensureStreamCode(systemAuth(), fixtureId);
    const { phone } = await pairPresentPhone(fixtureId, { phone: phoneId("trial"), at: r.deps.now() });
    const { sid } = await postStart(qr.code, qr.tok, { phone }, r.deps, r.deps.now());
    started.push(sid);
    return sid;
  }

  it("the phone's own start gives it seven more days, as the guest's does; a refused start gives none", async () => {
    const r = relay();
    const byPhone = await nearlyExpired(r);
    await phoneStart(r, byPhone.matches[0]!);
    expect(await expiresAt(byPhone.competitionId) - r.deps.now().getTime(), "from the phone").toBe(7 * DAY);
    const byGuest = await nearlyExpired(r);
    await goLive(r, byGuest.matches[0]!);
    expect(await expiresAt(byGuest.competitionId) - r.deps.now().getTime(), "from the page").toBe(7 * DAY);

    const { soon } = byPhone;
    await sql`update quick_matches set expires_at = ${new Date(soon)} where competition_id = ${byPhone.competitionId}`;
    expect(await refusalOf(phoneStart(r, byPhone.matches[1]!)), "PREMISE: another match is on air").toMatchObject({ status: 503 });
    expect(await expiresAt(byPhone.competitionId), "nothing started").toBe(soon);
  });

  it("a club's start asks nothing of any quick match", async () => {
    const r = relay();
    const c = await club();
    const qm = await quickMatch();
    const asked = () => statementTexts().filter((t) => /\bquick_matches\b/.test(t)).length;
    const before = asked();
    await goLive(r, c.fixtureId, c);
    expect(asked() - before, "a club's").toBe(0);
    await goLive(r, qm.matches[0]!);
    expect(asked() - before, "a quick match's own start does").toBeGreaterThan(0);
  });

  it("a clock that fails is logged, and the stream that started stays started", async () => {
    const r = relay();
    const qm = await nearlyExpired(r);
    const logged = vi.spyOn(log, "error");
    clock.broken = true;
    try {
      const sid = await phoneStart(r, qm.matches[0]!);
      expect(await row(sid)).toMatchObject({ state: "warming" });
      expect(await expiresAt(qm.competitionId), "PREMISE: the clock did fail").toBe(qm.soon);
      expect(logged.mock.calls.filter(([o]) => (o as { sid?: string }).sid === sid), "one line, naming the stream").toHaveLength(1);
    } finally {
      clock.broken = false;
      logged.mockRestore();
    }
  });
});

describe.skipIf(!HAS_DB)("the free trial — the read before a waiting stream is ended", () => {
  it("shares the poll's one read a window for a quick match, whose end waits for the next; a club's stream is read and ended at once, as before", async () => {
    const r = relay({ connectAfterMs: 24 * 60 * MIN });   // no picture, ever
    const c = await club();
    const qm = await quickMatch();
    const guest = { sid: await goLive(r, qm.matches[0]!), fixtureId: qm.matches[0]! };
    const clubs = { sid: await goLive(r, c.fixtureId, c), fixtureId: c.fixtureId };
    const asked = vi.spyOn(r.ingest, "inputStatus");
    const readsBy = async (s: typeof guest) => {
      const before = asked.mock.calls.length;
      await tickSession(s.sid, r.deps, "poll");
      return asked.mock.calls.length - before;
    };
    const lastLook = async (s: typeof guest) => {
      await pairPresentPhone(s.fixtureId, { at: r.deps.now() });
      expect(await readsBy(s), "a second before the end: the poll's own read").toBe(1);
      expect((await row(s.sid)).state).toBe("warming");
    };
    r.tick(5 * MIN - SEC);
    await lastLook(guest);
    r.tick(2 * SEC);   // a quick match's five minutes are up, and the poll's window is still open
    expect(await readsBy(guest), "a quick match's end does not read for itself").toBe(0);
    expect((await row(guest.sid)).state, "not judged on a read nobody made").toBe("warming");
    r.tick(3 * SEC);
    expect(await readsBy(guest), "the next window").toBe(1);
    expect((await row(guest.sid)).state).toBe("failed");
    r.tick(5 * MIN - 5 * SEC);   // a second before a club's ten
    await lastLook(clubs);
    r.tick(2 * SEC);
    expect(await readsBy(clubs), "a club's end reads for itself").toBe(1);
    expect((await row(clubs.sid)).state).toBe("failed");
  });
});

describe.skipIf(!HAS_DB)("the free trial — a minute after the result", () => {
  /** The match was decided `ago` before the relay's clock. */
  const decided = async (r: Relay, fixtureId: string, ago: number) => {
    await sql`update fixtures set status = 'decided' where id = ${fixtureId}`;
    await sql`update fixtures set finished_at = ${new Date(r.deps.now().getTime() - ago)} where id = ${fixtureId}`;
  };

  it("a quick match's stream ends one minute after the result; a club's is still on air then", async () => {
    const r = relay();
    const c = await club();
    const qm = await quickMatch();
    const guest = await goLive(r, qm.matches[0]!);
    const clubs = await goLive(r, c.fixtureId, c);
    for (const sid of [guest, clubs]) await pictureArrives(r, sid);
    r.tick(10 * MIN);
    for (const f of [qm.matches[0]!, c.fixtureId]) await pairPresentPhone(f, { at: r.deps.now() });
    await decided(r, qm.matches[0]!, 59 * SEC);
    await decided(r, c.fixtureId, 59 * SEC);
    for (const sid of [guest, clubs]) await tickSession(sid, r.deps, "beat");
    expect((await row(guest)).state, "59 seconds after").toBe("live");
    r.tick(SEC);
    for (const sid of [guest, clubs]) await tickSession(sid, r.deps, "beat");
    expect(await row(guest), "60 seconds after").toMatchObject({ state: "completed", end_reason: "auto_stopped" });
    expect((await row(clubs)).state, "a club's rule is its own").toBe("live");
  });
});

describe.skipIf(!HAS_DB)("quick_match_streamed", () => {
  it("one event a stream that goes live, numbered; none while it starts, none for a club's", async () => {
    const r = relay();
    const c = await club();
    const qm = await quickMatch();
    const [m] = await sql<{ id: string }[]>`select id from quick_matches where competition_id = ${qm.competitionId}`;
    const streamed = async () => {
      await flushDeferred();
      return sent.mock.calls.map(([a]) => a).filter((a) => a.event === "quick_match_streamed").map((a) => a.properties);
    };
    sent.mockClear();
    const first = await goLive(r, qm.matches[0]!);
    expect(await streamed(), "still starting").toEqual([]);
    await pictureArrives(r, first);
    await tickSession(first, r.deps, "sweep");
    const one = { quick_match_id: m!.id, sport_key: "badminton", stream_number: 1 };
    expect(await streamed()).toEqual([one]);
    await stop(r, qm.matches[0]!, first);
    await pictureArrives(r, await goLive(r, qm.matches[1]!));
    await pictureArrives(r, await goLive(r, c.fixtureId, c));
    expect(await streamed()).toEqual([one, { ...one, stream_number: 2 }]);
  });
});

describe.skipIf(!HAS_DB)("the free trial — three streams, one at a time", () => {
  it("the fourth stream is refused trial_used; stopping and starting the same match again counts again", async () => {
    const r = relay();
    const qm = await quickMatch();
    const [m1, m2] = qm.matches as [string, string];
    expect(await trialUse(sql, qm.competitionId), "the empty case: nothing used").toEqual({ used: 0, active: null });
    await streamOnce(r, m1);
    await streamOnce(r, m1);
    await streamOnce(r, m2);
    expect(await trialUse(sql, qm.competitionId)).toEqual({ used: 3, active: null });
    const before = [await sessionsOn(m1), await sessionsOn(m2)];
    for (const m of [m1, m2]) expect(await refusalOf(goLive(r, m)), "refused").toMatchObject({ status: 409, code: "trial_used" });
    expect([await sessionsOn(m1), await sessionsOn(m2)], "a refused start writes no session").toEqual(before);
    // Another quick match has its own three.
    const other = await quickMatch();
    expect(await row(await goLive(r, other.matches[0]!))).toMatchObject({ max_duration_minutes: 60 });
  });

  it("a stream that never went live does not count: it holds a place while it starts, and gives it back", async () => {
    const r = relay();
    const noPicture = relay({ connectAfterMs: 24 * 60 * MIN });
    const qm = await quickMatch();
    const [m1, m2] = qm.matches as [string, string];
    await streamOnce(r, m1);
    await streamOnce(r, m1);
    const dead = await goLive(noPicture, m2);
    expect(await trialUse(sql, qm.competitionId), "starting: it holds the last place").toEqual({ used: 3, active: { sessionId: dead, fixtureId: m2 } });
    noPicture.tick(11 * MIN);   // past the ten warming minutes
    await tickSession(dead, noPicture.deps, "sweep");
    expect(await row(dead), "PREMISE: it failed without a picture").toMatchObject({ state: "failed", started_at: null });
    expect(await trialUse(sql, qm.competitionId), "the place is back").toEqual({ used: 2, active: null });
    await streamOnce(r, m2);
    expect(await refusalOf(goLive(r, m2))).toMatchObject({ status: 409, code: "trial_used" });
  });

  it("a stream whose match was deleted still counts", async () => {
    const r = relay();
    const qm = await quickMatch();
    const [m1] = qm.matches as [string];
    await streamOnce(r, m1);
    await sql`delete from fixtures where id = ${m1}`;
    expect(await trialUse(sql, qm.competitionId)).toEqual({ used: 1, active: null });
  });

  it("two starts at once on the last stream: one session, one trial_used", async () => {
    const r = relay();
    const qm = await quickMatch();
    const [m1, m2] = qm.matches as [string, string];
    await streamOnce(r, m1);
    await streamOnce(r, m1);
    for (const m of [m1, m2]) await pairPresentPhone(m, { at: r.deps.now() });
    const settled = await Promise.allSettled([m1, m2].map((m) =>
      createSession(systemAuth(), m, { mode: "passthrough", targetId: trialTarget }, r.deps)));
    const won = settled.flatMap((s) => (s.status === "fulfilled" ? [s.value.sessionId] : []));
    started.push(...won);
    const lost = settled.flatMap((s) => (s.status === "rejected" ? [s.reason as unknown] : []));
    expect(won, "one start took it").toHaveLength(1);
    expect(lost).toHaveLength(1);
    expect(lost[0]).toMatchObject({ status: 409, code: "trial_used" });
    expect(await trialUse(sql, qm.competitionId)).toMatchObject({ used: 3, active: { sessionId: won[0] } });
  });

  it("a second match of the same quick match is refused trial_busy; the streaming match itself still answers active_session, on its last stream too", async () => {
    const r = relay();
    const qm = await quickMatch();
    const [m1, m2] = qm.matches as [string, string];
    const first = await goLive(r, m1);
    expect(await refusalOf(goLive(r, m2))).toMatchObject({ status: 409, code: "trial_busy" });
    expect(await refusalOf(goLive(r, m1))).toMatchObject({ status: 409, code: "active_session", extra: { sessionId: first } });
    await pictureArrives(r, first);
    await stop(r, m1, first);
    await streamOnce(r, m2);
    const last = await goLive(r, m1);
    await pictureArrives(r, last);
    expect(await refusalOf(goLive(r, m1)), "three are used, and this match is the one on air").toMatchObject({ code: "active_session", extra: { sessionId: last } });
    expect(await refusalOf(goLive(r, m2)), "three are used: none left for another match").toMatchObject({ code: "trial_used" });
  });
});

describe.skipIf(!HAS_DB)("the free trial — what it leaves for clubs", () => {
  /** Tries before a pool that never settles is a red: other files share this database, and the pool is the whole database's. */
  const POOL_TRIES = 5;
  /** Start with exactly `headroom` recording minutes free. The limit is set from what is reserved a few statements before the
   *  admission reads it, and the attempt counts only when the admission's own snapshot recorded that headroom. */
  async function startWithHeadroom(r: Relay, headroom: number, start: () => Promise<string>): Promise<{ sessionId: string | null; refusal: unknown }> {
    const roomy = r.ingest.storageUsage;
    r.ingest.storageUsage = async () => {
      const reserved = (await storageReservations(sql, r.deps.now())).reduce((n, x) => n + x.minutes, 0);
      return { totalStorageMinutes: 0, totalStorageMinutesLimit: reserved + headroom, videoCount: 0 };
    };
    const read: number[] = [];
    try {
      for (let i = 0; i < POOL_TRIES; i++) {
        r.tick(SEC);   // each attempt's snapshot is found by its own instant
        const outcome = await start().then((sessionId) => ({ sessionId, refusal: null as unknown }), (refusal: unknown) => ({ sessionId: null, refusal }));
        const snaps = await sql<{ headroom: number }[]>`
          select headroom_minutes as headroom from stream_storage_snapshots where source = 'admission' and taken_at = ${r.deps.now()}`;
        if (snaps.length !== 1) throw outcome.refusal ?? new Error(`expected one admission snapshot, found ${snaps.length}`);
        read.push(snaps[0]!.headroom);
        if (snaps[0]!.headroom === headroom) return outcome;
        // A try that did not count leaves nothing behind for a test to count.
        if (outcome.sessionId) {
          await retire([outcome.sessionId]);
          await sql`delete from fixture_stream_sessions where id = ${outcome.sessionId}`;
        }
      }
    } finally {
      r.ingest.storageUsage = roomy;
    }
    throw new Error(`the pool never settled at ${headroom} minutes: read ${read.join(", ")}`);
  }

  it("a start that would leave under 300 minutes is storage_exhausted; a club's is admitted", async () => {
    const r = relay();
    const qm = await quickMatch();
    const c = await club();
    // A passthrough start holds 30 minutes, so 330 free is the least that leaves a club its 300.
    const refused = await startWithHeadroom(r, 329, () => goLive(r, qm.matches[0]!));
    expect(refused.refusal, "329 free would leave 299; the figure reported is the measured one").toMatchObject({ status: 503, code: "storage_exhausted", extra: { headroomMinutes: 329 } });
    expect(await sessionsOn(qm.matches[0]!)).toBe(0);
    const clubs = await startWithHeadroom(r, 329, () => goLive(r, c.fixtureId, c));
    expect(clubs, "the reserve is the clubs' own").toMatchObject({ sessionId: expect.any(String), refusal: null });
    const admitted = await startWithHeadroom(r, 330, () => goLive(r, qm.matches[0]!));
    expect(admitted, "330 free leaves exactly 300").toMatchObject({ sessionId: expect.any(String), refusal: null });
  });

  it("the fourth guest stream on the site is courts_at_once, and it uses up nothing", async () => {
    const r = relay();
    const [limit] = await sql<{ int_value: number | null }[]>`
      select int_value from org_entitlement_overrides where org_id = ${SYSTEM_ORG} and feature_key = 'streaming.courts_at_once.max'`;
    expect(limit?.int_value, "the migration's row holds the design's three").toBe(3);
    const matches = [];
    for (let i = 0; i < 4; i++) matches.push(await quickMatch());
    const running: string[] = [];
    for (const qm of matches.slice(0, 3)) running.push(await goLive(r, qm.matches[0]!));
    expect(running, "three quick matches stream at once").toHaveLength(3);
    const last = matches[3]!;
    expect(await refusalOf(goLive(r, last.matches[0]!))).toMatchObject({ status: 402, code: "courts_at_once", extra: { limit: 3 } });
    expect(await trialUse(sql, last.competitionId), "a full site takes no stream from the quick match").toEqual({ used: 0, active: null });
    await pictureArrives(r, running[0]!);
    await stop(r, matches[0]!.matches[0]!, running[0]!);
    expect(await row(await goLive(r, last.matches[0]!)), "one ended: the fourth starts").toMatchObject({ max_duration_minutes: 60 });
  });

  it("a trial destination that is not Seazn is refused before the relay is asked anything", async () => {
    const r = relay();
    const qm = await quickMatch();
    const targetId = await rigTarget(SYSTEM_ORG, `Trial ${randomUUID().slice(0, 8)}`, "youtube");
    const asked = vi.spyOn(r.ingest, "storageUsage");
    try {
      expect(await refusalOf(goLive(r, qm.matches[0]!, { targetId }))).toMatchObject({ status: 422, code: DESTINATION_NOT_ALLOWED });
      expect(asked).not.toHaveBeenCalled();
      expect(await sessionsOn(qm.matches[0]!)).toBe(0);
    } finally {
      await sql`update org_stream_targets set archived_at = now() where id = ${targetId}`;
    }
  });

  it("a trial start that is not the phone's own picture is refused before anything is made: a composed one runs a paid server", async () => {
    vi.stubEnv("RELAY_IMAGE", "registry.fly.io/seazn-relay:trial");   // the deployment could run one: the refusal is the trial's own
    const r = relay();
    const qm = await quickMatch();
    await pairPresentPhone(qm.matches[0]!, { at: r.deps.now() });
    const asked = vi.spyOn(r.ingest, "storageUsage");
    const composed = createSession(systemAuth(), qm.matches[0]!, { mode: "composed", targetId: trialTarget }, r.deps);
    expect(await refusalOf(composed)).toMatchObject({ status: 503, code: "composed_unavailable", message: expect.stringMatching(/quick match/) });
    expect(asked, "nothing asked of the relay").not.toHaveBeenCalled();
    expect((r.deps.drivers.runner as FakeRunner).created, "no server").toEqual([]);
    expect(await sessionsOn(qm.matches[0]!), "no session").toBe(0);
    expect(await row(await goLive(r, qm.matches[0]!)), "the phone's own picture starts").toMatchObject({ max_duration_minutes: 60 });
  });
});
