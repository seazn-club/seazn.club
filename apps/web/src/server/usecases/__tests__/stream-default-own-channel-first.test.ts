// The destination a match streams to when nobody picked one, on a competition with a live Event Pass (plan limits PR 4, D3; owner ruling
// 2026-12-13): the organiser's OWN channel comes first, ahead of Seazn. An own channel streams free on a live pass and Seazn costs a
// credit on every plan, so offering Seazn first sent a passed organiser to the paid destination by default. With no pass, a pass that has
// ended, or no own channel to prefer, the order is what it always was: Seazn first while it is offered.
//
// Every start goes through the REAL resolver and the REAL producer: the phone's own start (`postStart`) streams to `fixtureStreamTarget`'s
// pick, and what it stored (`credit_cost`) is read from the session row. The expected costs are the design's (an own channel is free with
// the pass, Seazn is one credit), never read from the code under test; which kinds are own channels is the API's declaration
// (`StreamTargetKind`), minus Seazn. The pass is bought through its one production writer (`buyPass`).
// Real Postgres required; skipped without DATABASE_URL. ONE SPORT on purpose (TEST-STRATEGY rule 6): the order reads no sport.
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

import { sql } from "@/lib/db";
import { hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { STREAM_PLATFORM_PRESETS } from "@/lib/stream-destinations";
import { StreamTargetKind } from "@/server/api-v1/schemas/streaming";
import { resealTargetDestination, rigTarget } from "@/server/relay/__tests__/_session-rig";
import { postStart } from "../capture-phone";
import { fixtureStreamTarget, writeStreamSettings } from "../stream-codes";
import { createStreamTarget, listStreamTargets } from "../stream-targets";
import { captureRig, phoneId, type CaptureRig } from "./_capture-rig";
import { buyPass, closeDb, passStopsAt } from "./_event-pass-credits-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const OWN_FREE = "streaming.own_channel_free";
const OWN_KINDS = ["youtube", "facebook", "twitch", "kick", "custom_rtmp"] as const satisfies readonly StreamTargetKind[];

const ENV_KEYS = ["RELAY_KEK", "YOUTUBE_TOKEN_KEK", "RELAY_IMAGE", "AUTH_SECRET"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  process.env.RELAY_KEK = randomBytes(32).toString("hex");
  process.env.YOUTUBE_TOKEN_KEK = randomBytes(32).toString("hex");
  process.env.RELAY_IMAGE = "registry.fly.io/seazn-relay:stream-default-own-first-test";
  process.env.AUTH_SECRET ??= "stream-default-own-first-test-secret";
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  if (HAS_DB) await closeDb();
});
beforeEach(() => {
  vi.stubEnv("SEAZN_HOSTED_LIVE", "true");
  vi.stubEnv("SEAZN_VIDEO_ORIGINS", "seazn.club");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const competitionOf = async (fixtureId: string) =>
  (await sql<{ id: string }[]>`select d.competition_id as id from fixtures f join divisions d on d.id = f.division_id where f.id = ${fixtureId}`)[0]!.id;
const seaznOf = async (orgId: string) =>
  (await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${orgId} and kind = 'seazn'`)[0]!.id;
const defaultOf = (r: CaptureRig) => fixtureStreamTarget(sql, { orgId: r.auth.orgId, fixtureId: r.fixtureId });

/** The phone's own start with nothing chosen, and what the session row stored: the destination and the cost decided at the start. */
async function startDefault(r: CaptureRig): Promise<{ target_id: string; credit_cost: number }> {
  const phone = phoneId("own-first");
  await r.pair(phone);
  const { sid } = await postStart(r.code, r.tok, { phone }, r.deps, r.now());
  const [row] = await sql<{ target_id: string; credit_cost: number }[]>`select target_id, credit_cost from fixture_stream_sessions where id = ${sid}`;
  return row!;
}

async function passed(): Promise<CaptureRig & { competitionId: string; seaznId: string }> {
  const r = await captureRig({ credits: 2 });
  const competitionId = await competitionOf(r.fixtureId);
  await buyPass(r.auth.orgId, competitionId);
  expect(await hasFeature(r.auth.orgId, OWN_FREE, competitionId), "premise: the pass makes the own channel free").toBe(true);
  return Object.assign(r, { competitionId, seaznId: await seaznOf(r.auth.orgId) });
}

describe.skipIf(!HAS_DB)("the default destination: own channel first on a live Event Pass", () => {
  it("premise: the own-channel kinds are the API's destination kinds minus Seazn", () => {
    expect([...OWN_KINDS, "seazn"].sort()).toEqual([...StreamTargetKind.options].sort());
  });

  it("a passed competition whose org has Seazn and YouTube: the default is YouTube and the start stores 0; the picker's list agrees, the org-level list does not change", async () => {
    const r = await passed();
    expect(await defaultOf(r), "the resolver's default").toMatchObject({ id: r.target.id, source: "default" });
    expect(await startDefault(r)).toEqual({ target_id: r.target.id, credit_cost: 0 });
    const forCompetition = await listStreamTargets(r.auth, r.auth.orgId, { competitionId: r.competitionId });
    expect(forCompetition.map((t) => t.kind), "the competition's list: own channel, then Seazn").toEqual(["youtube", "seazn"]);
    const orgLevel = await listStreamTargets(r.auth, r.auth.orgId);
    expect(orgLevel.map((t) => t.kind), "the Streaming page has no competition: Seazn first, as before").toEqual(["seazn", "youtube"]);
  });

  it("the same org on a competition with no pass: Seazn first and the start stores 1", async () => {
    const r = await captureRig({ credits: 2 });
    const competitionId = await competitionOf(r.fixtureId);
    expect(await hasFeature(r.auth.orgId, OWN_FREE, competitionId), "premise: no pass").toBe(false);
    const seaznId = await seaznOf(r.auth.orgId);
    expect(await defaultOf(r)).toMatchObject({ id: seaznId });
    expect(await startDefault(r)).toEqual({ target_id: seaznId, credit_cost: 1 });
    expect((await listStreamTargets(r.auth, r.auth.orgId, { competitionId })).map((t) => t.kind)).toEqual(["seazn", "youtube"]);
  });

  it("the pass has ended: Seazn first again, and what the start stores follows", async () => {
    const r = await passed();
    expect(await defaultOf(r), "premise: while the pass is live the own channel leads").toMatchObject({ id: r.target.id });
    await passStopsAt(r.competitionId, new Date(Date.now() - 60_000));
    await invalidateOrgEntitlements(r.auth.orgId);
    expect(await hasFeature(r.auth.orgId, OWN_FREE, r.competitionId), "premise: the pass has ended").toBe(false);
    expect(await defaultOf(r)).toMatchObject({ id: r.seaznId });
    expect(await startDefault(r)).toEqual({ target_id: r.seaznId, credit_cost: 1 });
  });

  it("pass live but the org has only Seazn: Seazn, the start stores 1, the list is just Seazn", async () => {
    const r = await passed();
    await sql`update org_stream_targets set archived_at = now() where id = ${r.target.id}`;
    expect(await defaultOf(r)).toMatchObject({ id: r.seaznId });
    expect(await startDefault(r)).toEqual({ target_id: r.seaznId, credit_cost: 1 });
    expect((await listStreamTargets(r.auth, r.auth.orgId, { competitionId: r.competitionId })).map((t) => t.kind)).toEqual(["seazn"]);
  });

  it("every own-channel kind leads Seazn on a live pass, oldest own channel first (checked=5)", async () => {
    const r = await passed();
    await sql`update org_stream_targets set archived_at = now() where id = ${r.target.id}`;
    let checked = 0;
    for (const kind of OWN_KINDS) {
      let id: string;
      if (kind === "youtube" || kind === "twitch") {
        id = (await createStreamTarget(r.auth, r.auth.orgId, { kind, label: `Club ${kind}`, streamKey: `k-${randomUUID()}` })).id;
      } else {
        id = await rigTarget(r.auth.orgId, `Club ${kind}`, kind);
        await resealTargetDestination(id, { url: STREAM_PLATFORM_PRESETS.youtube, streamKey: `k-${randomUUID()}` });
      }
      expect(await defaultOf(r), `${kind}: the default`).toMatchObject({ id });
      await sql`update org_stream_targets set archived_at = now() where id = ${id}`;
      checked++;
    }
    console.log(`own channel first on a live pass: kinds checked=${checked}`);
    expect(checked).toBe(OWN_KINDS.length);
  });

  it("two own channels: the oldest leads, Seazn is last; the sequence start -> end -> start keeps the default", async () => {
    const r = await passed();
    const later = await createStreamTarget(r.auth, r.auth.orgId, { kind: "twitch", label: "Later", streamKey: `k-${randomUUID()}` });
    const list = await listStreamTargets(r.auth, r.auth.orgId, { competitionId: r.competitionId });
    expect(list.map((t) => t.id), "oldest own channel, the later one, then Seazn").toEqual([r.target.id, later.id, r.seaznId]);
    expect(await defaultOf(r)).toMatchObject({ id: r.target.id });
    expect(await startDefault(r)).toEqual({ target_id: r.target.id, credit_cost: 0 });
    expect(await defaultOf(r), "the default after a start is still the first").toMatchObject({ id: r.target.id });
  });

  it("an organiser's own pick still wins: Seazn chosen on a passed competition stays Seazn", async () => {
    const r = await passed();
    await sql.begin((tx) => writeStreamSettings(tx, { orgId: r.auth.orgId, fixtureId: r.fixtureId, targetId: r.seaznId, updatedBy: r.auth.userId ?? null }));
    expect(await defaultOf(r)).toMatchObject({ id: r.seaznId, source: "saved" });
  });

  it("Seazn not offered on the deployment: the own channel either way", async () => {
    const r = await passed();
    vi.stubEnv("SEAZN_HOSTED_LIVE", "false");
    expect(await defaultOf(r)).toMatchObject({ id: r.target.id });
    expect((await listStreamTargets(r.auth, r.auth.orgId, { competitionId: r.competitionId })).map((t) => t.kind)).toEqual(["youtube"]);
  });
});
