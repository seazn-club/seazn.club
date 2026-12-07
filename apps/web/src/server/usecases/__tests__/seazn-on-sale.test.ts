// A3: the `seazn_hosted` on-sale switch (config/on-sale.json) beside the deployment flag (SEAZN_HOSTED_LIVE) and the org's own switch
// (V559 `offered`). The owner's rulings are the expectations, never the code under test:
//   - the switch gates turning Seazn-hosted ON and every NEW pick and start, exactly as the org's own switch does;
//   - a LIVE Seazn session keeps running and Stop still works; every recording and replay stays playable, downloadable and deletable.
// Every start goes through a REAL producer (the organiser's Go live, `createSession`), and the switch is the registry itself: the JSON
// module is replaced by a mutable object, so the real `onSale` reads the flipped value.
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): the switch is a destination fact and reads no sport rule; every rig rides `generic`.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ registry: {} as Record<string, boolean> }));
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { SEAZN_UNAVAILABLE } from "@/lib/stream-destinations";
import type { RelayDrivers } from "@/server/relay/drivers";
import type { FakeIngest } from "@/server/relay/fakes";
import { createPlaybackTokenCache } from "@/server/video/cf-playback";
import { seaznReplayDownload } from "@/server/video/organiser-replays";
import { FakeReplayHost } from "@/server/video/replay-fake";
import { seaznFixtureVideo } from "@/server/video/seazn-video";
import { movedReplays } from "@/server/video/__tests__/_seazn-replay-rig";
import { installSeaznEnv, live, seaznRig, stateOf, stopAndSettle, type SeaznRig } from "@/server/video/__tests__/_seazn-session-rig";
import { pairPresentPhone } from "@/server/relay/__tests__/_session-rig";
import { fixtureStreamTarget, saveStreamSettings } from "../stream-codes";
import { type SessionDeps, createSession, heartbeat, tickSession } from "../stream-sessions";
import { listStreamTargets, seaznOfferOf, setSeaznOffered } from "../stream-targets";

const HAS_DB = !!process.env.DATABASE_URL;
const MIN = 60_000;
installSeaznEnv("seazn-on-sale");

const sale = (on: boolean) => {
  h.registry.seazn_hosted = on;
};
const wire = (e: unknown) => (e instanceof HttpError ? { status: e.status, code: e.code } : e);
const refusalOf = (p: Promise<unknown>): Promise<unknown> => p.then(() => null, (e: unknown) => e);

/** The session rig (two started fixtures, a pasted YouTube key OLDER than the Seazn row so "Seazn first" is the rule's doing), with its
 *  provider calls traced. */
function traced(drivers: RelayDrivers): { drivers: RelayDrivers; calls: string[] } {
  const calls: string[] = [];
  const wrap = <T extends object>(port: T, name: string): T => new Proxy(port, {
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => { calls.push(`${name}.${String(p)}`); return (v as (...a: unknown[]) => unknown).apply(t, args); };
    },
  });
  return { drivers: { ingest: wrap(drivers.ingest, "ingest"), runner: wrap(drivers.runner, "runner") }, calls };
}
async function rig() {
  const r = await seaznRig();
  await sql`update org_stream_targets set created_at = now() - interval '5 hours' where id = ${r.pasted}`;
  const t = traced(r.deps.drivers);
  const deps: SessionDeps = { ...r.deps, drivers: t.drivers };
  return { ...r, deps, calls: t.calls };
}
type Rig = Awaited<ReturnType<typeof rig>>;
const goLive = async (r: Rig, fixtureId: string, body: { mode: "passthrough" | "composed"; targetId: string }) => {
  await pairPresentPhone(fixtureId, { at: r.deps.now() });
  return createSession(r.auth, fixtureId, body, r.deps);
};
const sessionsOn = (fixtureId: string) => sql<{ destination_kind: string | null }[]>`
  select destination_kind from fixture_stream_sessions where fixture_id = ${fixtureId} order by created_at`;
const listedIds = async (r: Rig) => (await listStreamTargets(r.auth, r.auth.orgId)).map((t) => t.id);

