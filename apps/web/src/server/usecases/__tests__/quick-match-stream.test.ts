// Quick match streaming, Task 2: what a guest holding a quick match link may do with its free streams (the usecase behind
// `/q/<token>/stream`). Real Postgres, real quick matches, the real code, phone beat, start path, tick and video read; the relay is the
// fake one on an injected clock.
//
// Every quick match lives in one organisation, so nothing in the database tells one guest from another: the ownership check is the only
// wall, and the second `describe` is its proof.
//
// Expected values come from the design (docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §6: 3 streams, 60 minutes, 7
// days) and the brief's `GuestStream`, typed here, never read from the module.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): no line under test reads a sport; every quick match here is badminton.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
const sink = vi.hoisted(() => ({ logged: [] as unknown[][] }));
vi.mock("@/server/logger", () => {
  const rec = (...a: unknown[]) => void sink.logged.push(a);
  const quiet: Record<string, unknown> = { info: rec, warn: rec, error: rec, debug: rec, trace: rec, fatal: rec };
  quiet.child = () => quiet;
  return { log: quiet };
});

import { SEAZN_RECORDING_SHOWN_BY_MS } from "@/components/public-site/match-centre/seazn-video-hold";
import { sql } from "@/lib/db";
import { captureQrV2Text } from "@/lib/capture-qr";
import { QUICK_MATCH_ERRORS, QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { systemAuth } from "@/lib/quick-match-auth";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { setRelayDriversForTest } from "@/server/relay/drivers";
import { rigUser } from "@/server/relay/__tests__/_session-rig";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import type { QuickMatchRow } from "../quick-match-row";
import { deleteSavedQuickMatch } from "../quick-match-owner";
import {
  guestFixtureVideo, readGuestStream, showGuestStreamCode, startGuestStream, stopGuestStream, stopQuickMatchStreams, storedGuestStream,
} from "../quick-match-stream";
import { ensureStreamCode } from "../stream-codes";
import type { SessionDeps } from "../stream-sessions";
import {
  type GuestRelay, guestRelay, guestStreamEnv, matchesOf, phoneScans, seedReplay, streamRow, streamRowsOf, takeGuestStreamTurn,
} from "./_guest-stream-rig";

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

let r: GuestRelay;
/** What a route hands the usecase: a function, so a relay that cannot be built is the usecase's to answer. */
const deps = (): SessionDeps => r.deps;
beforeEach(() => {
  r = guestRelay();
  setRelayDriversForTest(r.deps.drivers);   // the video read signs through the process's relay
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));   // the limit has a test of its own
  sink.logged.length = 0;
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
});

async function quickMatch(): Promise<{ qm: QuickMatchRow; m: string[] }> {
  const { qm } = await makeQuickMatchWithToken();
  const m = await matchesOf(qm.competitionId);
  expect(m.length, "PREMISE: a league of four has six matches").toBe(6);
  return { qm, m };
}
/** A phone scans the match's code, then the guest's Go live. */
async function goLive(qm: QuickMatchRow, fixtureId: string): Promise<string> {
  const { text } = await showGuestStreamCode(qm, fixtureId);
  await phoneScans(text, { at: r.deps.now() });
  return (await startGuestStream(qm, fixtureId, deps)).sessionId;
}
/** Go live, then the picture: the page's own read is the tick that finds it. */
async function live(qm: QuickMatchRow, fixtureId: string): Promise<string> {
  const sessionId = await goLive(qm, fixtureId);
  r.tick(4 * SEC);
  expect((await readGuestStream(qm, fixtureId, deps)).active, "PREMISE: live").toMatchObject({ sessionId, state: "live" });
  return sessionId;
}
const refusalOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);
const NO_PHONE = { standing: "none", model: null, battery: null };

