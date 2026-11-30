// Stage A Task 8: one replay per match. A session whose recording came in two parts (a phone drop longer than the input's 180 s
// recording timeout) moves to the replay host as ONE copy, joined by the RecordingJoiner (here its fake), carried by the earliest
// part; the other part waits and then leaves the list, and no part's recording is deleted before the joined copy is verified.
//
// Every session comes from the REAL producer (_seazn-session-rig.ts: Go live, the playing beat, Stop), its recordings are the
// Cloudflare fake's under the session's output input, and discovery is the real one. The clock is the test's. The expected values are
// the rulings' literals: 15 min between polls, 60 min after verification for the delete (G-D), min(2^attempts, 60) min of backoff.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): the move never reads a sport rule; the rig rides `generic`.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

import { sql } from "@/lib/db";
import { FakeIngest } from "@/server/relay/fakes";
import { createPlaybackTokenCache } from "@/server/video/cf-playback";
import { FAKE_REPLAY_LENGTH_SECONDS, FakeReplayHost } from "@/server/video/replay-fake";
import { FakeRecordingJoiner } from "@/server/video/replay-join-fake";
import { installSeaznEnv, live, seaznRig, stopAndSettle } from "@/server/video/__tests__/_seazn-session-rig";
import { type SeaznReplayDeps, discoverSeaznRecordings, moveSeaznRecordings } from "../seazn-replays";
import { joinedReplaySource, partsOf } from "../seazn-replay-join";

const HAS_DB = !!process.env.DATABASE_URL;
const MIN = 60_000;
const BUDGET = 8_000;
/** Each part half the fake host's copy length, so the joined copy (the fake's one length) matches the parts added. */
const HALF = FAKE_REPLAY_LENGTH_SECONDS / 2;

installSeaznEnv("t8-join");
beforeEach(() => { vi.stubEnv("SEAZN_HOSTED_REPLAY", "true"); });

async function world(o: { finishOnSecondCall?: boolean } = {}) {
  const r = await seaznRig();
  const ingest = r.deps.drivers.ingest as FakeIngest;
  const host = new FakeReplayHost();
  const joiner = new FakeRecordingJoiner(host, o);
  const deps: SeaznReplayDeps = { ingest, replay: host, tokenCache: createPlaybackTokenCache(), joiner };
  return { ...r, ingest, host, joiner, replayDeps: deps };
}
type World = Awaited<ReturnType<typeof world>>;
interface Rec { at: number; duration?: number; height?: number }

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
    w.ingest.addVideo({ videoId, inputId: out!.uid, createdAt: new Date(rec.at).toISOString(), inProgress: false,
      durationSeconds: rec.duration ?? HALF, height: rec.height ?? 1080 });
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
}
const rowOf = async (cf: string) => (await sql<Row[]>`select * from fixture_video_replays where cf_video_id = ${cf}`)[0]!;
const ms = (d: Date | null) => (d === null ? null : new Date(d).getTime());