describe.skipIf(!HAS_DB)("the Seazn-hosted sale switch gates turning it ON and every new pick and start", () => {
  it("off: turning the org's Seazn on is 409 not_on_sale and changes nothing; turning it off is never refused; on again it turns on", async () => {
    sale(true);
    const r = await rig();
    await sql`update org_stream_targets set offered = false where org_id = ${r.auth.orgId} and kind = 'seazn'`;
    sale(false);
    expect(wire(await refusalOf(setSeaznOffered(r.auth, r.auth.orgId, true)))).toEqual({ status: 409, code: "not_on_sale" });
    expect(await seaznOfferOf(r.auth.orgId), "the refusal changed nothing").toEqual({ offered: false });
    expect(await setSeaznOffered(r.auth, r.auth.orgId, false), "off is never refused").toEqual({ offered: false });
    sale(true);
    expect(await setSeaznOffered(r.auth, r.auth.orgId, true), "the positive pair: the sale switch was the refusal").toEqual({ offered: true });
  });

  it("off, with the org's own switch ON: the list leaves Seazn out, a saved pick resolves none, a Seazn pick is 422 seazn_unavailable and Go live names the same refusal with no provider call and no row; on again it all comes back", async () => {
    sale(true);
    const r = await rig();
    const [f1, f2] = r.fixtureIds;
    await saveStreamSettings(r.auth, f2, { targetId: r.seazn });
    expect(await seaznOfferOf(r.auth.orgId), "PREMISE: the org's own switch is on").toEqual({ offered: true });
    expect(await listedIds(r), "PREMISE: on, Seazn is listed first").toEqual([r.seazn, r.pasted]);
    sale(false);
    expect(await listedIds(r), "the list has no Seazn").toEqual([r.pasted]);
    expect(await fixtureStreamTarget(sql, { orgId: r.auth.orgId, fixtureId: f1 }), "the unpicked default is the next destination").toMatchObject({ id: r.pasted, source: "default" });
    expect(await fixtureStreamTarget(sql, { orgId: r.auth.orgId, fixtureId: f2 }), "a saved Seazn pick is 'pick a destination'").toBeNull();
    expect(wire(await refusalOf(saveStreamSettings(r.auth, f1, { targetId: r.seazn })))).toEqual({ status: 422, code: SEAZN_UNAVAILABLE });
    for (const mode of ["passthrough", "composed"] as const) {
      expect(wire(await refusalOf(goLive(r, f1, { mode, targetId: r.seazn }))), mode).toEqual({ status: 422, code: SEAZN_UNAVAILABLE });
    }
    expect(r.calls, "no provider call").toEqual([]);
    expect(await sessionsOn(f1), "no session row").toEqual([]);
    // A pasted destination is unaffected: only Seazn is gated.
    expect(await saveStreamSettings(r.auth, f1, { targetId: r.pasted })).toMatchObject({ targetId: r.pasted });
    sale(true);
    expect(await listedIds(r), "on again the list is back").toEqual([r.seazn, r.pasted]);
    expect(await fixtureStreamTarget(sql, { orgId: r.auth.orgId, fixtureId: f2 })).toMatchObject({ id: r.seazn, source: "saved" });
    await goLive(r, f1, { mode: "passthrough", targetId: r.seazn });
    expect((await sessionsOn(f1)).map((s) => s.destination_kind), "the positive pair: the same start is admitted").toEqual(["seazn"]);
  });
});

describe.skipIf(!HAS_DB)("the sale switch never touches what already exists", () => {
  it("a LIVE Seazn session keeps running after the switch goes off — the public player stays, a tick and a beat keep it live — and Stop ends it normally", async () => {
    sale(true);
    const r: SeaznRig = await seaznRig();
    const [, f2] = r.fixtureIds;
    const sid = await live(r, f2, r.seazn);
    const ingest = r.deps.drivers.ingest as FakeIngest;
    const read = () => seaznFixtureVideo(f2, r.deps.now(), { ingest, tokenCache: createPlaybackTokenCache() });
    expect((await read()).live, "PREMISE: the public page plays it").not.toBeNull();
    sale(false);
    await tickSession(sid, r.deps, "poll");
    const spec = r.runner.created.find((c) => c.sessionId === sid)!;
    await heartbeat(sid, spec.jobToken, { state: "playing" }, r.deps);
    expect(await stateOf(sid), "still live").toBe("live");
    expect((await read()).live, "the public player is still there").not.toBeNull();
    await stopAndSettle(r, f2, sid);
  });

  it("replays stay: off, the public read lists the same parts and Download hands over the file", async () => {
    sale(true);
    const r = await seaznRig();
    const [f1] = r.fixtureIds;
    const host = new FakeReplayHost();
    const m = await movedReplays(r, f1, host, { parts: 2 });
    const ingest = r.deps.drivers.ingest as FakeIngest;
    const at = new Date(m.t0 + 16 * MIN);
    const parts = async () => (await seaznFixtureVideo(f1, at, { ingest, tokenCache: createPlaybackTokenCache(), replay: host })).replay.map((p) => p.partNo);
    expect(await parts(), "PREMISE: two parts are listed").toEqual([1, 2]);
    sale(false);
    expect(await parts(), "off: the same parts").toEqual([1, 2]);
    const file = await seaznReplayDownload(r.auth, f1, m.rows[0]!.id, { replay: host });
    expect(file.fileName).toMatch(/part-1\.mp4$/);
    await file.body.cancel();
  });
});