describe.skipIf(!HAS_DB)("a guest's stream, from the code to the replay", () => {
  it("shows a code, pairs the phone, goes live, plays, stops and replays; three streams, then two", async () => {
    const { qm, m } = await quickMatch();
    const [m1, m2] = m as [string, string];
    await sql`update quick_matches set expires_at = ${new Date(r.deps.now().getTime() + HOUR)} where id = ${qm.id}`;
    expect(await readGuestStream(qm, m1, deps), "the empty case").toEqual({
      available: true, left: 3, active: null, phone: NO_PHONE, videoFixtureId: null, replays: [], replayComingFixtureId: null,
    });

    const shown = await showGuestStreamCode(qm, m1);
    expect(shown, "the match's own code, and nothing beside it").toEqual({ text: captureQrV2Text((await ensureStreamCode(systemAuth(), m1)).qr) });
    expect(await showGuestStreamCode(qm, m1), "a second tap shows the same code").toEqual(shown);
    await phoneScans(shown.text, { at: r.deps.now(), battery: 64 });
    expect((await readGuestStream(qm, m1, deps)).phone).toEqual({ standing: "ready", model: "Pixel 8", battery: 64 });
    expect((await readGuestStream(qm, m2, deps)).phone, "another match has no phone").toEqual(NO_PHONE);

    const started = await startGuestStream(qm, m1, deps);
    expect(started, "a session id and nothing else").toEqual({ sessionId: expect.any(String) });
    const [stored] = await sql<{ expires_at: Date }[]>`select expires_at from quick_matches where id = ${qm.id}`;
    expect(stored!.expires_at.getTime() - r.deps.now().getTime(), "going live keeps the quick match for seven more days").toBe(7 * DAY);
    const settings = await sql<{ auto_stream: boolean }[]>`select auto_stream from fixture_stream_settings where fixture_id = ${m1}`;
    expect(settings, "the automatic start stays off").toEqual([{ auto_stream: false }]);
    expect((await readGuestStream(qm, m1, deps)).active, "waiting for the picture: no end yet").toEqual({
      fixtureId: m1, sessionId: started.sessionId, state: "warming", endsAt: null,
    });

    r.tick(4 * SEC);
    const onAir = await readGuestStream(qm, m2, deps);   // the page may have moved on to the next match
    const { started_at } = await streamRow(started.sessionId);
    expect(onAir).toEqual({
      available: true, left: 2,
      active: { fixtureId: m1, sessionId: started.sessionId, state: "live", endsAt: new Date(started_at!.getTime() + 60 * MIN).toISOString() },
      phone: NO_PHONE, videoFixtureId: m1, replays: [], replayComingFixtureId: null,
    });
    const playing = await guestFixtureVideo(qm, m1, r.deps.now());
    expect(playing.live?.src).toMatch(/^https:\/\/.+\.m3u8$/);
    expect(playing.replay).toEqual([]);

    await stopGuestStream(qm, m1, started.sessionId, deps);
    expect(await readGuestStream(qm, m1, deps), "ended, its recording not ready yet").toMatchObject({ left: 2, active: null, videoFixtureId: null });
    await seedReplay(started.sessionId);
    expect(await readGuestStream(qm, m1, deps)).toMatchObject({ left: 2, active: null, videoFixtureId: m1 });
    const replay = await guestFixtureVideo(qm, m1, r.deps.now());
    expect(replay.live).toBeNull();
    expect(replay.replay).toMatchObject([{ partNo: 1, player: "hls", src: expect.stringMatching(/\.m3u8$/) }]);

    // A second stream, on another match: the newest one with something to play is the one the home shows.
    const second = await goLive(qm, m2);
    expect(await readGuestStream(qm, m1, deps), "starting: nothing of it to play yet").toMatchObject({ left: 1, videoFixtureId: m1 });
    r.tick(4 * SEC);
    expect(await readGuestStream(qm, m1, deps)).toMatchObject({ left: 1, active: { fixtureId: m2, sessionId: second }, videoFixtureId: m2 });
  });

  it("answers exactly the named fields, with nothing of the organisation's balance, destination or code", async () => {
    const { qm, m } = await quickMatch();
    const sessionId = await live(qm, m[0]!);
    const state = await readGuestStream(qm, m[0]!, deps);
    const keys = (o: object) => Object.keys(o).sort();
    expect(keys(state)).toEqual(["active", "available", "left", "phone", "replayComingFixtureId", "replays", "videoFixtureId"]);
    expect(keys(state.active!)).toEqual(["endsAt", "fixtureId", "sessionId", "state"]);
    expect(keys(state.phone)).toEqual(["battery", "model", "standing"]);
    expect(state.active!.sessionId).toBe(sessionId);
  });

  it("the phone reads silent once it stops calling, and its old battery is not shown", async () => {
    const { qm, m } = await quickMatch();
    const { text } = await showGuestStreamCode(qm, m[0]!);
    await phoneScans(text, { at: r.deps.now(), battery: 64 });
    r.tick(10 * MIN);
    expect((await readGuestStream(qm, m[0]!, deps)).phone).toEqual({ standing: "silent", model: "Pixel 8", battery: null });
  });

  it("with no match named, the phone is the streaming match's", async () => {
    const { qm, m } = await quickMatch();
    expect((await readGuestStream(qm, null, deps)).phone, "nothing streaming").toEqual(NO_PHONE);
    await live(qm, m[0]!);
    expect((await readGuestStream(qm, null, deps)).phone).toEqual({ standing: "ready", model: "Pixel 8", battery: null });
  });

  it("the page's own first read is the stored state: it asks the relay nothing, never waits for it and moves nothing along", async () => {
    const { qm, m } = await quickMatch();
    const f = m[0]!;
    expect(await storedGuestStream(qm, f, r.deps.now()), "the empty case").toEqual(await readGuestStream(qm, f, deps));
    const sessionId = await goLive(qm, f);
    r.tick(4 * SEC);   // the picture is there, and nobody has looked yet
    const provider = vi.spyOn(r.ingest, "inputStatus").mockReturnValue(new Promise(() => {}));
    const asked = r.recorder.calls.length;
    expect(await storedGuestStream(qm, f, r.deps.now())).toEqual({
      available: true, left: 2, active: { fixtureId: f, sessionId, state: "warming", endsAt: null },
      phone: { standing: "ready", model: "Pixel 8", battery: null }, videoFixtureId: null, replays: [], replayComingFixtureId: null,
    });
    expect(await streamRow(sessionId), "a page load moves nothing").toMatchObject({ state: "warming" });
    expect([provider.mock.calls.length, r.recorder.calls.length - asked]).toEqual([0, 0]);
    provider.mockRestore();
    const polled = await readGuestStream(qm, f, deps);
    expect(polled.active, "the card's poll does").toMatchObject({ sessionId, state: "live" });
    expect(await storedGuestStream(qm, f, r.deps.now()), "and the next page load has it").toEqual(polled);
  });

  it("a stream that ends on its own is gone from the very read that ends it, and a deleted match's stream still counts", async () => {
    const { qm, m } = await quickMatch();
    const [m1, m2] = m as [string, string];
    await live(qm, m1);
    r.tick(61 * MIN);
    expect(await readGuestStream(qm, m1, deps), "the hour is up").toMatchObject({ left: 2, active: null });
    const second = await live(qm, m2);
    await sql`delete from fixtures where id = ${m2}`;
    expect((await streamRow(second)).fixture_id, "PREMISE: the stream lost its match").toBeNull();
    expect(await readGuestStream(qm, m1, deps)).toMatchObject({ left: 1, active: null, videoFixtureId: null });
  });

  // Ruling R12. How long a recording can still come is the public match page's rule (seazn-video-hold.ts), and its number is read from there.
  it("a replay on its way is named from the end of the stream until it plays, on a page that saw none of it", async () => {
    const { qm, m } = await quickMatch();
    const [m1, m2] = m as [string, string];
    const coming = async () => {
      const { videoFixtureId, replayComingFixtureId } = await storedGuestStream(qm, null, r.deps.now());
      return { plays: videoFixtureId, coming: replayComingFixtureId };
    };
    expect(await coming(), "the empty case").toEqual({ plays: null, coming: null });
    const first = await live(qm, m1);
    expect(await coming(), "on air").toEqual({ plays: m1, coming: null });
    await stopGuestStream(qm, m1, first, deps);
    expect(await coming(), "just stopped").toEqual({ plays: null, coming: m1 });
    r.tick(MIN);
    await seedReplay(first);
    expect(await coming(), "it plays").toEqual({ plays: m1, coming: null });
    // A second match: its replay is on its way while the first one's still plays.
    const second = await live(qm, m2);
    await stopGuestStream(qm, m2, second, deps);
    expect(await coming()).toEqual({ plays: m1, coming: m2 });
    await seedReplay(second);
    expect(await coming()).toEqual({ plays: m2, coming: null });
    expect((await readGuestStream(qm, m1, deps)).replays, "both can be watched, the newest first").toEqual([m2, m1]);
  });

  it("a second stream of the same match has a replay of its own on the way, while the first one's still plays", async () => {
    const { qm, m } = await quickMatch();
    const m1 = m[0]!;
    const seen = async () => {
      const { videoFixtureId, replayComingFixtureId } = await storedGuestStream(qm, null, r.deps.now());
      const { replay } = await guestFixtureVideo(qm, m1, r.deps.now());
      return { plays: videoFixtureId, coming: replayComingFixtureId, parts: replay.length };
    };
    const first = await live(qm, m1);
    await stopGuestStream(qm, m1, first, deps);
    await seedReplay(first);
    expect(await seen(), "the first one's").toEqual({ plays: m1, coming: null, parts: 1 });
    r.tick(MIN);
    const second = await live(qm, m1);
    expect(await seen(), "on air again: a stream is not a replay on its way").toEqual({ plays: m1, coming: null, parts: 1 });
    await stopGuestStream(qm, m1, second, deps);
    expect(await seen(), "the new one is on its way, and the old one still plays").toEqual({ plays: m1, coming: m1, parts: 1 });
    await seedReplay(second);
    expect(await seen(), "both are there").toEqual({ plays: m1, coming: null, parts: 2 });
  });

  it("it stops being named when no recording can come any more, and is never named for a stream that never went live", async () => {
    const { qm, m } = await quickMatch();
    const [m1, m2] = m as [string, string];
    const coming = async () => (await readGuestStream(qm, null, deps)).replayComingFixtureId;
    const sessionId = await live(qm, m1);
    r.tick(20 * MIN);   // counted from the end of the stream, not from its start
    await stopGuestStream(qm, m1, sessionId, deps);
    const endedAt = new Date((await streamRow(sessionId)).ended_at!).getTime();
    const at = (ms: number) => r.tick(endedAt + ms - r.deps.now().getTime());
    at(SEAZN_RECORDING_SHOWN_BY_MS - SEC);
    expect(await coming(), "the last second it can still come").toBe(m1);
    // Set up and cancelled before the picture: it recorded nothing, and says nothing about the stream before it.
    r.tick(-5 * MIN);
    await stopGuestStream(qm, m2, await goLive(qm, m2), deps);
    expect((await streamRowsOf([m2])).sessions, "PREMISE: a second stream, over").toBe(1);
    expect(await coming(), "still the first match's").toBe(m1);
    at(SEAZN_RECORDING_SHOWN_BY_MS);
    expect(await coming(), "no recording can come now").toBeNull();
    at(DAY);
    expect(await coming()).toBeNull();
    // The same match is streamed again: its newest stream speaks for it, not the one no recording can come from any more.
    await stopGuestStream(qm, m1, await live(qm, m1), deps);
    expect(await coming(), "the second stream of the match").toBe(m1);
  });

  it("a live stream that failed may have a recording too, as the player already says; one whose match is gone has no name", async () => {
    const { qm, m } = await quickMatch();
    const sessionId = await live(qm, m[0]!);
    await sql`update fixture_stream_sessions set state = 'failed', ended_at = ${r.deps.now()} where id = ${sessionId}`;
    expect((await storedGuestStream(qm, null, r.deps.now())).replayComingFixtureId).toBe(m[0]);
    await sql`delete from fixtures where id = ${m[0]!}`;
    expect((await storedGuestStream(qm, null, r.deps.now())).replayComingFixtureId).toBeNull();
  });

  it("a stream that never got a picture gives its place back", async () => {
    r = guestRelay({ connectAfterMs: DAY });
    const { qm, m } = await quickMatch();
    await goLive(qm, m[0]!);
    expect(await readGuestStream(qm, m[0]!, deps)).toMatchObject({ left: 2, active: { state: "warming" } });
    r.tick(11 * MIN);
    expect(await readGuestStream(qm, m[0]!, deps)).toMatchObject({ left: 3, active: null });
  });

  it("is not available when the deployment, or the quick matches' own organisation, has Seazn hosting off", async () => {
    const { qm, m } = await quickMatch();
    const available = async () => (await readGuestStream(qm, m[0]!, deps)).available;
    process.env.SEAZN_HOSTED_LIVE = "false";
    try {
      expect(await available()).toBe(false);
    } finally {
      process.env.SEAZN_HOSTED_LIVE = "true";
    }
    const offer = (on: boolean) => sql`
      update org_stream_targets set offered = ${on} where org_id = ${QUICK_MATCH_SYSTEM_ORG_ID} and kind = 'seazn' and archived_at is null`;
    await offer(false);
    try {
      expect(await available()).toBe(false);
    } finally {
      await offer(true);
    }
    expect(await available()).toBe(true);
  });
});

