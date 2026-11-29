// Stage A, plan Task 6 (owner decision 22: "the camera input becomes the output"): a Seazn-hosted match starts passthrough, and
// every Seazn pass that read a session's PROGRAMME input reads its OUTPUT input instead (server/video/output-input.ts): the lock
// pass (seazn-recordings.ts), replay discovery (seazn-replays.ts), the replay entries the player and discovery number from
// (video/replay-entries.ts), the live-minutes measure (seazn-cost.ts) and the retention sweep's hold (relay-sweep.ts).
//
// Every session comes from a REAL producer (the organiser's Go live, the tick that sees the phone connect, Stop), on the fake relay.
// Expected values are the spec's rule, typed here: composed → the programme input, passthrough → the camera input, and only a SEAZN
// session's output input is ever locked, discovered, held or measured (a YouTube camera input never is).
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): no pass reads a sport rule; every rig rides `generic`.
import { describe, expect, it } from "vitest";

import { sql } from "@/lib/db";
import { pairPresentPhone } from "@/server/relay/__tests__/_session-rig";
import { outputInputOf, outputInputRole } from "@/server/video/output-input";
import { readReplayEntries } from "@/server/video/replay-entries";
import { FakeReplayHost } from "@/server/video/replay-fake";
import type { LiveMinutesReader } from "@/server/video/cf-analytics";
import { sweepStreamSessions } from "../relay-sweep";
import { measureSeaznDelivery } from "../seazn-cost";
import { replayDiscoveryQuery } from "../seazn-replays";
import { createSession, tickSession } from "../stream-sessions";
import {
  HAS_DB, SEC, ZERO, inputOf, installSeaznLockEnv, live, lockRows, pass, rig, stateOf, stopAndSettle, vid, type Rig,
} from "./_seazn-lock-rig";

installSeaznLockEnv();

const DAY_MS = 24 * 60 * 60 * SEC;

/** The organiser's Go live in PASSTHROUGH (Stage A's only start), then the tick that sees the phone connect: the session is live. */
async function livePassthrough(r: Rig, fixtureId: string, targetId: string): Promise<string> {
  await pairPresentPhone(fixtureId, { at: r.deps.now() });
  const { sessionId } = await createSession(r.auth, fixtureId, { mode: "passthrough", targetId }, r.deps);
  r.clock.now += 4 * SEC;   // the fake input connects 3 s after its create
  await tickSession(sessionId, r.deps, "sweep");
  expect(await stateOf(sessionId), "PREMISE: the passthrough session is live").toBe("live");
  return sessionId;
}
/** The input rows a session has, by role. */
const rolesOf = async (sid: string) =>
  (await sql<{ role: string }[]>`select role from fixture_stream_inputs where session_id = ${sid} order by role`).map((x) => x.role);
/** The input rows discovery would list now for `orgId` (far enough on that every grace and fallback has run out). */
const discovered = async (r: Rig) =>
  (await replayDiscoveryQuery(sql, { now: new Date(r.clock.now + 30 * DAY_MS), orgIds: [r.auth.orgId] })).map((x) => x.id);
/** The recordings the replay entries hold for a fixture (the organiser's read). */
const entries = async (r: Rig, fixtureId: string) =>
  (await readReplayEntries(sql, { fixtureId, orgId: r.auth.orgId })).map((e) => e.cfVideoId).sort();
/** Cloudflare's live-minutes reader, faked: every uid asked answers 0; each call's uids are kept. */
function fakeLive() {
  const asked: string[][] = [];
  const read: LiveMinutesReader = async (uids) => { asked.push([...uids].sort()); return Object.fromEntries(uids.map((u) => [u, 0])); };
  return { read, asked };
}

