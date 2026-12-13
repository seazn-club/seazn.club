// What a stream is charged, end to end (plan limits PR 4, task D1; design 2026-12-06 §6 as amended by Q4): the start decides the
// cost once and stores it on the session (`credit_cost`); the go-live charges what was stored. A stream to the organiser's own
// channel on a competition with a live Event Pass costs nothing — no consume row, a `credit_waived` event — and is admitted with no
// credit at all. Seazn-hosted and composed streams cost one credit on every plan, the pass included.
//
// Every start goes through a REAL producer: the organiser's Go live (`createSession`), and for the default destination the phone's
// own start (`postStart`, which streams to `fixtureStreamTarget`'s pick). Go-live is the organiser's poll (`currentSession`) once
// the fake ingest has connected. The pass is bought through its one production writer (`recordPassPurchase`, via the rig).
//
// Where the expected values come from, never from the code under test: the cost of each path is the design's table (own channel
// 1, free with the pass; Seazn-hosted 1; composed 1); which kinds are the organiser's own channel is the design's (Q4: every kind
// but Seazn), checked against the API's declaration (`StreamTargetKind`). The restart rule is unchanged (design §6: "the restart
// rules are unchanged"), so a paid stream's restart inside the window stays free.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): nothing that decides a stream's cost reads the sport; every rig rides `generic`.
// Real Postgres required; skipped without DATABASE_URL.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

import { sql } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { STREAM_PLATFORM_PRESETS } from "@/lib/stream-destinations";
import { STREAM_POLL_MS } from "@/lib/stream-pair";
import { StreamTargetKind } from "@/server/api-v1/schemas/streaming";
import type { AuthCtx } from "@/server/api-v1/auth";
import { FakeIngest, FakeRunner } from "@/server/relay/fakes";
import { pairPresentPhone, resealTargetDestination, rigTarget, rigUser, spendMonthlyStreamGrant, unlimitedCourtsAtOnce } from "@/server/relay/__tests__/_session-rig";
import { postStart } from "../capture-phone";
import { fixtureStreamTarget } from "../stream-codes";
import { creditBalance, creditBreakdown, grantCredits } from "../stream-credits";
import { type SessionDeps, createSession as organiserStart, currentSession, stopSession } from "../stream-sessions";
import { createStreamTarget } from "../stream-targets";
import { captureRig, override, phoneId } from "./_capture-rig";
import { buyPass, closeDb, passStopsAt } from "./_event-pass-credits-rig";
import { seedOrg, startedDivisionWithFixture } from "./_rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ROOMY_STORAGE_MINUTES = 100_000_000;
const OWN_FREE = "streaming.own_channel_free";

/** The design's own channels (Q4): every destination kind but Seazn. */
const OWN_CHANNEL_KINDS = ["youtube", "facebook", "twitch", "kick", "custom_rtmp"] as const satisfies readonly StreamTargetKind[];
type OwnKind = (typeof OWN_CHANNEL_KINDS)[number];