describe.skipIf(!HAS_DB)("a guest reaches their own quick match's matches only", () => {
  it("every function that takes a match refuses another quick match's, a stranger's and a made-up one: 404, nothing written, nothing asked of the relay", async () => {
    const mine = await quickMatch();
    const theirs = await quickMatch();
    const victim = await live(theirs.qm, theirs.m[0]!);
    const before = await streamRowsOf(theirs.m);
    expect(before, "PREMISE: their match has a code and a stream").toEqual({ codes: 1, sessions: 1 });
    const spent: string[] = [];
    __setRateLimitCounterForTests(async (key) => { spent.push(key); return { count: 1, ttlMs: 60_000 }; });
    const asked = r.recorder.calls.length;
    const doors: Record<string, (fixtureId: string) => Promise<unknown>> = {
      readGuestStream: (f) => readGuestStream(mine.qm, f, deps),
      storedGuestStream: (f) => storedGuestStream(mine.qm, f, r.deps.now()),
      showGuestStreamCode: (f) => showGuestStreamCode(mine.qm, f),
      startGuestStream: (f) => startGuestStream(mine.qm, f, deps),
      stopGuestStream: (f) => stopGuestStream(mine.qm, f, victim, deps),
      guestFixtureVideo: (f) => guestFixtureVideo(mine.qm, f, r.deps.now()),
    };
    let checked = 0;
    // Their streaming match, their match with nothing yet, no match at all, and no id at all.
    for (const target of [theirs.m[0]!, theirs.m[1]!, randomUUID(), "not-a-uuid"]) {
      for (const [name, call] of Object.entries(doors)) {
        const refusal = await refusalOf(call(target));
        expect(refusal, `${name} on ${target}`).toMatchObject({ status: 404 });
        checked += 1;
      }
    }
    expect(Object.keys(doors), "the functions that take a match").toHaveLength(6);
    expect(checked).toBe(24);
    expect(await streamRowsOf(theirs.m), "no code and no stream was made").toEqual(before);
    expect(await streamRow(victim), "their stream is still on air").toMatchObject({ state: "live", ended_at: null });
    expect(r.recorder.calls.length, "the relay was asked for nothing").toBe(asked);
    expect(spent, "a refused match spends nothing").toEqual([]);
  });

  it("Stop names a stream of the match it is on: another match's, another quick match's and a made-up one are 404 and keep running", async () => {
    const mine = await quickMatch();
    const theirs = await quickMatch();
    const own = await live(mine.qm, mine.m[0]!);
    const victim = await live(theirs.qm, theirs.m[0]!);
    let checked = 0;
    for (const [fixtureId, sessionId] of [[mine.m[0]!, victim], [mine.m[1]!, own], [mine.m[0]!, randomUUID()], [mine.m[0]!, "nonsense"]] as const) {
      expect(await refusalOf(stopGuestStream(mine.qm, fixtureId, sessionId, deps)), sessionId).toMatchObject({ status: 404 });
      checked += 1;
    }
    expect(checked).toBe(4);
    for (const sid of [own, victim]) expect(await streamRow(sid)).toMatchObject({ state: "live" });
  });
});

