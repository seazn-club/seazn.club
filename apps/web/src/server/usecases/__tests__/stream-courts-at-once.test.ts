// Courts streaming at once (plan limits PR 4, task D2; design 2026-12-06 §6): an organisation streams at most its plan's number of
// courts at the same time — Community 1, Pro 4, a competition with a live Event Pass 8. Phone and Seazn-hosted sessions count, free
// ones included; OBS starts no session, so there is nothing of it to count (the design's own reason: "Seazn starts no session for it").
// The limit is per ORGANISATION: two organisations on one bill each have their own.
//
// Every start goes through a REAL producer: the organiser's Go live (`createSession`), and for a court the court phone's beat and the
// desk's Go live. A session that holds a court is one the start wrote, never a row inserted by this file. The pass is bought through its
// one production writer (`recordPassPurchase`, via the rig). The race runs two real starts on two pooled connections, held at the same
// point by a third transaction, never a mocked lock.
//
// Where the expected values come from, never from the code under test: the limits are the design's table (1 / 4 / 8), checked against
// the catalogue rows (`plan_entitlements`) before anything is started; the states that hold a court are the plan's D2 interface (every
// active state but `ending`), typed here.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): nothing that counts courts reads the sport; every rig rides `generic`.
// Real Postgres required; skipped without DATABASE_URL.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const tails = vi.hoisted(() => ({ queue: [] as (() => unknown)[] }));
vi.mock("@/lib/deferred", () => ({ deferred: (fn: () => unknown) => { tails.queue.push(fn); } }));
// The court's YouTube end tail waits for its due time; this file is about who may start (court-stream-youtube-end.test.ts owns the tail).
vi.mock("../stream-sessions/court-end", () => ({ endCourtBroadcastSoon: () => undefined }));
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

import { sql } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import { STREAM_PLATFORM_PRESETS } from "@/lib/stream-destinations";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CaptureBeat, CaptureBeatAnswer } from "@/server/api-v1/capture-schemas";
import { CreateStreamSession } from "@/server/api-v1/schemas/streaming";
import { FakeIngest, FakeRunner } from "@/server/relay/fakes";
import { pairPresentPhone, resealTargetDestination, rigTarget, rigUser, spendMonthlyStreamGrant } from "@/server/relay/__tests__/_session-rig";
import { connect } from "@/server/youtube/__tests__/_connect-rig";
import { FakeYouTube } from "@/server/youtube/fake";
import { MatchDayCourtStream } from "@/server/api-v1/schemas/fixtures";
import { StreamPhone } from "@/server/api-v1/schemas/streaming";
import { AUTO_START_RETRY_SECONDS } from "@/server/relay/config";
import { postBeat } from "../capture-phone";
import { courtStreamsForDay, linkCourtStream, setCourtStream } from "../court-streams";
import { saveStreamSettings } from "../stream-codes";
import { streamPhone } from "../stream-phone";
import { creditBalance, creditBreakdown, grantCredits } from "../stream-credits";
import { type SessionDeps, createSession as organiserStart, heartbeat, stopSession } from "../stream-sessions";
import { refuse } from "../stream-sessions/refusals";
import { HttpError } from "@/lib/errors";
import { captureRig, override, phoneId } from "./_capture-rig";
import { buyPass, closeDb } from "./_event-pass-credits-rig";
import { at, place, seedDay, setStatus } from "./_match-day-seed";
import { seedLiveGroupTwoOrgs } from "./_money-fixtures";
import { divisionRig, seedOrg, startedDivisionWithFixture } from "./_rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ROOMY_STORAGE_MINUTES = 100_000_000;
const KEY = "streaming.courts_at_once.max";
/** The design's table (§6, "Courts streaming at once"). */
const DESIGN = { community: 1, pro: 4, event_pass: 8 } as const;
/** The plan's D2 interface: the active states but `ending`. */
const HOLDING = ["requested", "provisioning", "warming", "live"];