describe("outputInputRole — the rule, from the spec", () => {
  it("composed plays its programme input; passthrough plays its camera input", () => {
    const table = [["composed", "programme"], ["passthrough", "camera"]] as const;
    let checked = 0;
    for (const [mode, role] of table) {
      expect(outputInputRole(mode), mode).toBe(role);
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe.skipIf(!HAS_DB)("the Seazn passes follow the session's output input", () => {
  it("replays, recordings, cost and sweep follow the camera input for passthrough", async () => {
    const r = await rig();
    const [f] = r.fixtureIds;
    const sid = await livePassthrough(r, f, r.seazn);
    expect(await rolesOf(sid), "a passthrough Seazn session has its camera input alone").toEqual(["camera"]);
    const cam = await inputOf(sid, "camera");
    expect(await outputInputOf(sql, sid)).toEqual({ uid: cam.uid, role: "camera" });

    // RECORDINGS: the lock pass locks the camera's finished recording.
    const rec = vid("camera");
    r.ingest.addVideo({ videoId: rec, inputId: cam.uid, createdAt: new Date(r.clock.now).toISOString(), inProgress: false, state: "ready" });
    expect(await pass(r, [r.auth.orgId]), "the camera's recording is locked").toEqual({ ...ZERO, locked: 1 });
    expect(await lockRows(cam.id)).toEqual([rec]);
    expect(r.ingest.videoAccess(rec), "locked: it now needs a token").toBe(true);
    await stopAndSettle(r, f, sid);

    // REPLAYS: the replay entries number it, and discovery lists the camera input.
    expect(await entries(r, f)).toEqual([rec]);
    expect(await discovered(r)).toEqual([cam.id]);

    // COST: the live measure asks Cloudflare for the camera's recording (and the session's own uid, the camera's).
    const cf = fakeLive();
    const [{ ended_at }] = await sql<{ ended_at: Date }[]>`select ended_at from fixture_stream_sessions where id = ${sid}`;
    const res = await measureSeaznDelivery({ liveMinutes: cf.read, replay: new FakeReplayHost() }, new Date(ended_at.getTime() + 2 * DAY_MS), { orgIds: [r.auth.orgId] });
    expect(res.measured, "the session was measured").toBe(1);
    expect(cf.asked, "one read, of the camera's uids").toEqual([[cam.uid, rec].sort()]);

    // SWEEP: past retention, the camera's recording is HELD (never deleted), and its input is kept while it names one.
    r.clock.now += 40 * DAY_MS;
    const swept = await sweepStreamSessions(r.deps, { orgIds: [r.auth.orgId] });
    expect(swept.seaznHeld, "the camera's recording is held").toBe(1);
    expect(r.ingest.deletedVideos, "never deleted by retention").toEqual([]);
    expect(r.ingest.deletedInputs, "its input still names a held recording").toEqual([]);
  });

  it("a composed session still uses programme everywhere (Review Focus 5)", async () => {
    const r = await rig();
    const [f] = r.fixtureIds;
    const sid = await live(r, f, r.seazn);   // an explicit composed Go live, as an old row was made
    const prog = await inputOf(sid, "programme");
    const cam = await inputOf(sid, "camera");
    expect(await outputInputOf(sql, sid)).toEqual({ uid: prog.uid, role: "programme" });
    const [onProg, onCam] = [vid("programme"), vid("camera")];
    for (const [videoId, inputId] of [[onProg, prog.uid], [onCam, cam.uid]] as const) {
      r.ingest.addVideo({ videoId, inputId, createdAt: new Date(r.clock.now).toISOString(), inProgress: false, state: "ready" });
    }
    expect(await pass(r, [r.auth.orgId]), "the programme's recording alone").toEqual({ ...ZERO, locked: 1 });
    expect([await lockRows(prog.id), await lockRows(cam.id)]).toEqual([[onProg], []]);
    await stopAndSettle(r, f, sid);
    expect(await entries(r, f)).toEqual([onProg]);
    expect(await discovered(r), "discovery lists the programme input, never the camera").toEqual([prog.id]);

    // COST (fix round 1): the live measure asks Cloudflare for the programme's uids — its input and its recording — never the camera's.
    const cf = fakeLive();
    const [{ ended_at }] = await sql<{ ended_at: Date }[]>`select ended_at from fixture_stream_sessions where id = ${sid}`;
    const res = await measureSeaznDelivery({ liveMinutes: cf.read, replay: new FakeReplayHost() }, new Date(ended_at.getTime() + 2 * DAY_MS), { orgIds: [r.auth.orgId] });
    expect(res.measured, "the session was measured").toBe(1);
    expect(cf.asked, "one read, of the programme's uids").toEqual([[prog.uid, onProg].sort()]);

    // SWEEP (fix round 1): past retention, the programme's recording is the one HELD, never deleted.
    r.clock.now += 40 * DAY_MS;
    const swept = await sweepStreamSessions(r.deps, { orgIds: [r.auth.orgId] });
    expect(swept.seaznHeld, "the programme's recording alone is held").toBe(1);
    expect(r.ingest.deletedVideos, "the programme's recording is never deleted by retention; the camera's, not the output, is")
      .toEqual([onCam]);
    expect(r.ingest.deletedInputs, "the programme input still names a held recording").not.toContain(prog.uid);
  });

  it("a youtube camera input is never locked or discovered", async () => {
    const r = await rig();
    const [f] = r.fixtureIds;
    const sid = await livePassthrough(r, f, r.pasted);
    const cam = await inputOf(sid, "camera");
    expect(await outputInputOf(sql, sid), "PREMISE: the camera is this session's output too").toEqual({ uid: cam.uid, role: "camera" });
    const rec = vid("youtube-camera");
    r.ingest.addVideo({ videoId: rec, inputId: cam.uid, createdAt: new Date(r.clock.now).toISOString(), inProgress: false, state: "ready" });
    expect(await pass(r, [r.auth.orgId]), "not a Seazn session: nothing asked, nothing locked").toEqual(ZERO);
    expect(r.ingest.signedVideoCalls).toEqual([]);
    await stopAndSettle(r, f, sid);
    expect(await pass(r, [r.auth.orgId]), "ended too").toEqual(ZERO);
    expect(await lockRows(cam.id)).toEqual([]);
    expect(await discovered(r)).toEqual([]);
    expect(await entries(r, f)).toEqual([]);
  });
});