describe.skipIf(!HAS_DB)("what a guest is told when it is refused", () => {
  const start = (qm: QuickMatchRow, f: string, d: SessionDeps = r.deps) => startGuestStream(qm, f, () => d);
  /** The whole of a refusal, so a field nobody expected is a red. */
  const told = (e: unknown) => {
    const { status, code, extra } = e as { status: number; code?: string; extra?: unknown };
    return { status, code, extra };
  };

  it("the seven refusals the page tells apart keep their code and carry nothing else", async () => {
    const seen: Record<string, unknown> = {};
    const { qm, m } = await quickMatch();
    const [m1, m2, m3] = m as [string, string, string];
    seen.phone_not_paired = await refusalOf(start(qm, m1));
    const { text } = await showGuestStreamCode(qm, m3);
    await phoneScans(text, { at: r.deps.now() });
    r.tick(10 * MIN);
    seen.phone_not_responding = await refusalOf(start(qm, m3));

    const roomy = r.ingest.storage;
    r.ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: 10, videoCount: 0 };
    seen.storage_exhausted = await refusalOf(goLive(qm, m1));
    r.ingest.storage = roomy;

    let sid = await live(qm, m1);
    seen.active_session = await refusalOf(start(qm, m1));
    seen.trial_busy = await refusalOf(goLive(qm, m2));
    for (const next of [m1, m1]) {
      await stopGuestStream(qm, m1, sid, deps);
      sid = await live(qm, next);
    }
    await stopGuestStream(qm, m1, sid, deps);
    seen.trial_used = await refusalOf(goLive(qm, m2));

    const others = [];
    for (let i = 0; i < 4; i++) others.push(await quickMatch());
    for (const o of others.slice(0, 3)) await goLive(o.qm, o.m[0]!);
    seen.courts_at_once = await refusalOf(goLive(others[3]!.qm, others[3]!.m[0]!));

    const codes = ["trial_used", "trial_busy", "courts_at_once", "storage_exhausted", "phone_not_paired", "phone_not_responding", "active_session"];
    expect(Object.keys(seen).sort(), "all seven were reached").toEqual([...codes].sort());
    for (const code of codes) {
      expect(told(seen[code]), code).toEqual({ status: 409, code, extra: undefined });
      expect((seen[code] as Error).message, `${code}: no plan, no figure`).not.toMatch(/organi[sz]ation|plan|credit|\d/i);
    }
  });

  it("anything else is one plain answer: no code, wording or fault of the inside reaches the guest", async () => {
    const { qm, m } = await quickMatch();
    const { text } = await showGuestStreamCode(qm, m[0]!);
    await phoneScans(text, { at: r.deps.now() });
    const secret = "postgres://admin:hunter2@db.internal";
    const broken: SessionDeps = { ...r.deps, now: () => { throw new Error(secret); } };
    const kek = process.env.RELAY_KEK;

    process.env.SEAZN_HOSTED_LIVE = "false";
    const off = await refusalOf(start(qm, m[0]!)).finally(() => { process.env.SEAZN_HOSTED_LIVE = "true"; });
    delete process.env.RELAY_KEK;
    const noKey = await refusalOf(showGuestStreamCode(qm, m[1]!)).finally(() => { process.env.RELAY_KEK = kek; });
    const faults = { off, noKey, start: await refusalOf(start(qm, m[0]!, broken)), read: await refusalOf(readGuestStream(qm, m[0]!, () => broken)),
      stop: await refusalOf(stopGuestStream(qm, m[0]!, await live(qm, m[0]!), () => broken)) };

    expect(told(faults.off), "a refusal").toEqual({ status: 409, code: "stream_unavailable", extra: undefined });
    for (const k of ["noKey", "start", "read", "stop"] as const) {
      expect(told(faults[k]), `${k}: a fault`).toEqual({ status: 503, code: "stream_unavailable", extra: undefined });
    }
    let checked = 0;
    for (const e of Object.values(faults)) {
      expect((e as Error).message).not.toMatch(/hunter2|RELAY_KEK|seazn|organi[sz]ation/i);
      checked += 1;
    }
    expect(checked).toBe(5);
    expect((faults.start as Error).cause, "the inside goes to the error report, for us").toMatchObject({ message: secret });
  });

  it("code and Go live share ten a minute per quick match, then 429 with when to come back; Stop has its own, so filming can always be ended", async () => {
    const { qm, m } = await quickMatch();
    const other = await quickMatch();
    const counts = new Map<string, number>();
    __setRateLimitCounterForTests(async (stored) => {
      const key = stored.replace(/^rl:/, "");
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return { count: counts.get(key)!, ttlMs: 42_000 };
    });
    const sid = await live(qm, m[0]!);   // a code and a start
    expect(counts.get(`qm-stream:${qm.id}`), "two taps, one bucket").toBe(2);
    for (let i = 3; i <= 10; i++) await showGuestStreamCode(qm, m[0]!);
    let refused = 0;
    for (const call of [() => showGuestStreamCode(qm, m[0]!), () => startGuestStream(qm, m[0]!, deps)]) {
      expect(await refusalOf(call())).toMatchObject({ status: 429, headers: { "Retry-After": "42" } });
      refused += 1;
    }
    expect(refused).toBe(2);
    await readGuestStream(qm, m[0]!, deps);
    expect(counts.get(`qm-stream:${qm.id}`), "a read is not a tap").toBe(12);

    expect(await streamRow(sid), "PREMISE: still filming").toMatchObject({ state: "live" });
    await stopGuestStream(qm, m[0]!, sid, deps);
    expect(await streamRow(sid), "the other bucket is used up, and Stop still stops").toMatchObject({ state: "completed" });
    expect(counts.get(`qm-stream:${qm.id}`), "Stop spent nothing of it").toBe(12);
    await showGuestStreamCode(other.qm, other.m[0]!);
    expect(counts.get(`qm-stream:${other.qm.id}`), "another quick match has its own").toBe(1);
  });
});