// The keys and the compositor image this file runs on (stream-credit-charge.test.ts's precedent), put back afterwards — never assigned
// `undefined`, which Node stores as the string "undefined". No key is ever printed.
const ENV_KEYS = ["RELAY_KEK", "YOUTUBE_TOKEN_KEK", "RELAY_IMAGE", "AUTH_SECRET", "COURT_MIN_APP_VERSION", "STREAM_PLAYBACK_HOST", "OAUTH_BASE_URL", "NEXT_PUBLIC_BASE_URL"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  process.env.RELAY_KEK = randomBytes(32).toString("hex");
  process.env.YOUTUBE_TOKEN_KEK = randomBytes(32).toString("hex");
  process.env.RELAY_IMAGE = "registry.fly.io/seazn-relay:courts-at-once-test";
  process.env.AUTH_SECRET ??= "courts-at-once-test-secret";
  process.env.COURT_MIN_APP_VERSION = "1.0.14-1200";
  delete process.env.STREAM_PLAYBACK_HOST;
  delete process.env.OAUTH_BASE_URL;
  delete process.env.NEXT_PUBLIC_BASE_URL;
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  if (HAS_DB) await closeDb();
});
beforeEach(() => {
  tails.queue.length = 0;
  // Seazn-hosted is offered on this deployment, and its playback is signed for these hosts (stream-sessions.seazn.test.ts).
  vi.stubEnv("SEAZN_HOSTED_LIVE", "true");
  vi.stubEnv("SEAZN_VIDEO_ORIGINS", "seazn.club");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** The catalogue's figure for `plan`, checked against the design before any test leans on it. */
async function catalogueLimit(plan: keyof typeof DESIGN): Promise<number> {
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = ${plan} and feature_key = ${KEY}`;
  expect(row?.int_value, `premise: the catalogue's ${plan} figure is the design's`).toBe(DESIGN[plan]);
  return DESIGN[plan];
}

/** Sessions of `orgId` holding a court now, by the plan's own list of states. */
const holding = async (orgId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixture_stream_sessions where org_id = ${orgId} and state in ${sql(HOLDING)}`)[0]!.n;
const sessionsOn = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixture_stream_sessions where fixture_id = ${fixtureId}`)[0]!.n;
const stateOf = async (sid: string) => (await sql<{ state: string }[]>`select state from fixture_stream_sessions where id = ${sid}`)[0]!.state;
const refusalOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const courtsRefusal = (limit: number) => ({ status: 402, code: "courts_at_once", extra: { limit } });
const grant = async (orgId: string, delta: number) =>
  grantCredits({ orgId, delta, createdBy: await rigUser(), note: "courts at once", idempotencyKey: randomUUID() });

type Rig = {
  auth: AuthCtx; deps: SessionDeps; runner: FakeRunner; fixtures: string[]; targets: string[]; competitionId: string; tick: (ms: number) => void;
};

/** `n` started matches in one competition of `auth`'s organisation, each with a present phone and a pasted YouTube destination of its
 *  own (one destination streams one match at a time), the overlay and the relay switched on, and `credits` Seazn credits granted. */
async function orgRig(auth: AuthCtx, n: number, credits = 1): Promise<Rig> {
  // `n` league stages over the same 2 entrants: one fixture each (divisionRig's doc comment).
  const div = await divisionRig(auth, { entrants: 2, stages: n });
  expect(div.fixtureIds, "premise: one started match per court").toHaveLength(n);
  await override(auth.orgId, "streaming.overlay", true);
  await override(auth.orgId, "streaming.relay", true);
  for (const f of div.fixtureIds) await pairPresentPhone(f);
  const targets: string[] = [];
  for (let i = 0; i < n; i++) {
    const id = await rigTarget(auth.orgId, `Court channel ${i + 1}`, "youtube");
    await resealTargetDestination(id, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    targets.push(id);
  }
  if (credits > 0) await grant(auth.orgId, credits);
  const [{ id: competitionId }] = await sql<{ id: string }[]>`select competition_id as id from divisions where id = ${div.divisionId}`;
  let now = Date.now();
  const ingest = new FakeIngest({ clock: () => now, connectAfterMs: 3000 });
  ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
  const runner = new FakeRunner();
  const deps: SessionDeps = { drivers: { ingest, runner }, now: () => new Date(now), appUrl: "http://app.test" };
  return { auth, deps, runner, fixtures: div.fixtureIds, targets, competitionId: competitionId!, tick: (ms) => { now += ms; } };
}

/** A Community organisation (seedOrg's: no subscription) with a signed-in organiser. */
async function communityAuth(): Promise<AuthCtx> {
  const seeded = await seedOrg();
  return { ...seeded.auth, userId: await rigUser() };
}

/** The organiser's Go live on match `i`, to destination `target` (default: the match's own), its phone re-beaten on the start's clock. */
async function start(r: Rig, i: number, target = r.targets[i]!, mode: "passthrough" | "composed" = "passthrough"): Promise<string> {
  await pairPresentPhone(r.fixtures[i]!, { at: r.deps.now() });
  return (await organiserStart(r.auth, r.fixtures[i]!, { mode, targetId: target }, r.deps)).sessionId;
}

/** Starts matches `from`..`to - 1` and expects each admitted; answers their session ids. */
async function startAll(r: Rig, from: number, to: number): Promise<string[]> {
  const sids: string[] = [];
  for (let i = from; i < to; i++) sids.push(await start(r, i));
  return sids;
}

// The refusal on the wire (pure): what the panel's sentence and the phone's mapping read.
describe("courts_at_once — admission's verdict to the wire", () => {
  // D2 fix 1 (M4): the message says the plan's limit, never a count of what is streaming (false after a downgrade); typed here.
  const MESSAGE: Record<number, string> = {
    1: "This organisation's plan streams 1 court at a time; end a court's stream to start this match",
    4: "This organisation's plan streams up to 4 courts at a time; end a court's stream to start this match",
    8: "This organisation's plan streams up to 8 courts at a time; end a court's stream to start this match",
    0: "This organisation's plan has no courts streaming at once",
  };
  it("is 402 courts_at_once carrying the limit, for every limit a plan declares (Community 1, Pro 4, Event Pass 8) and 0, with a message that states the plan's limit", () => {
    let checked = 0;
    for (const limit of [...Object.values(DESIGN), 0]) {
      let thrown: unknown = null;
      try { refuse({ ok: false, refusal: "courts_at_once", limit }, 0); } catch (e) { thrown = e; }
      expect(thrown, `limit ${limit}`).toBeInstanceOf(HttpError);
      expect(thrown, `limit ${limit}`).toMatchObject(courtsRefusal(limit));
      expect((thrown as HttpError).message, `limit ${limit}`).toBe(MESSAGE[limit]);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("an assumption made a guard: a courts_at_once verdict without its limit is refused by name, never a sentence with a hole", () => {
    expect(() => refuse({ ok: false, refusal: "courts_at_once" }, 0)).toThrow(/courts_at_once came without its limit/);
  });
});

describe.skipIf(!HAS_DB)("courts streaming at once — the limit, per organisation", () => {
  it("Community at its limit: the next start is refused 402 courts_at_once carrying the limit, and writes no session; a second ask answers the same", async () => {
    const limit = await catalogueLimit("community");
    const r = await orgRig(await communityAuth(), limit + 1);
    expect(await getLimit(r.auth.orgId, KEY, r.competitionId), "premise: the plan's figure reaches the start").toBe(limit);
    await startAll(r, 0, limit);
    expect(await holding(r.auth.orgId), "premise: the organisation is at its limit").toBe(limit);
    expect(await refusalOf(start(r, limit))).toMatchObject(courtsRefusal(limit));
    expect(await refusalOf(start(r, limit)), "the second ask").toMatchObject(courtsRefusal(limit));
    expect(await sessionsOn(r.fixtures[limit]!)).toBe(0);
    expect(await holding(r.auth.orgId)).toBe(limit);
  });

  it("a stream that is ending holds no court: with the only court's stream stopped and its relay still draining (ending), the next match starts; while it was live, it could not", async () => {
    const limit = await catalogueLimit("community");
    expect(limit, "premise: one court, so the one stream is the whole limit").toBe(1);
    const r = await orgRig(await communityAuth(), 2, 2);
    // A composed stream is the one whose ending lasts: its relay drains after the Stop (a passthrough stream completes at once).
    const first = await start(r, 0, r.targets[0], "composed");
    r.tick(5_000);
    await heartbeat(first, r.runner.created[0]!.jobToken, { state: "playing" }, r.deps);
    expect(await stateOf(first), "premise: it is live").toBe("live");
    expect(await refusalOf(start(r, 1)), "live: it holds the court").toMatchObject(courtsRefusal(limit));
    await stopSession(r.auth, r.fixtures[0]!, first, r.deps);
    expect(await stateOf(first), "premise: the stopped stream is ending (its relay drains), not completed").toBe("ending");
    const second = await start(r, 1);
    expect(await stateOf(first), "and it is still ending when the next match starts").toBe("ending");
    expect(HOLDING).toContain(await stateOf(second));
  });

  it("a competition with a live Event Pass streams 8 courts, its free own-channel streams included; the 9th is refused, and the same organisation's competition with no pass keeps its plan's 1 (checked=8)", async () => {
    const passLimit = await catalogueLimit("event_pass");
    const planLimit = await catalogueLimit("community");
    const auth = await communityAuth();
    const p = await orgRig(auth, passLimit + 1, 0);
    const q = await orgRig(auth, 1, 0);
    await buyPass(auth.orgId, p.competitionId);
    // Balance 0: what the pass granted and the month's credits are spent, so every stream admitted below is a free one.
    await spendMonthlyStreamGrant(auth.orgId);
    const split = await creditBreakdown(sql, auth.orgId);
    if (split.pass > 0) {
      await sql`insert into org_stream_credits (org_id, delta, reason, bucket, pass_competition_id, balance_after, note)
                values (${auth.orgId}, ${-split.pass}, 'expire', 'pass', ${p.competitionId}, ${split.total - split.pass}, 'rig: the pass credits spent')`;
    }
    expect(await creditBalance(sql, auth.orgId), "premise: the balance is 0").toBe(0);
    await invalidateOrgEntitlements(auth.orgId);
    expect(await getLimit(auth.orgId, KEY, p.competitionId), "premise: the pass answers the limit on its competition").toBe(passLimit);
    expect(await getLimit(auth.orgId, KEY, q.competitionId), "premise: the plan answers it elsewhere").toBe(planLimit);
    let checked = 0;
    for (let i = 0; i < passLimit; i++) {
      const sid = await start(p, i);
      const [{ credit_cost }] = await sql<{ credit_cost: number }[]>`select credit_cost from fixture_stream_sessions where id = ${sid}`;
      expect(credit_cost, `court ${i + 1} streams free on the pass`).toBe(0);
      checked++;
    }
    console.log(`courts at once on a passed competition: free streams admitted checked=${checked}`);
    expect(checked).toBe(passLimit);
    expect(await holding(auth.orgId)).toBe(passLimit);
    expect(await refusalOf(start(p, passLimit)), "the 9th court on the pass").toMatchObject(courtsRefusal(passLimit));
    // The organisation's other competition has no pass: its plan's figure, and the limit outranks the empty balance.
    expect(await refusalOf(start(q, 0)), "the competition with no pass").toMatchObject(courtsRefusal(planLimit));
    expect(await sessionsOn(p.fixtures[passLimit]!) + await sessionsOn(q.fixtures[0]!)).toBe(0);
  });

  it("two organisations on one Pro bill each stream 4 courts: the limit is the organisation's, not the bill's (checked=8)", async () => {
    const limit = await catalogueLimit("pro");
    // The shared helper for a live Pro group with two organisations (_money-fixtures.ts `seedLiveGroupTwoOrgs`).
    await seedOrg();   // the generic sport the divisions ride
    const group = await seedLiveGroupTwoOrgs({ prefix: "courts" });
    const orgIds = await Promise.all([group.primarySlug, group.recipSlug].map(async (slug) =>
      (await sql<{ id: string; subscription_id: string }[]>`select id, subscription_id from organizations where slug = ${slug}`)[0]!));
    expect(orgIds[0]!.subscription_id, "premise: one bill").toBe(orgIds[1]!.subscription_id);
    const rigs: Rig[] = [];
    for (const o of orgIds) {
      const auth: AuthCtx = { orgId: o.id, via: "session", userId: await rigUser(), role: "owner", keyId: null };
      const r = await orgRig(auth, limit + 1);
      expect(await getLimit(o.id, KEY, r.competitionId), "premise: each organisation reads Pro's figure through the bill").toBe(limit);
      rigs.push(r);
    }
    let checked = 0;
    for (let i = 0; i < limit; i++) {
      for (const r of rigs) { await start(r, i); checked++; }
    }
    console.log(`courts at once on one Pro bill: starts admitted across two organisations checked=${checked}`);
    expect(checked).toBe(2 * limit);
    for (const [n, r] of rigs.entries()) {
      expect(await holding(r.auth.orgId), `organisation ${n + 1}`).toBe(limit);
      expect(await refusalOf(start(r, limit)), `organisation ${n + 1}'s 5th court`).toMatchObject(courtsRefusal(limit));
    }
  });

  it("an organisation whose plan has no row for the limit (getLimit's 0) is refused every start, never streamed without a limit", async () => {
    // The catalogue still holds a plan with no courts row: the legacy `enterprise` plan (PR 5 removes it). Its organisation reads 0.
    const [plan] = await sql<{ key: string; rows: number }[]>`
      select p.key, (select count(*)::int from plan_entitlements e where e.plan_key = p.key and e.feature_key = ${KEY}) as rows
        from plans p where p.key = 'enterprise'`;
    expect(plan, "premise: a plan with no courts row exists in the catalogue").toEqual({ key: "enterprise", rows: 0 });
    const auth = await communityAuth();
    const [{ id: payer }] = await sql<{ id: string }[]>`
      insert into users (email, display_name) values (${`courts-payer-${randomUUID()}@test.local`}, 'Payer') returning id`;
    const [{ id: sub }] = await sql<{ id: string }[]>`
      insert into subscriptions (owner_user_id, plan_key, status) values (${payer}, 'enterprise', 'active') returning id`;
    await sql`update organizations set subscription_id = ${sub} where id = ${auth.orgId}`;
    await invalidateOrgEntitlements(auth.orgId);
    const r = await orgRig(auth, 1);
    expect(await getLimit(auth.orgId, KEY, r.competitionId), "premise: no row reads as 0").toBe(0);
    expect(await refusalOf(start(r, 0))).toMatchObject(courtsRefusal(0));
    expect(await sessionsOn(r.fixtures[0]!)).toBe(0);
  });

  it("a NULL limit (a staff grant of unlimited) admits more courts than any plan's figure (checked=9)", async () => {
    const most = Math.max(...Object.values(DESIGN));
    const auth = await communityAuth();
    await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, reason)
              values (${auth.orgId}, ${KEY}, null, null, 'courts at once: unlimited')`;
    await invalidateOrgEntitlements(auth.orgId);
    const r = await orgRig(auth, most + 1);
    expect(await getLimit(auth.orgId, KEY, r.competitionId), "premise: unlimited").toBeNull();
    const sids = await startAll(r, 0, most + 1);
    console.log(`courts at once with no limit: starts admitted checked=${sids.length}`);
    expect(sids).toHaveLength(most + 1);
    expect(await holding(auth.orgId)).toBe(most + 1);
  });

  it("a race at the limit less one admits exactly one: two starts held at the same point, on two connections, one session between them", async () => {
    const limit = await catalogueLimit("community");
    const r = await orgRig(await communityAuth(), 2, 2);
    expect(await holding(r.auth.orgId), "premise: the limit less one is streaming").toBe(limit - 1);
    // Both starts go to the organisation's Seazn destination, which holds nothing (several matches may stream to it) and has no saved
    // key to probe, so neither start touches its row before the admission transaction. A third transaction holds that row; each start
    // reaches it inside its admission transaction and waits there, and only then is it released.
    const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${r.auth.orgId} and kind = 'seazn'`;
    expect(seazn, "premise: V541 gave the organisation its Seazn destination").toBeDefined();
    let release!: () => void;
    const held = new Promise<void>((res) => { release = res; });
    let holderPid!: number;
    let locked!: () => void;
    const isLocked = new Promise<void>((res) => { locked = res; });
    const holder = sql.begin(async (tx) => {
      holderPid = (await tx<{ pid: number }[]>`select pg_backend_pid() as pid`)[0]!.pid;
      await tx`select id from org_stream_targets where id = ${seazn!.id} for no key update`;
      locked();
      await held;
    });
    try {
      await isLocked;
      const both = Promise.allSettled([start(r, 0, seazn!.id), start(r, 1, seazn!.id)]);
      // Both starts are waiting, directly or behind each other, on the holder.
      const waiting = async () => (await sql<{ n: number }[]>`
        select count(*)::int as n from pg_stat_activity a
         where a.pid <> ${holderPid}
           and (${holderPid} = any(pg_blocking_pids(a.pid))
                or exists (select 1 from unnest(pg_blocking_pids(a.pid)) b where ${holderPid} = any(pg_blocking_pids(b))))`)[0]!.n;
      const deadline = Date.now() + 20_000;
      while ((await waiting()) < 2) {
        if (Date.now() > deadline) throw new Error("premise: the two starts never both waited on the held row");
        await new Promise((res) => setTimeout(res, 25));
      }
      release();
      await holder;
      const results = await both;
      const admitted = results.filter((x) => x.status === "fulfilled");
      const refused = results.filter((x): x is PromiseRejectedResult => x.status === "rejected");
      expect(admitted, "exactly one start is admitted").toHaveLength(1);
      expect(refused).toHaveLength(1);
      expect(refused[0]!.reason).toMatchObject(courtsRefusal(limit));
      expect(await holding(r.auth.orgId)).toBe(limit);
      expect(await sessionsOn(r.fixtures[0]!) + await sessionsOn(r.fixtures[1]!)).toBe(1);
    } finally {
      release();
      await holder.catch(() => undefined);
    }
  });
});

