// Stage A Task 8: one replay per match. A session whose recording came in two parts (a phone drop longer than the input's 180 s
// recording timeout) moves to the replay host as ONE copy, joined by the RecordingJoiner (here its fake), carried by the earliest
// part; the other part waits and then leaves the list, and no part's recording is deleted before the joined copy is verified.
//
// Fix round 1 (the review's C1, C2, I1-I3, I5): no part moves before its input is fully discovered, and none is deleted unless the
// lead's copy holds it; a joined copy is checked against its parts' own figures, never written over them; the job's key moves only
// on a FAILED join; every join is bounded (the deadline, a lost copy, three attempts); and when the join is given up — or cannot
// run — every part moves on its own.
//
// Every session comes from the REAL producer (_seazn-session-rig.ts: Go live, the playing beat, Stop), its recordings are the
// Cloudflare fake's under the session's output input, and discovery is the real one. The clock is the test's. The expected values are
// the rulings' literals: 15 min between polls, 60 min after verification for the delete (G-D), min(2^n, 60) min of backoff, a join
// deadline of 2 h plus 15 min, three join attempts.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): the move never reads a sport rule; the rig rides `generic`.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { FakeIngest } from "@/server/relay/fakes";
import { createPlaybackTokenCache } from "@/server/video/cf-playback";
import { FAKE_REPLAY_LENGTH_SECONDS, FakeReplayHost } from "@/server/video/replay-fake";
import { FakeRecordingJoiner } from "@/server/video/replay-join-fake";
import { installSeaznEnv, live, seaznRig, stopAndSettle } from "@/server/video/__tests__/_seazn-session-rig";
import { type SeaznReplayDeps, discoverSeaznRecordings, moveSeaznRecordings } from "../seazn-replays";
import { isCurrentJoinKey, joinedReplaySource, partsOf } from "../seazn-replay-join";

const HAS_DB = !!process.env.DATABASE_URL;
const MIN = 60_000;
const BUDGET = 8_000;
/** Each part half the fake host's copy length, so the joined copy (the fake's one length) matches the parts added. */
const HALF = FAKE_REPLAY_LENGTH_SECONDS / 2;
/** The join's deadline and margin (config.ts: 2 h, 15 min). */
const OVERDUE = (2 * 60 + 15) * MIN;

installSeaznEnv("t8-join");
beforeEach(() => { vi.stubEnv("SEAZN_HOSTED_REPLAY", "true"); });

async function world(o: { finishOnSecondCall?: boolean; joiner?: null } = {}) {
  const r = await seaznRig();
  const ingest = r.deps.drivers.ingest as FakeIngest;
  const host = new FakeReplayHost();
  const joiner = new FakeRecordingJoiner(o);
  const deps: SeaznReplayDeps = { ingest, replay: host, tokenCache: createPlaybackTokenCache(), joiner: o.joiner === null ? null : joiner };
  return { ...r, ingest, host, joiner, replayDeps: deps };
}
type World = Awaited<ReturnType<typeof world>>;
interface Rec { at: number; duration?: number; height?: number; inProgress?: boolean }

/** A session on the Seazn destination that recorded `recs` on its output input, then ended; the recordings are ADDED to the fake
 *  in the order given, which need not be their start order. Returns the ids in that order. */