// The keys and the compositor image this file runs on (stream-sessions.seazn.test.ts's precedent), put back afterwards — never
// assigned `undefined`, which Node stores as the string "undefined". No key is ever printed.
const ENV_KEYS = ["RELAY_KEK", "YOUTUBE_TOKEN_KEK", "RELAY_IMAGE", "AUTH_SECRET"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  process.env.RELAY_KEK = randomBytes(32).toString("hex");
  process.env.YOUTUBE_TOKEN_KEK = randomBytes(32).toString("hex");
  process.env.RELAY_IMAGE = "registry.fly.io/seazn-relay:stream-credit-charge-test";
  process.env.AUTH_SECRET ??= "stream-credit-charge-test-secret";
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  if (HAS_DB) await closeDb();
});
beforeEach(() => {
  // Seazn-hosted is offered on this deployment, and its playback is signed for these hosts (stream-sessions.seazn.test.ts).
  vi.stubEnv("SEAZN_HOSTED_LIVE", "true");
  vi.stubEnv("SEAZN_VIDEO_ORIGINS", "seazn.club");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const competitionOf = async (divisionId: string) =>
  (await sql<{ id: string }[]>`select competition_id as id from divisions where id = ${divisionId}`)[0]!.id;

/** What is left of the pass's Seazn credits is gone (an `expire` row on its bucket, the shape the ledger writes when a pass
 *  ends), so a start on the passed competition runs at balance 0 with the pass still live. */
async function spendPassCredits(orgId: string, competitionId: string): Promise<void> {
  const split = await creditBreakdown(sql, orgId);
  if (split.pass <= 0) throw new Error("premise: the pass granted no Seazn credits to spend");
  await sql`
    insert into org_stream_credits (org_id, delta, reason, bucket, pass_competition_id, balance_after, note)
    values (${orgId}, ${-split.pass}, 'expire', 'pass', ${competitionId}, ${split.total - split.pass}, 'rig: the pass credits spent')`;
}

/** One saved destination of each own-channel kind. YouTube and Twitch through the real save; the three kinds the save no longer
 *  creates (Facebook, Kick, custom RTMP: stored rows from before) are written raw and sealed with a destination the allowlist
 *  admits, as such a row would hold. */
async function ownChannels(auth: AuthCtx): Promise<Record<OwnKind, string>> {
  const out = {} as Record<OwnKind, string>;
  for (const kind of OWN_CHANNEL_KINDS) {
    if (kind === "youtube" || kind === "twitch") {
      out[kind] = (await createStreamTarget(auth, auth.orgId, { kind, label: `Club ${kind}`, streamKey: `k-${randomUUID()}` })).id;
    } else {
      const id = await rigTarget(auth.orgId, `Club ${kind}`, kind);
      await resealTargetDestination(id, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
      out[kind] = id;
    }
  }
  return out;
}

/** A Community organisation (no plan grants own_channel_free) with two competitions of two started matches each: P holds a live
 *  Event Pass, Q holds none. The month's free credits and the pass's credits are spent: the balance is 0. One destination of each
 *  own-channel kind, and the organisation's Seazn row (V541's trigger makes it). */
async function rig() {
  const seeded = await seedOrg();
  const auth = { ...seeded.auth, userId: await rigUser() };
  const passed = await startedDivisionWithFixture(auth, { fixtures: 2 });
  const plain = await startedDivisionWithFixture(auth, { fixtures: 2 });
  await override(auth.orgId, "streaming.overlay", true);
  await override(auth.orgId, "streaming.relay", true);
  await unlimitedCourtsAtOnce(auth.orgId);   // several matches of this org stream at once; the courts limit is not under test here
  for (const f of [...passed.fixtureIds, ...plain.fixtureIds]) await pairPresentPhone(f);
  await spendMonthlyStreamGrant(auth.orgId);
  const P = await competitionOf(passed.divisionId);
  const Q = await competitionOf(plain.divisionId);
  await buyPass(auth.orgId, P);
  await spendPassCredits(auth.orgId, P);
  expect(await creditBalance(sql, auth.orgId), "premise: the balance is 0").toBe(0);
  expect(await hasFeature(auth.orgId, OWN_FREE, P), "premise: the pass makes P's own channel free").toBe(true);
  expect(await hasFeature(auth.orgId, OWN_FREE, Q), "premise: Q, with no pass, pays").toBe(false);
  const own = await ownChannels(auth);
  const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${auth.orgId} and kind = 'seazn'`;
  expect(seazn, "premise: V541 gave the organisation its Seazn destination").toBeDefined();
  let now = Date.now();
  const ingest = new FakeIngest({ clock: () => now, connectAfterMs: 3000 });
  ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY_STORAGE_MINUTES, videoCount: 0 };
  const deps: SessionDeps = { drivers: { ingest, runner: new FakeRunner() }, now: () => new Date(now), appUrl: "http://app.test" };
  return {
    auth, deps, own, seazn: seazn!.id, P, Q,
    passedFixtures: passed.fixtureIds as [string, string], plainFixtures: plain.fixtureIds as [string, string],
    tick: (ms: number) => { now += ms; },
  };
}
type Rig = Awaited<ReturnType<typeof rig>>;

/** The organiser's Go live, its phone re-beaten on the start's own clock. */
async function start(r: Rig, fixtureId: string, targetId: string, mode: "passthrough" | "composed" = "passthrough"): Promise<string> {
  await pairPresentPhone(fixtureId, { at: r.deps.now() });
  return (await organiserStart(r.auth, fixtureId, { mode, targetId }, r.deps)).sessionId;
}
const refusalOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);

/** The organiser's next poll after the fake ingest has connected: the session goes live, and the go-live decides the charge. */
async function goLive(r: Rig, fixtureId: string, sid: string): Promise<void> {
  r.tick(STREAM_POLL_MS);
  expect(await currentSession(r.auth, fixtureId, r.deps), `the session ${sid} is live`).toMatchObject({ id: sid, state: "live" });
}

/** What a session was charged, read from its own rows: the stored cost, the credits its consume rows took, and its credit events. */
async function charge(sid: string) {
  const [row] = await sql<{ credit_cost: number; state: string }[]>`select credit_cost, state from fixture_stream_sessions where id = ${sid}`;
  const [spent] = await sql<{ n: number }[]>`
    select coalesce(-sum(delta), 0)::int as n from org_stream_credits where session_id = ${sid} and reason = 'consume'`;
  const events = await sql<{ type: string; kind: string; source: string; result: string | null }[]>`
    select type, kind, source, result from fixture_stream_events where session_id = ${sid} and type in ('credit_waived', 'credit_refused') order by seq`;
  return { cost: row!.credit_cost, state: row!.state, consumed: spent!.n, events: events.map((e) => `${e.kind}:${e.type}`) };
}
const WAIVED = ["effect:credit_waived"];
const ledgerRows = async (orgId: string) => (await sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${orgId}`)[0]!.n;
const sessionsOn = async (fixtureId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from fixture_stream_sessions where fixture_id = ${fixtureId}`)[0]!.n;
const grantOne = async (orgId: string) =>
  grantCredits({ orgId, delta: 1, createdBy: await rigUser(), note: "stream credit charge", idempotencyKey: randomUUID() });

describe.skipIf(!HAS_DB)("what a stream is charged — decided at the start, charged at go-live", () => {
  it("premise: the design's own channels and Seazn are exactly the API's destination kinds", () => {
    expect([...OWN_CHANNEL_KINDS, "seazn"].sort()).toEqual([...StreamTargetKind.options].sort());
  });

  it("a go-live to each own-channel kind on a passed competition with balance 0 is admitted, writes no consume row, stores 0 and a credit_waived event (checked=5)", async () => {
    const r = await rig();
    const [a] = r.passedFixtures;
    const rowsBefore = await ledgerRows(r.auth.orgId);
    let checked = 0;
    for (const kind of OWN_CHANNEL_KINDS) {
      const sid = await start(r, a, r.own[kind]);
      expect((await charge(sid)).cost, `${kind}: the start stored what the stream costs`).toBe(0);
      await goLive(r, a, sid);
      expect(await charge(sid), kind).toEqual({ cost: 0, state: "live", consumed: 0, events: WAIVED });
      expect(await creditBalance(sql, r.auth.orgId), `${kind}: nothing was spent`).toBe(0);
      await stopSession(r.auth, a, sid, r.deps);
      checked++;
    }
    console.log(`own-channel go-live on a passed competition: kinds checked=${checked}`);
    expect(checked).toBe(OWN_CHANNEL_KINDS.length);
    expect(await ledgerRows(r.auth.orgId), "no ledger row was written by any of them").toBe(rowsBefore);
  });

  it("without a pass: each own-channel start at balance 0 is refused no_credits and writes no session (checked=5); with a credit it is admitted, stores 1 and consumes it", async () => {
    const r = await rig();
    const [c] = r.plainFixtures;
    let checked = 0;
    for (const kind of OWN_CHANNEL_KINDS) {
      expect(await refusalOf(start(r, c, r.own[kind])), kind).toMatchObject({ status: 402, code: "no_credits" });
      checked++;
    }
    console.log(`own-channel start without a pass: kinds checked=${checked}`);
    expect(checked).toBe(OWN_CHANNEL_KINDS.length);
    expect(await sessionsOn(c)).toBe(0);
    // The positive pair: one credit, and the same start pays it.
    await grantOne(r.auth.orgId);
    const sid = await start(r, c, r.own.youtube);
    expect((await charge(sid)).cost).toBe(1);
    await goLive(r, c, sid);
    expect(await charge(sid)).toEqual({ cost: 1, state: "live", consumed: 1, events: [] });
    expect(await creditBalance(sql, r.auth.orgId)).toBe(0);
  });

  it("Seazn-hosted on the pass costs one credit: refused no_credits at balance 0 beside a free own channel; with a credit it stores 1 and consumes it", async () => {
    const r = await rig();
    const [a, b] = r.passedFixtures;
    expect(await refusalOf(start(r, b, r.seazn)), "Seazn at balance 0, on the passed competition").toMatchObject({ status: 402, code: "no_credits" });
    expect(await sessionsOn(b)).toBe(0);
    // The differential: the same competition, the same balance, the organiser's own channel is admitted.
    const free = await start(r, a, r.own.youtube);
    expect((await charge(free)).cost).toBe(0);
    await grantOne(r.auth.orgId);
    const sid = await start(r, b, r.seazn);
    expect((await charge(sid)).cost).toBe(1);
    await goLive(r, b, sid);
    expect(await charge(sid)).toEqual({ cost: 1, state: "live", consumed: 1, events: [] });
    expect(await creditBalance(sql, r.auth.orgId)).toBe(0);
  });

  it("a composed stream on the pass costs one credit, even to the organiser's own channel: refused no_credits at balance 0; with a credit it stores 1", async () => {
    const r = await rig();
    const [a] = r.passedFixtures;
    expect(await refusalOf(start(r, a, r.own.youtube, "composed")), "composed at balance 0").toMatchObject({ status: 402, code: "no_credits" });
    expect(await sessionsOn(a)).toBe(0);
    await grantOne(r.auth.orgId);
    const sid = await start(r, a, r.own.youtube, "composed");
    expect(await charge(sid)).toMatchObject({ cost: 1, consumed: 0, events: [] });
  });

  it("a target this organisation cannot start on (archived, or another organisation's) is priced as a paid stream: at balance 0 it answers 402 no_credits before admit's 404, even an own channel on the passed competition (checked=2)", async () => {
    const r = await rig();
    const [a] = r.passedFixtures;
    // Archived: this org's own YouTube row, which while active streams free on P.
    const archived = await rigTarget(r.auth.orgId, "Archived channel", "youtube");
    await resealTargetDestination(archived, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    await sql`update org_stream_targets set archived_at = now() where id = ${archived}`;
    // Foreign: another organisation's YouTube row.
    const other = await seedOrg();
    const foreign = await rigTarget(other.auth.orgId, "Their channel", "youtube");
    await resealTargetDestination(foreign, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
    let checked = 0;
    for (const [name, targetId] of [["archived", archived], ["foreign", foreign]] as const) {
      expect(await refusalOf(start(r, a, targetId)), name).toMatchObject({ status: 402, code: "no_credits" });
      checked++;
    }
    console.log(`unstartable target at balance 0: targets checked=${checked}`);
    expect(checked).toBe(2);
    expect(await sessionsOn(a)).toBe(0);
    // The positive pair: with a credit, the same starts pass the balance gate and reach admit's 404.
    await grantOne(r.auth.orgId);
    for (const targetId of [archived, foreign]) expect(await refusalOf(start(r, a, targetId))).toMatchObject({ status: 404 });
  });

  it("the pass ending between start and go-live does not change what is charged — in either direction", async () => {
    const r = await rig();
    const [a] = r.passedFixtures;
    const [c] = r.plainFixtures;
    // Started free on P, then P's pass ends: the go-live still charges nothing.
    const free = await start(r, a, r.own.youtube);
    expect((await charge(free)).cost).toBe(0);
    await passStopsAt(r.P, new Date(Date.now() - 60_000));
    await invalidateOrgEntitlements(r.auth.orgId);
    expect(await hasFeature(r.auth.orgId, OWN_FREE, r.P), "premise: P's pass has ended").toBe(false);
    await goLive(r, a, free);
    expect(await charge(free)).toEqual({ cost: 0, state: "live", consumed: 0, events: WAIVED });
    // Started paid on Q, then Q gets a pass: the go-live still charges one. (Another destination: the first is still streaming.)
    await grantOne(r.auth.orgId);
    const paid = await start(r, c, r.own.twitch);
    expect((await charge(paid)).cost).toBe(1);
    await buyPass(r.auth.orgId, r.Q);
    expect(await hasFeature(r.auth.orgId, OWN_FREE, r.Q), "premise: Q now holds a live pass").toBe(true);
    await goLive(r, c, paid);
    expect(await charge(paid)).toMatchObject({ cost: 1, state: "live", consumed: 1, events: [] });
  });

  it("the stored cost is decided once: an update that changes it is refused by name, and one that leaves it as it is passes", async () => {
    const r = await rig();
    const [a] = r.passedFixtures;
    const sid = await start(r, a, r.own.youtube);
    expect((await charge(sid)).cost).toBe(0);
    expect(await refusalOf(sql`update fixture_stream_sessions set credit_cost = 1 where id = ${sid}`))
      .toMatchObject({ code: "23514", constraint_name: "fixture_stream_sessions_credit_cost_fixed" });
    expect(await refusalOf(sql`update fixture_stream_sessions set credit_cost = 0 where id = ${sid}`), "an unchanged value is no change").toBeNull();
    expect((await charge(sid)).cost).toBe(0);
  });

  it("with no destination chosen, a phone's start on a passed competition goes to the own channel and is charged nothing, whether or not Seazn is offered (owner 2026-12-13: the own channel leads on a live pass; stream-default-own-channel-first.test.ts has the rest of the order)", async () => {
    const r = await captureRig();
    const competitionId = (await sql<{ id: string }[]>`
      select d.competition_id as id from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureId}`)[0]!.id;
    await buyPass(r.auth.orgId, competitionId);
    const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${r.auth.orgId} and kind = 'seazn'`;
    const phone = phoneId("d1");
    await r.pair(phone);
    // Seazn is offered, and the org has it: the default is still the own channel, free on the pass.
    const offered = await fixtureStreamTarget(sql, { orgId: r.auth.orgId, fixtureId: r.fixtureId });
    expect(offered, "premise: no choice saved, so the org's default - the own channel, ahead of Seazn").toMatchObject({ id: r.target.id });
    expect(r.target.id, "premise: the own channel is a different destination from Seazn").not.toBe(seazn!.id);
    const first = (await postStart(r.code, r.tok, { phone }, r.deps, r.now())).sid;
    const [s1] = await sql<{ target_id: string; credit_cost: number }[]>`select target_id, credit_cost from fixture_stream_sessions where id = ${first}`;
    expect(s1).toEqual({ target_id: r.target.id, credit_cost: 0 });
    await stopSession(r.auth, r.fixtureId, first, r.deps);
    // Seazn not offered: the default is the same own channel, free on the pass.
    vi.stubEnv("SEAZN_HOSTED_LIVE", "false");
    const own = await fixtureStreamTarget(sql, { orgId: r.auth.orgId, fixtureId: r.fixtureId });
    expect(own, "premise: the default is still the own channel").toMatchObject({ id: r.target.id });
    r.tick(STREAM_POLL_MS);
    await r.pair(phone);
    const second = (await postStart(r.code, r.tok, { phone }, r.deps, r.now())).sid;
    const [s2] = await sql<{ target_id: string; credit_cost: number }[]>`select target_id, credit_cost from fixture_stream_sessions where id = ${second}`;
    expect(s2).toEqual({ target_id: r.target.id, credit_cost: 0 });
  });
});