describe.skipIf(!HAS_DB)("Stop is always there for the stream that is running", () => {
  it("only a Stop of the match's running stream spends the limit: ten junk ones cannot block the real one, and an ended one is free", async () => {
    const { qm, m } = await quickMatch();
    const other = await quickMatch();
    const sid = await live(qm, m[0]!);
    const theirs = await live(other.qm, other.m[0]!);
    const spent: string[] = [];
    const limit = (count: () => number) => __setRateLimitCounterForTests(async (key) => {
      spent.push(key.replace(/^rl:/, ""));
      return { count: count(), ttlMs: 42_000 };
    });
    limit(() => spent.length);
    let junk = 0;
    for (const id of [...Array.from({ length: 10 }, () => randomUUID()), theirs, "nonsense"]) {
      expect(await refusalOf(stopGuestStream(qm, m[0]!, id, deps)), id).toMatchObject({ status: 404 });
      junk += 1;
    }
    expect(junk).toBe(12);
    expect(spent, "a Stop of nothing costs nothing").toEqual([]);

    limit(() => 11);
    expect(await refusalOf(stopGuestStream(qm, m[0]!, sid, deps)), "the limit itself stands").toMatchObject({ status: 429, headers: { "Retry-After": "42" } });
    expect(await streamRow(sid), "refused, so still on air").toMatchObject({ state: "live" });

    spent.length = 0;
    limit(() => spent.length);
    await stopGuestStream(qm, m[0]!, sid, deps);
    expect(await streamRow(sid)).toMatchObject({ state: "completed" });
    for (let i = 0; i < 12; i++) await stopGuestStream(qm, m[0]!, sid, deps);
    expect(spent, "one stream stopped, one spent; the twelve after it are free").toEqual([`qm-stream-stop:${qm.id}`]);
    expect(await streamRow(theirs), "another quick match's stream runs on").toMatchObject({ state: "live" });
  });

  it("a late Stop of a stream that has ended is done already, and the match's next stream runs on", async () => {
    const { qm, m } = await quickMatch();
    const first = await live(qm, m[0]!);
    await stopGuestStream(qm, m[0]!, first, deps);
    const second = await live(qm, m[0]!);
    const before = { first: await streamRow(first), second: await streamRow(second) };
    const asked = r.recorder.calls.length;
    await stopGuestStream(qm, m[0]!, first, deps);
    expect({ first: await streamRow(first), second: await streamRow(second) }, "nothing moved").toEqual(before);
    expect(before.second, "PREMISE: the next stream is on air").toMatchObject({ state: "live", ended_at: null });
    expect(r.recorder.calls.length, "the relay was asked for nothing").toBe(asked);
  });
});