async function endedWith(w: World, fixtureId: string, recs: (base: number) => Rec[]) {
  const sid = await live(w, fixtureId, w.seazn);
  const [out] = await sql<{ uid: string }[]>`
    select i.ingest_input_id as uid from fixture_stream_inputs i join fixture_stream_sessions s on s.id = i.session_id
     where s.id = ${sid} and i.role = case s.mode when 'composed' then 'programme' else 'camera' end`;
  expect(out?.uid, "PREMISE: the output input has a uid").toBeTruthy();
  const ids = recs(w.deps.now().getTime()).map((rec, k) => {
    const videoId = `v-${k}-${randomUUID()}`;
    w.ingest.addVideo({ videoId, inputId: out!.uid, createdAt: new Date(rec.at).toISOString(), inProgress: rec.inProgress ?? false,
      ...(rec.inProgress ? { state: "inprogress" } : {}), durationSeconds: rec.duration ?? HALF, height: rec.height ?? 1080 });
    return videoId;
  });
  await stopAndSettle(w, fixtureId, sid);
  const [{ ended_at }] = await sql<{ ended_at: Date }[]>`select ended_at from fixture_stream_sessions where id = ${sid}`;
  await sql`update fixtures set finished_at = ${new Date(ended_at)} where id = ${fixtureId}`;
  return { sid, ids, t0: new Date(ended_at).getTime() + 15 * MIN };
}
/** The common case: a first part, a 4-minute drop, a second part — added to the fake SECOND FIRST, so start order is proven. */
async function droppedFor4Minutes(w: World, fixtureId: string) {
  const s = await endedWith(w, fixtureId, (base) => [{ at: base + HALF * 1000 + 4 * MIN }, { at: base }]);
  return { ...s, first: s.ids[1]!, second: s.ids[0]! };
}
const discover = (w: World, now: number) => discoverSeaznRecordings(w.replayDeps, { now: new Date(now), budgetMs: BUDGET, orgIds: [w.auth.orgId] });
const move = (w: World, now: number) => moveSeaznRecordings(w.replayDeps, { now: new Date(now), budgetMs: BUDGET, orgIds: [w.auth.orgId] });
interface Row {
  id: string; cf_video_id: string; part_no: number; state: string; bunny_video_id: string | null; attempts: number; next_attempt_at: Date;
  verified_at: Date | null; cf_deleted_at: Date | null; bunny_cleaned_at: Date | null; deleted_at: Date | null; deleted_reason: string | null;
  cf_duration_seconds: number | null; cf_height: number | null;
  join_key: string | null; join_uids: string[] | null; join_video_id: string | null; join_attempts: number;
}
const rowOf = async (cf: string) => (await sql<Row[]>`select * from fixture_video_replays where cf_video_id = ${cf}`)[0]!;
const ms = (d: Date | null) => (d === null ? null : new Date(d).getTime());
/** Every Cloudflare delete the move asks for, by id. */
const deletes = (w: World) => vi.spyOn(w.ingest, "deleteVideo");