describe.skipIf(!HAS_DB)("what a stream is charged — sequences", () => {
  it("start → end → start again on the next match charges each by its own destination: Seazn then the own channel, on the pass", async () => {
    const r = await rig();
    const [a, b] = r.passedFixtures;
    await grantOne(r.auth.orgId);
    const first = await start(r, a, r.seazn);
    await goLive(r, a, first);
    await stopSession(r.auth, a, first, r.deps);
    const second = await start(r, b, r.own.youtube);
    await goLive(r, b, second);
    expect(await charge(first)).toMatchObject({ cost: 1, consumed: 1, events: [] });
    expect(await charge(second)).toMatchObject({ cost: 0, consumed: 0, events: WAIVED });
    expect(await creditBalance(sql, r.auth.orgId)).toBe(0);
  });

  it("switching the destination between matches from the own channel to Seazn charges one credit on the second match only", async () => {
    const r = await rig();
    const [a, b] = r.passedFixtures;
    await grantOne(r.auth.orgId);
    const first = await start(r, a, r.own.youtube);
    await goLive(r, a, first);
    await stopSession(r.auth, a, first, r.deps);
    expect(await creditBalance(sql, r.auth.orgId), "the first match spent nothing").toBe(1);
    const second = await start(r, b, r.seazn);
    await goLive(r, b, second);
    expect([(await charge(first)).consumed, (await charge(second)).consumed]).toEqual([0, 1]);
    expect(await creditBalance(sql, r.auth.orgId)).toBe(0);
  });

  it("a restart inside the window stays free: the own channel on the pass starts free again, and a paid Seazn match restarts at balance 0 without a second consume", async () => {
    const r = await rig();
    const [a, b] = r.passedFixtures;
    const own1 = await start(r, a, r.own.youtube);
    await goLive(r, a, own1);
    await stopSession(r.auth, a, own1, r.deps);
    const own2 = await start(r, a, r.own.youtube);
    await goLive(r, a, own2);
    expect(await charge(own2)).toMatchObject({ cost: 0, consumed: 0, events: WAIVED });

    await grantOne(r.auth.orgId);
    const paid = await start(r, b, r.seazn);
    await goLive(r, b, paid);
    await stopSession(r.auth, b, paid, r.deps);
    expect(await creditBalance(sql, r.auth.orgId), "premise: the restart runs at balance 0").toBe(0);
    const again = await start(r, b, r.seazn);
    expect((await charge(again)).cost, "Seazn costs one, decided at the start").toBe(1);
    await goLive(r, b, again);
    expect(await charge(again)).toMatchObject({ state: "live", consumed: 0, events: [] });
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${r.auth.orgId} and reason = 'consume'`;
    expect(n, "one consume across the paid match and its restart").toBe(1);
  });

  it("after a free start on the passed competition, the same organisation's competition with no pass is charged one credit", async () => {
    const r = await rig();
    const [a] = r.passedFixtures;
    const [c] = r.plainFixtures;
    const free = await start(r, a, r.own.youtube);
    await goLive(r, a, free);
    expect(await refusalOf(start(r, c, r.own.twitch)), "no pass, balance 0").toMatchObject({ status: 402, code: "no_credits" });
    await grantOne(r.auth.orgId);
    const paid = await start(r, c, r.own.twitch);
    await goLive(r, c, paid);
    expect(await charge(free)).toMatchObject({ cost: 0, consumed: 0, events: WAIVED });
    expect(await charge(paid)).toMatchObject({ cost: 1, consumed: 1, events: [] });
  });
});