describe.skipIf(!HAS_DB)("many people reading one stream ask the provider once", () => {
  const CROWD = 20;
  const crowd = (qm: QuickMatchRow, f: string) => Promise.all(Array.from({ length: CROWD }, () => readGuestStream(qm, f, deps)));
  /** A stream whose picture nobody has seen, just past its five minutes, its phone still calling: every read finds the end due. */
  async function overdue(connectAfterMs: number) {
    r = guestRelay({ connectAfterMs });
    const { qm, m } = await quickMatch();
    const sessionId = await goLive(qm, m[0]!);
    r.tick(5 * MIN + SEC);
    await phoneScans((await showGuestStreamCode(qm, m[0]!)).text, { at: r.deps.now() });
    return { qm, f: m[0]!, sessionId };
  }

  it("at the end of the wait: twenty at once cost one read, and that read ends the stream", async () => {
    const { qm, f, sessionId } = await overdue(DAY);
    const real = r.ingest.inputStatus.bind(r.ingest);
    const asked = vi.spyOn(r.ingest, "inputStatus").mockImplementation(async (...a) => {
      await new Promise((done) => setTimeout(done, 200));   // a provider that takes its time: all twenty are here before it answers
      return real(...a);
    });
    const answers = await crowd(qm, f);
    expect(answers).toHaveLength(CROWD);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(await streamRow(sessionId)).toMatchObject({ state: "failed" });
    expect(await readGuestStream(qm, f, deps), "its place is given back").toMatchObject({ left: 3, active: null });
  });

  it("while the read fails: still one a window, however many ask; and the first read that answers finds the picture", async () => {
    const { qm, f, sessionId } = await overdue(MIN);   // the picture came after a minute, and nobody has looked since
    const asked = vi.spyOn(r.ingest, "inputStatus").mockRejectedValue(new Error("cloudflare input status: HTTP 429"));
    let windows = 0;
    for (; windows < 3; windows++) {
      await crowd(qm, f);
      await crowd(qm, f);   // the window has not moved on: these ask nothing
      expect(asked, `window ${windows + 1}`).toHaveBeenCalledTimes(windows + 1);
      expect(await streamRow(sessionId), "an unknown ends nothing").toMatchObject({ state: "warming" });
      r.tick(5 * SEC);
    }
    expect(windows).toBe(3);
    asked.mockRestore();
    expect((await readGuestStream(qm, f, deps)).active).toMatchObject({ sessionId, state: "live" });
  });
});