describe.skipIf(!HAS_DB)("Stage A Task 8 — one replay per match, on the fakes", () => {
  it("one part moves unchanged: the joiner is never asked, the recording's own download is fetched, no video is made", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await endedWith(w, f, (base) => [{ at: base, duration: FAKE_REPLAY_LENGTH_SECONDS }]);
    const fetch = vi.spyOn(w.host, "fetchFromUrl");
    expect(await discover(w, s.t0)).toMatchObject({ discovered: 1 });
    expect(await move(w, s.t0)).toMatchObject({ moved: 3, failed: 0 });   // found→downloading→fetching→encoding
    const row = await rowOf(s.ids[0]!);
    expect([row.state, row.cf_duration_seconds, row.cf_height, row.join_key]).toEqual(["encoding", FAKE_REPLAY_LENGTH_SECONDS, 1080, null]);
    expect(w.joiner.calls, "the joiner is never asked for one part").toEqual([]);
    expect(w.host.videosMade, "no join video").toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(w.ingest.downloadCalls, "the recording's own download").toEqual([s.ids[0]]);
    expect(new URL(w.host.sourceOf(row.bunny_video_id!)!).pathname).toContain(s.ids[0]!);
    // The join source is asked only for two parts or more (final review M5): one part is a caller's bug, refused before the
    // joiner is reached.
    const parts = await partsOf(sql, s.sid);
    expect(parts.map((p) => p.uid)).toEqual([s.ids[0]]);
    const join = vi.spyOn(w.joiner, "join");
    await expect(joinedReplaySource(parts, w.joiner, { jobKey: "k", videoId: "v" })).rejects.toThrow(RangeError);
    expect(join).not.toHaveBeenCalled();
  });

  it("Review Focus 4: two parts after a 4-minute drop become one replay in start order — the earliest carries the joined copy, the other leaves the list", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    const fetch = vi.spyOn(w.host, "fetchFromUrl");
    expect(await discover(w, s.t0)).toMatchObject({ discovered: 2 });
    const parts = await partsOf(sql, s.sid);
    expect(parts.map((p) => p.uid), "partsOf: start order, not listing order").toEqual([s.first, s.second]);

    // First sweep: the lead makes the job's video and starts ONE job (fetching), the follower waits for the 15-minute backstop.
    await move(w, s.t0);
    expect(w.joiner.calls.map((c) => c.uids), "one job, the parts in start order").toEqual([[s.first, s.second]]);
    const key = w.joiner.calls[0]!.jobKey;
    expect(w.joiner.partsOf(key)!.map((p) => [p.uid, p.durationSeconds])).toEqual([[s.first, HALF], [s.second, HALF]]);
    let lead = await rowOf(s.first);
    let follower = await rowOf(s.second);
    expect([lead.state, lead.bunny_video_id, lead.part_no, lead.join_key, lead.join_uids, lead.join_video_id])
      .toEqual(["fetching", null, 1, key, [s.first, s.second], w.joiner.calls[0]!.videoId]);
    expect([follower.state, ms(follower.next_attempt_at)]).toEqual(["found", s.t0 + 15 * MIN]);
    expect(fetch, "no part is fetched on its own").not.toHaveBeenCalled();

    // Next sweep: the same job (the same key), now done — the lead holds the one joined copy; its OWN figures are untouched (C2).
    await move(w, s.t0 + MIN);
    expect(w.joiner.calls.map((c) => c.jobKey), "a sweep retry finds the same job").toEqual([key, key]);
    lead = await rowOf(s.first);
    expect([lead.state, lead.cf_duration_seconds, lead.cf_height, lead.bunny_video_id]).toEqual(["encoding", HALF, 1080, lead.join_video_id]);
    expect(w.host.videoIds(), "ONE copy on the host").toEqual([lead.bunny_video_id]);
    expect((await w.host.video(lead.bunny_video_id!)).title).toBe(`seazn:${s.sid}:${s.first}`);

    // The copy passes the check against the parts added: the lead is playable, the follower leaves the list as a joined part. The
    // follower is due 5 minutes after the check, so it carries the LEAD's verified_at, not the time of its own sweep.
    w.host.advance(lead.bunny_video_id!);
    const v = s.t0 + MIN + 15 * MIN;
    await sql`update fixture_video_replays set next_attempt_at = ${new Date(v + 5 * MIN)} where cf_video_id = ${s.second}`;
    expect(await move(w, v)).toMatchObject({ playable: 1, failed: 0 });
    expect((await rowOf(s.second)).state, "not yet due").toBe("found");
    await move(w, v + 5 * MIN);
    lead = await rowOf(s.first);
    follower = await rowOf(s.second);
    expect([lead.state, ms(lead.verified_at)]).toEqual(["playable", v]);
    expect([follower.state, ms(follower.verified_at), follower.deleted_at, follower.deleted_reason, follower.bunny_video_id])
      .toEqual(["deleted", v, null, null, null]);
    const listed = await sql<{ part_no: number; bunny_video_id: string }[]>`
      select r.part_no, r.bunny_video_id from fixture_video_replays r where r.fixture_id = ${f} and r.state = 'playable'`;
    expect(listed, "one replay for the match").toEqual([{ part_no: 1, bunny_video_id: lead.bunny_video_id }]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("C1: while a later part is still recording, no part moves — the first waits, then both are joined once the input is complete", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await endedWith(w, f, (base) => [{ at: base }, { at: base + HALF * 1000 + 4 * MIN, inProgress: true }]);
    const [first, second] = s.ids as [string, string];
    expect(await discover(w, s.t0)).toMatchObject({ discovered: 1 });
    await move(w, s.t0);
    const waiting = await rowOf(first);
    expect([waiting.state, ms(waiting.next_attempt_at)], "the lone known part waits a minute, never moves alone").toEqual(["found", s.t0 + MIN]);
    expect([w.ingest.downloadCalls, w.joiner.calls, w.host.videosMade]).toEqual([[], [], 0]);

    w.ingest.updateVideo(second, { inProgress: false, state: "ready" });
    expect(await discover(w, s.t0 + MIN)).toMatchObject({ discovered: 1 });
    await move(w, s.t0 + MIN);
    expect(w.joiner.calls.map((c) => c.uids), "both parts, joined").toEqual([[first, second]]);
  });

  it("a part whose input is never marked discovered still moves: 120 min after it was found it moves on its own, with a warn by id", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    // The second recording never finishes, so the input is never marked discovered.
    const s = await endedWith(w, f, (base) => [{ at: base, duration: FAKE_REPLAY_LENGTH_SECONDS }, { at: base + HALF * 1000 + 4 * MIN, inProgress: true }]);
    const first = s.ids[0]!;
    await discover(w, s.t0);
    await sql`update fixture_video_replays set created_at = ${new Date(s.t0)} where cf_video_id = ${first}`;
    const warn = vi.spyOn(log, "warn");
    await move(w, s.t0 + 119 * MIN);
    expect((await rowOf(first)).state, "inside the bound: it waits").toBe("found");
    expect(warn).not.toHaveBeenCalled();
    await move(w, s.t0 + 120 * MIN);
    const row = await rowOf(first);
    expect([row.state, row.join_key], "past it: its own copy").toEqual(["encoding", null]);
    expect(new URL(w.host.sourceOf(row.bunny_video_id!)!).pathname).toContain(first);
    expect(w.joiner.calls).toEqual([]);
    expect(warn.mock.calls.map((c) => c[0])).toContainEqual({ replayId: row.id });
  });

  it("a malformed join config moves each part on its own — the join given up, never the 30-day backoff", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    w.replayDeps = { ...w.replayDeps, get joiner(): never { throw new Error("REPLAY_JOIN_APP must be an app of its own, not the relay's"); } };
    await discover(w, s.t0);
    await move(w, s.t0);
    const lead = await rowOf(s.first);
    expect([lead.state, lead.join_attempts, lead.attempts]).toEqual(["encoding", 3, 0]);
    await move(w, s.t0 + 15 * MIN);
    expect((await rowOf(s.second)).state, "the follower too, on its own").toBe("encoding");
    expect(w.host.videosMade, "no join video").toBe(0);
  });

  it("C1: a late part outside the lead's copy (the lead moved alone and was verified) is never deleted uncopied — it moves on its own", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await endedWith(w, f, (base) => [{ at: base, duration: FAKE_REPLAY_LENGTH_SECONDS }]);
    const lone = s.ids[0]!;
    await discover(w, s.t0);
    await move(w, s.t0);
    w.host.advance((await rowOf(lone)).bunny_video_id!);
    await move(w, s.t0 + 15 * MIN);
    expect((await rowOf(lone)).state, "PREMISE: the lone part moved alone and was verified").toBe("playable");
    // A late part appears (the reviewer's scenario): a row the lead's copy does not hold.
    const late = `v-late-${randomUUID()}`;
    const [out] = await sql<{ uid: string }[]>`
      select ingest_input_id as uid from fixture_stream_inputs where session_id = ${s.sid} and ingest_input_id is not null limit 1`;
    w.ingest.addVideo({ videoId: late, inputId: out!.uid, createdAt: new Date(s.t0).toISOString(), inProgress: false, durationSeconds: FAKE_REPLAY_LENGTH_SECONDS, height: 1080 });
    await sql`
      insert into fixture_video_replays (org_id, session_id, fixture_id, cf_video_id, recorded_at, part_no, state, state_at, next_attempt_at, cf_duration_seconds, cf_height)
      select org_id, session_id, fixture_id, ${late}, recorded_at + interval '1 hour', 2, 'found', ${new Date(s.t0 + 16 * MIN)}, ${new Date(s.t0 + 16 * MIN)}, cf_duration_seconds, cf_height
        from fixture_video_replays where cf_video_id = ${lone}`;
    const del = deletes(w);
    await move(w, s.t0 + 16 * MIN);
    const row = await rowOf(late);
    expect([row.state, row.deleted_at, row.verified_at], "it moves on its own: its own copy, never a joined deletion").toEqual(["encoding", null, null]);
    expect(new URL(w.host.sourceOf(row.bunny_video_id!)!).pathname).toContain(late);
    expect(del.mock.calls.map((c) => c[0]), "its recording is not deleted").not.toContain(late);
  });

  it("C2: a joined copy that fails its check retries and passes — checked against the parts' own figures, which are never overwritten", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    await move(w, s.t0);
    await move(w, s.t0 + MIN);
    const first = await rowOf(s.first);
    w.host.fail(first.bunny_video_id!);
    await move(w, s.t0 + 16 * MIN);
    let lead = await rowOf(s.first);
    expect([lead.state, lead.join_attempts, lead.bunny_video_id], "failed: a join attempt counted, the copy removed").toEqual(["failed", 1, null]);
    expect([lead.cf_duration_seconds, (await rowOf(s.second)).cf_duration_seconds], "each part keeps its own length").toEqual([HALF, HALF]);
    await move(w, s.t0 + 17 * MIN);   // the retry: a new job
    await move(w, s.t0 + 18 * MIN);   // done
    lead = await rowOf(s.first);
    expect([lead.state, w.joiner.jobKeys().length]).toEqual(["encoding", 2]);
    w.host.advance(lead.bunny_video_id!);
    expect(await move(w, s.t0 + 33 * MIN)).toMatchObject({ playable: 1 });
    expect((await rowOf(s.first)).state, "the retry passes its check").toBe("playable");
  });

  it("I1: a transient failure never moves the job's key — the same job is asked again, no second video is made", async () => {
    const w = await world({ finishOnSecondCall: false });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    const real = w.joiner.join.bind(w.joiner);
    vi.spyOn(w.joiner, "join").mockRejectedValueOnce(Object.assign(new Error("fly: 503"), { name: "FlyApiError" })).mockImplementation(real);
    expect(await move(w, s.t0)).toMatchObject({ failed: 1 });
    let lead = await rowOf(s.first);
    expect([lead.attempts, lead.join_attempts, ms(lead.next_attempt_at)], "the row's backoff, not a join attempt").toEqual([1, 0, s.t0 + MIN]);
    const key = lead.join_key;
    await move(w, s.t0 + MIN);
    lead = await rowOf(s.first);
    expect([lead.join_key, w.joiner.jobKeys(), w.host.videosMade, w.joiner.discarded]).toEqual([key, [key], 1, []]);
  });

  it("I1: a failed join retries as a NEW job — the old job discarded and its video removed first; no part touched", async () => {
    const w = await world({ finishOnSecondCall: false });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    const del = deletes(w);
    await discover(w, s.t0);
    await move(w, s.t0);
    const k1 = w.joiner.calls[0]!.jobKey;
    const v1 = w.joiner.calls[0]!.videoId;
    w.joiner.fail(k1, "upload_refused");
    expect(await move(w, s.t0 + MIN)).toMatchObject({ failed: 1 });
    const lead = await rowOf(s.first);
    expect([lead.state, lead.attempts, lead.join_attempts, ms(lead.next_attempt_at)], "a join attempt, backed off 2 min").toEqual(["fetching", 0, 1, s.t0 + 3 * MIN]);
    expect((await rowOf(s.second)).state, "the follower is untouched").toBe("found");

    await move(w, s.t0 + 2 * MIN);
    expect(w.joiner.calls, "before the backoff: not asked again").toHaveLength(2);
    await move(w, s.t0 + 3 * MIN);
    const k2 = w.joiner.calls[2]!.jobKey;
    expect(k2, "a new job").not.toBe(k1);
    // Final review M8: the job route trades only the current job's token; the earlier attempt's is dead.
    expect(await isCurrentJoinKey(sql, s.sid, k2), "the current job").toBe(true);
    expect(await isCurrentJoinKey(sql, s.sid, k1), "the earlier attempt's job").toBe(false);
    expect(await isCurrentJoinKey(sql, randomUUID(), k2), "another session").toBe(false);
    expect(w.joiner.discarded, "the old job discarded").toEqual([k1]);
    expect(w.host.videoIds(), "the old job's video removed; the new job's made").toEqual([w.joiner.calls[2]!.videoId]);
    expect(w.host.videoIds()).not.toContain(v1);
    w.joiner.finish(k2);
    await move(w, s.t0 + 4 * MIN);
    expect((await rowOf(s.first)).state, "the retry carries the joined copy").toBe("encoding");
    expect(del).not.toHaveBeenCalled();
  });

  it("I2: a job still in progress past its deadline is a failed attempt — the next attempt is a new job and the stuck one is stopped", async () => {
    const w = await world({ finishOnSecondCall: false });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    await move(w, s.t0);
    const k1 = w.joiner.calls[0]!.jobKey;
    await move(w, s.t0 + OVERDUE);
    expect((await rowOf(s.first)).join_attempts, "at the deadline and margin: still in time").toBe(0);
    await move(w, s.t0 + OVERDUE + MIN);
    expect((await rowOf(s.first)).join_attempts, "past it: a failed attempt").toBe(1);
    await move(w, s.t0 + OVERDUE + 3 * MIN);
    expect([w.joiner.discarded, w.joiner.isRunning(k1), w.joiner.jobKeys().length]).toEqual([[k1], false, 2]);
  });

  it("I3: a joined copy lost on the host is a failed attempt — the next is a new job", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    await move(w, s.t0);
    await move(w, s.t0 + MIN);
    await w.host.remove((await rowOf(s.first)).bunny_video_id!);
    await move(w, s.t0 + 16 * MIN);
    const lead = await rowOf(s.first);
    expect([lead.state, lead.join_attempts, lead.bunny_video_id]).toEqual(["found", 1, null]);
    await move(w, s.t0 + 17 * MIN);
    expect(w.joiner.jobKeys(), "a new job").toHaveLength(2);
  });

  it("I5: after three failed joins every part moves on its own, one replay each — the last job stopped, its video removed", async () => {
    const w = await world({ finishOnSecondCall: false });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    const fetch = vi.spyOn(w.host, "fetchFromUrl");
    await discover(w, s.t0);
    let t = s.t0;
    for (let n = 1; n <= 3; n++) {
      await move(w, t);                                             // the job starts
      w.joiner.fail(w.joiner.jobKeys().at(-1)!, "upload_refused");
      await move(w, t + MIN);                                       // its failure is answered
      t += MIN + 2 ** n * MIN;
    }
    const lead = await rowOf(s.first);
    expect([lead.join_attempts, lead.join_key, lead.join_uids, lead.join_video_id], "given up").toEqual([3, null, null, null]);
    expect(w.joiner.jobKeys(), "three jobs, never a fourth").toHaveLength(3);
    expect(lead.state, "the lead moved on its own at once").toBe("encoding");
    await move(w, s.t0 + 60 * MIN);
    expect((await rowOf(s.second)).state, "the follower too").toBe("encoding");
    expect(fetch.mock.calls.map((c) => new URL(c[0].url).pathname).map((p) => (p.includes(s.first) ? "first" : p.includes(s.second) ? "second" : "?")).sort())
      .toEqual(["first", "second"]);
    expect(w.host.videoIds().sort(), "only the two own copies stay").toEqual([lead.bunny_video_id, (await rowOf(s.second)).bunny_video_id].sort());
    expect(w.joiner.discarded).toContain(w.joiner.jobKeys()[2]);
  });

  it("I5: a failure no attempt can do better (a part over the download limit) gives the join up at once", async () => {
    const w = await world({ finishOnSecondCall: false });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    await move(w, s.t0);
    w.joiner.fail(w.joiner.jobKeys()[0]!, "part_over_download_limit", true);
    await move(w, s.t0 + MIN);
    const lead = await rowOf(s.first);
    expect([lead.join_attempts, lead.state, w.joiner.jobKeys().length]).toEqual([3, "encoding", 1]);
  });

  it("I5: with no joiner configured every part moves on its own — the joiner's absence never costs a replay", async () => {
    const w = await world({ joiner: null });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    await move(w, s.t0);
    expect([(await rowOf(s.first)).state, (await rowOf(s.first)).join_attempts]).toEqual(["encoding", 3]);
    await move(w, s.t0 + 15 * MIN);
    expect((await rowOf(s.second)).state).toBe("encoding");
    expect(w.host.videosMade, "no join video").toBe(0);
  });

  it("a joined copy whose row another actor moved meanwhile is removed from the host: nothing stays that no row names", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    await discover(w, s.t0);
    await move(w, s.t0);
    // The job finishes; before the move writes the copy, another actor moves the lead off `fetching`.
    const real = w.joiner.join.bind(w.joiner);
    vi.spyOn(w.joiner, "join").mockImplementation(async (parts, o) => {
      const answer = await real(parts, o);
      await sql`update fixture_video_replays set state = 'failed' where cf_video_id = ${s.first}`;
      return answer;
    });
    await move(w, s.t0 + MIN);
    expect(w.joiner.jobKeys(), "PREMISE: the job ran").toHaveLength(1);
    expect(w.host.videosMade, "PREMISE: the job's video was made").toBe(1);
    const lead = await rowOf(s.first);
    expect([lead.state, lead.bunny_video_id]).toEqual(["failed", null]);
    expect(w.host.videoIds(), "the orphaned joined copy is removed").toEqual([]);
  });

  it("parts are deleted only after the replay host confirms the joined video — each by its own id, behind the 60-minute gate", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    const events: string[] = [];
    vi.spyOn(w.ingest, "deleteVideo").mockImplementation(async (id) => {
      events.push(`delete:${id}:${(await rowOf(s.first)).state}`);
      return "deleted";
    });
    await discover(w, s.t0);
    await move(w, s.t0);
    await move(w, s.t0 + MIN);
    const copy = (await rowOf(s.first)).bunny_video_id!;
    // Hours of sweeps while the host is still processing the joined copy: no part is deleted.
    for (let t = s.t0 + 16 * MIN; t <= s.t0 + 3 * 60 * MIN; t += 15 * MIN) await move(w, t);
    expect(events, "unconfirmed: nothing deleted").toEqual([]);
    expect([(await rowOf(s.first)).state, (await rowOf(s.second)).state]).toEqual(["encoding", "found"]);

    w.host.advance(copy);
    const v = s.t0 + 3 * 60 * MIN + 15 * MIN;
    await move(w, v);
    expect([(await rowOf(s.first)).state, (await rowOf(s.second)).state]).toEqual(["playable", "deleted"]);
    await move(w, v + 59 * MIN);
    expect(events, "59 min after the check: nothing deleted").toEqual([]);
    await move(w, v + 60 * MIN);
    expect(events.sort(), "60 min: each part's recording, once, by its own id, with the joined copy playable")
      .toEqual([`delete:${s.first}:playable`, `delete:${s.second}:playable`].sort());
    const [lead, follower] = [await rowOf(s.first), await rowOf(s.second)];
    expect([ms(lead.cf_deleted_at), ms(follower.cf_deleted_at), ms(follower.bunny_cleaned_at)]).toEqual([v + 60 * MIN, v + 60 * MIN, v + 60 * MIN]);
    expect(w.host.videoIds(), "the joined copy stays").toEqual([copy]);
    await move(w, v + 2 * 60 * MIN);
    expect(events, "settled: never again").toHaveLength(2);
  });
});