describe.skipIf(!HAS_DB)("courts streaming at once — sequences", () => {
  it("end one, then start: admitted; the court it took is then held, so the next is refused again", async () => {
    const limit = await catalogueLimit("community");
    const r = await orgRig(await communityAuth(), 3, 2);
    const a = await start(r, 0);
    expect(await refusalOf(start(r, 1)), "the court is held").toMatchObject(courtsRefusal(limit));
    await stopSession(r.auth, r.fixtures[0]!, a, r.deps);
    const b = await start(r, 1);
    expect(b).not.toBe(a);
    expect(await refusalOf(start(r, 2)), "the next match is refused again").toMatchObject(courtsRefusal(limit));
    // Another destination: the organisation's Seazn row counts the same.
    await stopSession(r.auth, r.fixtures[1]!, b, r.deps);
    const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${r.auth.orgId} and kind = 'seazn'`;
    await start(r, 2, seazn!.id);
    expect(await holding(r.auth.orgId)).toBe(limit);
  });
});

// The court's own path (court stream plan Task 9; spec 2026-11-14 §5.4): a court link streams one match after another, and starts the
// next before it ends the older one ("start first, then end"). The court's older session is the one the new start replaces, so it
// does not count against the start that moves the court on. Rig: court-stream-money.test.ts's (the match-day seed, a real link, a
// connected YouTube channel, the court phone's beats).
describe.skipIf(!HAS_DB)("courts streaming at once — a court moving to its next match", () => {
  const DAY = "2026-11-07";
  const COURT_BUILD = "1.0.14-1200";
  const SEC = 1000;

  async function runTails(): Promise<void> {
    while (tails.queue.length > 0) await tails.queue.shift()!();
  }

  it("a court link moving to its next match is admitted at the limit; a start that is not that court's is refused", async () => {
    const day = await seedDay();
    // The match-day seed's organisation is on Pro. One court is the case that matters (the court's own session is all the organisation
    // streams), so a staff override puts it at Community's figure.
    const limit = await catalogueLimit("community");
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
              values (${day.orgId}, ${KEY}, ${limit}, 'courts at once: one court')`;
    await invalidateOrgEntitlements(day.orgId);
    const [A, B, C] = day.comp.fixtures.map((f) => f.id) as [string, string, string];
    await override(day.orgId, "streaming.relay", true);
    await override(day.orgId, "streaming.overlay", true);
    await grant(day.orgId, 5);
    expect(await getLimit(day.orgId, KEY, day.comp.id), "premise: one court").toBe(limit);
    const c = await connect({ auth: day.auth, orgId: day.orgId, userId: day.auth.userId! });
    let now = at(0).getTime();
    const ingest = new FakeIngest({ clock: () => now, connectAfterMs: 0 });
    ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
    const deps: SessionDeps = {
      drivers: { ingest, runner: new FakeRunner() }, now: () => new Date(now), appUrl: "http://app.test",
      youtube: new FakeYouTube({ now: () => new Date(now) }),
    };
    const shown = await linkCourtStream(day.auth, day.comp.id, { courtId: day.courts.c2, targetId: c.targetId, day: DAY }, at(0));
    const qr = { code: shown.qr!.code, tok: shown.qr!.tok };
    await place(day, A, 0, day.courts.c2);
    await place(day, B, 30, day.courts.c2);
    await place(day, C, 60, day.courts.c1);
    const P = phoneId("court");
    const beat = async (over: Partial<CaptureBeat> = {}) => {
      const a = await postBeat(qr.code, qr.tok, CaptureBeat.parse({
        code: qr.code, slot: 0, phone: P, claim: null, device: null, sid: null, at: new Date(now).toISOString(), state: "paired",
        cause: null, notReady: null, startFailed: null, stopped: null, mode: "automatic", transport: null, bitrateKbps: null,
        delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null,
        appVersion: COURT_BUILD, ...over,
      }), deps, new Date(now));
      expect(CaptureBeatAnswer.parse(a)).toEqual(a);
      await runTails();
      return a;
    };
    await beat({ claim: "new" });
    // A streams on the court: switched on, kicked off, started by the court phone's beat, live on its next.
    await setCourtStream(day.auth, A, true, new Date(now));
    await sql`insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at) values (${A}, ${day.orgId}, 1, 'core.start', '{}', ${at(0)})`;
    await setStatus(A, "in_play");
    await beat();
    const go = await beat();
    if (go.state !== "go-live") throw new Error(`premise: A starts on the court, got ${go.state}`);
    const sidA = go.sid;
    now += SEC;
    expect((await beat({ sid: sidA, state: "publishing" })).state, "premise: A is live").toBe("live");
    expect(await holding(day.orgId), "premise: the organisation is at its limit").toBe(limit);

    // Not this court's: C, on another court with its own phone and destination, is refused.
    await pairPresentPhone(C, { at: new Date(now) });
    const own = await rigTarget(day.orgId, "Court 1 channel", "youtube");
    await resealTargetDestination(own, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    expect(await refusalOf(organiserStart(day.auth, C, CreateStreamSession.parse({ mode: "passthrough", targetId: own }), deps)))
      .toMatchObject(courtsRefusal(limit));

    // The court moves on: B is switched on and the desk's Go live starts it on the court's phone while A is still live.
    now += SEC;
    await setCourtStream(day.auth, B, true, new Date(now));
    const { sessionId: sidB } = await organiserStart(day.auth, B, CreateStreamSession.parse({ mode: "passthrough", targetId: c.targetId }), deps);
    const [rowB] = await sql<{ court_link_id: string | null; fixture_id: string }[]>`select court_link_id, fixture_id from fixture_stream_sessions where id = ${sidB}`;
    expect(rowB, "B streams under the court's link").toEqual({ court_link_id: shown.id, fixture_id: B });
    // Start first, then end: A, the court's older session, is handed over and holds the court no longer.
    expect(HOLDING).not.toContain(await stateOf(sidA));
    expect(await holding(day.orgId)).toBe(limit);
  });

  // D2 fix 1 (I1): the court's automatic start meets the limit, and the column's closed list stores it as `unavailable` (the word the
  // phone's wire also carries). The desk's court card serves the limit's own word with its number while the organisation's courts are
  // all streaming; the court phone is still told `unavailable` (old builds parse a closed list). Freed, the card stops claiming the
  // limit: it asks the courts now, never the stored word alone. (A court-streamed match's own panel serves no automatic-start refusal:
  // its switch is the court's, and the panel says the court's phone streams it.)
  it("a court's automatic start refused at the limit reads courts_at_once with the limit on the desk's court card; the court phone's wire keeps unavailable; freed, the card no longer claims the limit", async () => {
    const day = await seedDay();
    const limit = await catalogueLimit("community");
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
              values (${day.orgId}, ${KEY}, ${limit}, 'courts at once: one court')`;
    await invalidateOrgEntitlements(day.orgId);
    const [A, B, C] = day.comp.fixtures.map((f) => f.id) as [string, string, string];
    await override(day.orgId, "streaming.relay", true);
    await override(day.orgId, "streaming.overlay", true);
    await grant(day.orgId, 5);
    const c = await connect({ auth: day.auth, orgId: day.orgId, userId: day.auth.userId! });
    const now = at(0).getTime();
    const ingest = new FakeIngest({ clock: () => now, connectAfterMs: 0 });
    ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
    const deps: SessionDeps = {
      drivers: { ingest, runner: new FakeRunner() }, now: () => new Date(now), appUrl: "http://app.test",
      youtube: new FakeYouTube({ now: () => new Date(now) }),
    };
    const shown = await linkCourtStream(day.auth, day.comp.id, { courtId: day.courts.c2, targetId: c.targetId, day: DAY }, at(0));
    const qr = { code: shown.qr!.code, tok: shown.qr!.tok };
    await place(day, A, 0, day.courts.c2);
    await place(day, B, 30, day.courts.c2);
    await place(day, C, 60, day.courts.c1);
    const P = phoneId("court");
    const beat = async (over: Partial<CaptureBeat> = {}) => {
      const a = await postBeat(qr.code, qr.tok, CaptureBeat.parse({
        code: qr.code, slot: 0, phone: P, claim: null, device: null, sid: null, at: new Date(now).toISOString(), state: "paired",
        cause: null, notReady: null, startFailed: null, stopped: null, mode: "automatic", transport: null, bitrateKbps: null,
        delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null,
        appVersion: COURT_BUILD, ...over,
      }), deps, new Date(now));
      expect(CaptureBeatAnswer.parse(a)).toEqual(a);
      await runTails();
      return a;
    };
    await beat({ claim: "new" });
    // C, on the other court with its own phone and destination, takes the organisation's one court.
    await pairPresentPhone(C, { at: new Date(now) });
    const own = await rigTarget(day.orgId, "Court 1 channel", "youtube");
    await resealTargetDestination(own, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    const { sessionId: sidC } = await organiserStart(day.auth, C, CreateStreamSession.parse({ mode: "passthrough", targetId: own }), deps);
    expect(await holding(day.orgId), "premise: the organisation is at its limit").toBe(limit);
    // A, switched on, kicked off and in play on court 2: the court phone's beat tries its automatic start.
    await setCourtStream(day.auth, A, true, new Date(now));
    await sql`insert into score_events (fixture_id, org_id, seq, type, payload, recorded_at) values (${A}, ${day.orgId}, 1, 'core.start', '{}', ${at(0)})`;
    await setStatus(A, "in_play");
    await beat();
    const told = await beat();
    expect(await sessionsOn(A), "premise: the limit refused A's start").toBe(0);
    const [stored] = await sql<{ auto_start_refusal: string | null }[]>`select auto_start_refusal from fixture_stream_settings where fixture_id = ${A}`;
    expect(stored?.auto_start_refusal, "premise: the column's closed list stores the limit as unavailable").toBe("unavailable");

    // The court phone: its wire's closed list, unchanged for old builds.
    expect(told.state === "waiting" ? told.autoRefusal : told.state, "the court phone is told unavailable").toBe("unavailable");
    // The desk's court card: the limit's word and its number, through the contract's own schema.
    const desk = async () => {
      const link = (await courtStreamsForDay(day.orgId, [day.courts.c2], [A, B, C], new Date(now))).links.get(day.courts.c2);
      expect(link, "premise: court 2's link is on the desk").toBeDefined();
      expect(MatchDayCourtStream.parse(link)).toEqual(link);
      return link!;
    };
    const atLimit = await desk();
    expect([atLimit.refusal, atLimit.courts_limit]).toEqual(["courts_at_once", limit]);
    expect((await desk()).refusal, "a second read agrees").toBe("courts_at_once");

    // C's stream ends: the court is free, and the desk no longer claims the limit.
    await stopSession(day.auth, C, sidC, deps);
    expect(await holding(day.orgId), "premise: no court is held").toBe(0);
    const freed = await desk();
    expect([freed.refusal, freed.courts_limit]).toEqual(["unavailable", undefined]);
    expect(freed).not.toHaveProperty("courts_limit");
  });

  // D2 fix 1 (M1): the early admit weighs the courts counted outside the transaction; the transaction counts them again under the
  // organisation's lock. Before this fix only the phone's early refusals were taken, so a start the early count refused fell through
  // with no broadcast prepared (the probe failed), and a court freed before the transaction's count (the storage read sits between
  // them) admitted it onto an API-backed destination with no broadcast: a PreparedMismatchError, a 500. The early courts refusal is
  // taken at once now. It outranks nothing (it is admission's own verdict, in admission's own order). The other way round, admitted
  // early and refused in the transaction, the refusal already throws before the mismatch check (start.ts).
  it("a court freed between the early count and the transaction's: refused courts_at_once at once, never a 500; the storage is never read and no session is written", async () => {
    const day = await seedDay();
    const limit = await catalogueLimit("community");
    await sql`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
              values (${day.orgId}, ${KEY}, ${limit}, 'courts at once: one court')`;
    await invalidateOrgEntitlements(day.orgId);
    const [A, , C] = day.comp.fixtures.map((f) => f.id) as [string, string, string];
    await override(day.orgId, "streaming.relay", true);
    await override(day.orgId, "streaming.overlay", true);
    await grant(day.orgId, 5);
    const c = await connect({ auth: day.auth, orgId: day.orgId, userId: day.auth.userId! });
    const now = at(0).getTime();
    const ingest = new FakeIngest({ clock: () => now, connectAfterMs: 0 });
    ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
    const deps: SessionDeps = {
      drivers: { ingest, runner: new FakeRunner() }, now: () => new Date(now), appUrl: "http://app.test",
      youtube: new FakeYouTube({ now: () => new Date(now) }),
    };
    // C takes the organisation's one court, on a pasted destination of its own.
    await pairPresentPhone(C, { at: new Date(now) });
    const own = await rigTarget(day.orgId, "Court 1 channel", "youtube");
    await resealTargetDestination(own, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    const { sessionId: sidC } = await organiserStart(day.auth, C, CreateStreamSession.parse({ mode: "passthrough", targetId: own }), deps);
    expect(await holding(day.orgId), "premise: the organisation is at its limit").toBe(limit);
    // The storage read is the provider call between the early count and the transaction's: there, C's stream ends.
    let reads = 0;
    const storageUsage = ingest.storageUsage.bind(ingest);
    ingest.storageUsage = async () => {
      reads++;
      if (reads === 1) await stopSession(day.auth, C, sidC, deps);
      return storageUsage();
    };
    // A, on the connected channel (an API-backed destination, which a broadcast is prepared for).
    await pairPresentPhone(A, { at: new Date(now) });
    const err = await refusalOf(organiserStart(day.auth, A, CreateStreamSession.parse({ mode: "passthrough", targetId: c.targetId }), deps));
    expect(err, "the limit, said by name").toMatchObject(courtsRefusal(limit));
    expect(reads, "refused before the storage read").toBe(0);
    expect(await sessionsOn(A)).toBe(0);
  });
});

// D2 fix 1 (I1): a match's own phone in automatic mode, its start refused at the limit by the REAL `maybeAutoStart` (the phone's beat).
// The panel serves the limit's word and number while the organisation's courts are all streaming; freed, it stops claiming the limit,
// and the retry after the spacing starts the match and clears the refusal.
describe.skipIf(!HAS_DB)("courts streaming at once — a refused automatic start, as the panel reads it", () => {
  it("served courts_at_once with the limit while every court streams; freed, the stored word; the retry then starts the match", async () => {
    const limit = await catalogueLimit("community");
    const r = await captureRig({ credits: 3 });
    // Another match of the same Community organisation takes its one court, on a destination of its own.
    const other = (await startedDivisionWithFixture(r.auth)).fixtureId;
    const otherTarget = await rigTarget(r.auth.orgId, "Court 2 channel", "youtube");
    await resealTargetDestination(otherTarget, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    await pairPresentPhone(other, { at: r.now() });
    const { sessionId: sidOther } = await organiserStart(r.auth, other, CreateStreamSession.parse({ mode: "passthrough", targetId: otherTarget }), r.deps);
    expect(await holding(r.auth.orgId), "premise: the organisation is at its limit").toBe(limit);

    const phone = phoneId("auto");
    const beat = (mode: "automatic" | "operator", claim: "new" | null = null) =>
      postBeat(r.code, r.tok, CaptureBeat.parse({
        code: r.code, slot: 0, phone, claim, device: null, sid: null, at: r.now().toISOString(), state: "paired",
        cause: null, notReady: null, startFailed: null, stopped: null, mode, transport: null, bitrateKbps: null,
        delivery: "unknown", deliveredLagS: null, audioOk: null, battery: null, thermal: null, dataUsedMB: null,
        appVersion: "capture-test/1",
      }), r.deps, r.now());
    await beat("operator", "new");
    await saveStreamSettings(r.auth, r.fixtureId, { autoStream: true });
    await setStatus(r.fixtureId, "in_play");
    await beat("automatic");
    expect(await sessionsOn(r.fixtureId), "premise: the limit refused the automatic start").toBe(0);
    const [stored] = await sql<{ auto_start_refusal: string | null }[]>`
      select auto_start_refusal from fixture_stream_settings where fixture_id = ${r.fixtureId}`;
    expect(stored?.auto_start_refusal, "premise: the column's closed list stores the limit as unavailable").toBe("unavailable");

    const read = async () => {
      const v = await streamPhone(r.auth, r.fixtureId, { now: r.now });
      expect(StreamPhone.parse(v)).toEqual(v);
      return v.auto;
    };
    const atLimit = { enabled: true, refusal: "courts_at_once", wontStart: null, stopApplies: null, stopAfterSeconds: null, stopRule: null, courtsLimit: limit };
    expect(await read()).toEqual(atLimit);
    expect(await read(), "a second read agrees").toEqual(atLimit);

    await stopSession(r.auth, other, sidOther, r.deps);
    expect(await holding(r.auth.orgId), "premise: no court is held").toBe(0);
    const freed = await read();
    expect(freed).toEqual({ ...atLimit, refusal: "unavailable", courtsLimit: undefined });
    expect(freed).not.toHaveProperty("courtsLimit");

    // The retry, after the spacing the read neutralises: the court is free, so the match starts and the refusal is gone.
    r.tick((AUTO_START_RETRY_SECONDS + 1) * 1000);
    await beat("automatic");
    expect(await sessionsOn(r.fixtureId), "the retry started the match").toBe(1);
    expect((await read())?.refusal ?? null).toBeNull();
  });
});