describe.skipIf(!HAS_DB)("Stage A Task 8 — one replay per match, on the fakes", () => {
  it("one part moves unchanged: the joiner is never asked, the recording's own download is fetched, no upload is made", async () => {
    const w = await world();
    const f = w.fixtureIds[0];
    const s = await endedWith(w, f, (base) => [{ at: base, duration: FAKE_REPLAY_LENGTH_SECONDS }]);
    const fetch = vi.spyOn(w.host, "fetchFromUrl");
    expect(await discover(w, s.t0)).toMatchObject({ discovered: 1 });
    expect(await move(w, s.t0)).toMatchObject({ moved: 3, failed: 0 });   // found→downloading→fetching→encoding
    const row = await rowOf(s.ids[0]!);
    expect([row.state, row.cf_duration_seconds, row.cf_height]).toEqual(["encoding", FAKE_REPLAY_LENGTH_SECONDS, 1080]);
    expect(w.joiner.calls, "the joiner is never asked for one part").toEqual([]);
    expect(w.host.uploadsMade, "no upload ticket").toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(w.ingest.downloadCalls, "the recording's own download").toEqual([s.ids[0]]);
    expect(new URL(w.host.sourceOf(row.bunny_video_id!)!).pathname).toContain(s.ids[0]!);
    // The pure face of the same rule: one part answers its own recording and never reaches the joiner.
    const parts = await partsOf(sql, s.sid);
    expect(parts.map((p) => p.uid)).toEqual([s.ids[0]]);
    const join = vi.spyOn(w.joiner, "join");
    expect(await joinedReplaySource(parts, w.joiner, { into: { collectionId: "c", title: "t" } }))
      .toEqual({ state: "ready", source: { kind: "recording", uid: s.ids[0] } });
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

    // First sweep: the lead asks for the join (fetching), the follower waits for the 15-minute backstop.
    await move(w, s.t0);
    expect(w.joiner.calls.map((c) => c.uids), "one job, the parts in start order").toEqual([[s.first, s.second]]);
    const key = w.joiner.calls[0]!.jobKey;
    expect(w.joiner.partsOf(key)!.map((p) => [p.uid, p.durationSeconds])).toEqual([[s.first, HALF], [s.second, HALF]]);
    let lead = await rowOf(s.first);
    let follower = await rowOf(s.second);
    expect([lead.state, lead.bunny_video_id, lead.part_no]).toEqual(["fetching", null, 1]);
    expect([follower.state, ms(follower.next_attempt_at)]).toEqual(["found", s.t0 + 15 * MIN]);
    expect(fetch, "no part is fetched on its own").not.toHaveBeenCalled();
    expect(w.ingest.downloadCalls, "no part's download is asked for by the move").toEqual([]);

    // Next sweep: the same job (the same key), now done — the lead holds the one joined copy, checked against the parts added.
    await move(w, s.t0 + MIN);
    expect(w.joiner.calls.map((c) => c.jobKey), "a sweep retry finds the same job").toEqual([key, key]);
    lead = await rowOf(s.first);
    expect([lead.state, lead.cf_duration_seconds, lead.cf_height]).toEqual(["encoding", 2 * HALF, 1080]);
    expect(w.host.videoIds(), "ONE copy on the host").toEqual([lead.bunny_video_id]);
    expect((await w.host.video(lead.bunny_video_id!)).title).toBe(`seazn:${s.sid}:${s.first}`);

    // The copy passes the check: the lead is playable, the follower leaves the list as a joined part (no organiser's delete). The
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

  it("a failed join leaves the parts and retries on the next sweep, as a new job", async () => {
    const w = await world({ finishOnSecondCall: false });
    const f = w.fixtureIds[0];
    const s = await droppedFor4Minutes(w, f);
    const del = vi.spyOn(w.ingest, "deleteVideo");
    await discover(w, s.t0);
    await move(w, s.t0);
    const k1 = w.joiner.calls[0]!.jobKey;
    w.joiner.fail(k1, "exit_10");
    expect(await move(w, s.t0 + MIN)).toMatchObject({ failed: 1 });
    const lead = await rowOf(s.first);
    expect([lead.state, lead.attempts, ms(lead.next_attempt_at), lead.bunny_video_id], "backed off 1 min, holding nothing")
      .toEqual(["fetching", 1, s.t0 + 2 * MIN, null]);
    expect((await rowOf(s.second)).state, "the follower is untouched").toBe("found");
    expect(del, "no part's recording is deleted").not.toHaveBeenCalled();
    const held = (await w.ingest.listVideos({ createdBefore: new Date(8.64e15) })).map((v) => v.videoId);
    expect(held.filter((id) => id === s.first || id === s.second).sort(), "both recordings still held").toEqual([s.first, s.second].sort());
    expect(w.host.videoIds(), "nothing on the host").toEqual([]);

    // Before the backoff: not asked again. At it: a NEW job for the same parts.
    await move(w, s.t0 + MIN + 30_000);
    expect(w.joiner.calls).toHaveLength(2);
    await move(w, s.t0 + 2 * MIN);
    expect(w.joiner.calls).toHaveLength(3);
    const k2 = w.joiner.calls[2]!.jobKey;
    expect(k2, "a new job").not.toBe(k1);
    expect(w.joiner.calls[2]!.uids).toEqual([s.first, s.second]);
    await w.joiner.finish(k2);
    await move(w, s.t0 + 3 * MIN);
    expect((await rowOf(s.first)).state, "the retry carries the joined copy").toBe("encoding");
    expect(del).not.toHaveBeenCalled();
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
    expect(w.host.uploadsMade, "PREMISE: the joined copy was made").toBe(1);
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