describe.skipIf(!HAS_DB)("a quick match that is deleted while it streams", () => {
  const save = async (qm: QuickMatchRow): Promise<string> => {
    const userId = await rigUser();
    await sql`update quick_matches set saved_by_user_id = ${userId}, expires_at = null where id = ${qm.id}`;
    return userId;
  };
  const exists = async (qm: QuickMatchRow) => (await sql`select 1 from quick_matches where id = ${qm.id}`).length === 1;

  it("the saver's Delete stops the stream, then deletes; a stranger's Delete stops nothing", async () => {
    const { qm, m } = await quickMatch();
    const bystander = await quickMatch();
    const sid = await live(qm, m[0]!);
    const theirs = await live(bystander.qm, bystander.m[0]!);
    const owner = await save(qm);
    expect(await refusalOf(deleteSavedQuickMatch(await rigUser(), qm.id, deps))).toMatchObject({ status: 404, code: QUICK_MATCH_ERRORS.NOT_IN_ACCOUNT });
    expect(await streamRow(sid), "a stranger cannot stop it either").toMatchObject({ state: "live" });
    await deleteSavedQuickMatch(owner, qm.id, deps);
    expect(await exists(qm)).toBe(false);
    expect(await streamRow(sid), "stopped, not left running without its match").toMatchObject({ state: "completed", ended_at: expect.any(Date) });
    expect(await streamRow(theirs), "another quick match's stream runs on").toMatchObject({ state: "live" });
  });

  it("a stop that fails, or a relay that cannot be built, is logged and does not hold the delete back", async () => {
    const failing: Record<string, () => SessionDeps> = {
      "the provider is down": () => ({ ...r.deps, now: () => { throw new Error("the provider is down"); } }),
      "a setting is missing": () => { throw new Error("CLOUDFLARE_ACCOUNT_ID is not set"); },
    };
    let checked = 0;
    for (const [why, broken] of Object.entries(failing)) {
      const { qm, m } = await quickMatch();
      const sid = await live(qm, m[0]!);
      const owner = await save(qm);
      sink.logged.length = 0;   // the start named the stream too: only what the delete logs counts
      await deleteSavedQuickMatch(owner, qm.id, broken);
      expect(await exists(qm), why).toBe(false);
      expect(JSON.stringify(sink.logged), `${why}: the stream left behind is named`).toContain(sid);
      checked += 1;
    }
    expect(checked).toBe(2);
  });

  it("stopping a quick match's streams twice, or with none, is nothing to stop", async () => {
    const { qm, m } = await quickMatch();
    await stopQuickMatchStreams(qm.competitionId, deps);
    const sid = await live(qm, m[0]!);
    await stopQuickMatchStreams(qm.competitionId, deps);
    const ended = await streamRow(sid);
    expect(ended).toMatchObject({ state: "completed" });
    await stopQuickMatchStreams(qm.competitionId, deps);
    expect(await streamRow(sid)).toEqual(ended);
  });
});
