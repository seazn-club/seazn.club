// The stale-live rule (plan 2026-12-13 P1 G1, #240; V585) against real Postgres. A match is stale when it is `in_play`
// and its `match_states` row was last written more than 24 hours ago. A missing row is not stale. Display only: nothing
// writes to fixtures, match_states or the ledger.
//
// Single sport (badminton): the rule reads only `fixtures.status` and `match_states.updated_at`, which every sport
// writes through one writer (appendEvent).
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

// Passthrough, never memoising: every read below must hit the database.
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));
vi.mock("@/lib/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cache")>()),
  cacheGet: vi.fn(async () => null),
  cacheSet: vi.fn(async () => {}),
}));
// A pass-through spy: what the live poll's row hands to the match centre.
vi.mock("@/server/public-site/match-centre-load", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/server/public-site/match-centre-load")>();
  return { ...actual, loadMatchCentre: vi.fn(actual.loadMatchCentre) };
});

import { sql } from "@/lib/db";
import { seedBracket, type SeededBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";
import { fixtureRow, post } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { embedDivisionData } from "@/server/embed-data";
import { publicFixture, publicSchedule } from "@/server/usecases/public";
import { getPublicCompetition, getPublicDivision, getPublicFixture, listOrgHomeCompetitions } from "../data";
import { getDiscoveryDirectory, getDiscoveryLiveAll } from "../discovery";
import { loadMatchCentre } from "../match-centre-load";

const HAS_DB = !!process.env.DATABASE_URL;

interface Published {
  bracket: SeededBracket;
  orgSlug: string;
  compSlug: string;
  divSlug: string;
  suffix: string;
}

/** Every competition this file made discoverable, so `afterAll` can take each one off the shared /live wall again: a
 *  never-scored match is never stale, and would sit on the wall of a long-lived database for good. */
const seededCompetitions: string[] = [];

/** A started league, public, published and discoverable, with an email-verified owner (discovery's quality floor). */
async function publishedLeague(entrants: number): Promise<Published> {
  const bracket = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "league", entrants });
  seededCompetitions.push(bracket.competitionId);
  const suffix = randomUUID().slice(0, 8);
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`stale-${suffix}@test.local`}, ${"Stale Owner"}, true) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${bracket.auth.orgId}, ${ownerId}, 'owner')`;
  await sql`
    update competitions set visibility = 'public', status = 'published', discoverable = true
     where id = ${bracket.competitionId}`;
  const [row] = await sql<{ org_slug: string; comp_slug: string; comp_name: string; div_slug: string }[]>`
    select o.slug as org_slug, c.slug as comp_slug, c.name as comp_name, d.slug as div_slug
      from divisions d join competitions c on c.id = d.competition_id join organizations o on o.id = d.org_id
     where d.id = ${bracket.divisionId}`;
  return { bracket, orgSlug: row!.org_slug, compSlug: row!.comp_slug, divSlug: row!.div_slug, suffix: row!.comp_name };
}

const setStatus = (fixtureId: string, status: string) => sql`update fixtures set status = ${status} where id = ${fixtureId}`;
/** `scheduled_at` far in the past so these fixtures sort first on the discovery wall, whatever else the database holds. */
const scheduleLongAgo = (fixtureId: string) => sql`update fixtures set scheduled_at = '2000-01-01T10:00:00Z' where id = ${fixtureId}`;
const scored = (fixtureId: string, hoursAgo: number) => sql`
  insert into match_states (fixture_id, last_seq, state, summary, updated_at)
  values (${fixtureId}, 1, '{}'::jsonb, ${sql.json({ headline: "1 - 0" })}, now() - make_interval(hours => ${hoursAgo}))`;
/** A score event's write as the rule sees it: the state row is touched now. */
const touch = (fixtureId: string) => sql`update match_states set updated_at = now() where fixture_id = ${fixtureId}`;
const age = (fixtureId: string, hoursAgo: number) =>
  sql`update match_states set updated_at = now() - make_interval(hours => ${hoursAgo}) where fixture_id = ${fixtureId}`;

const staleFlags = async (divisionId: string) =>
  Object.fromEntries(
    (await sql<{ id: string; live_stale: boolean }[]>`
      select id, live_stale from public_fixtures_v where division_id = ${divisionId}`).map((r) => [r.id, r.live_stale]),
  );

const wallIds = async (compSlug: string) =>
  (await getDiscoveryLiveAll()).filter((f) => f.comp_slug === compSlug).map((f) => f.id).sort();

interface Mixed extends Published {
  /** in play, scored 23 h ago: still live */
  fresh: string;
  /** in play, scored 25 h ago: stale */
  stale: string;
  /** in play, never scored (no match_states row): not stale */
  bare: string;
  /** NOT in play, state 25 h old: never stale */
  decidedOld: string;
  abandonedOld: string;
  scheduledOld: string;
}

let mixed: Mixed;
/** A competition whose only in-play match is stale. */
let onlyStale: Published & { fixtureId: string };

beforeAll(async () => {
  if (!HAS_DB) return;
  const league = await publishedLeague(4);
  const [fresh, stale, bare, decidedOld, abandonedOld, scheduledOld] = league.bracket.fixtureIds as [
    string, string, string, string, string, string,
  ];
  for (const id of [fresh, stale, bare]) await setStatus(id, "in_play");
  await setStatus(decidedOld, "decided");
  await setStatus(abandonedOld, "abandoned");
  for (const id of league.bracket.fixtureIds) await scheduleLongAgo(id);
  await scored(fresh, 23);
  for (const id of [stale, decidedOld, abandonedOld, scheduledOld]) await scored(id, 25);
  mixed = { ...league, fresh, stale, bare, decidedOld, abandonedOld, scheduledOld };

  const lone = await publishedLeague(2);
  const fixtureId = lone.bracket.fixtureIds[0]!;
  await setStatus(fixtureId, "in_play");
  await scheduleLongAgo(fixtureId);
  await scored(fixtureId, 25);
  onlyStale = { ...lone, fixtureId };
}, 120_000);

afterAll(async () => {
  if (!HAS_DB) return;
  if (seededCompetitions.length > 0) {
    await sql`update competitions set discoverable = false where id in ${sql(seededCompetitions)}`;
  }
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("public_fixtures_v.live_stale (V585)", () => {
  it("flags only an in-play match whose state is older than 24 hours — no state row is not stale, and a finished or abandoned one never is", async () => {
    const flags = await staleFlags(mixed.bracket.divisionId);
    expect(mixed.bracket.fixtureIds.length, "rig: the league has its six fixtures").toBe(6);
    expect(Object.keys(flags).length, "rows checked").toBe(6);
    expect(flags).toEqual({
      [mixed.fresh]: false,
      [mixed.stale]: true,
      [mixed.bare]: false,
      [mixed.decidedOld]: false,
      [mixed.abandonedOld]: false,
      [mixed.scheduledOld]: false,
    });
  });
});

describe.skipIf(!HAS_DB)("the live counts leave a stale match out", () => {
  it("org home: 2 of the 3 in-play matches count; a score on the stale one makes it 3", async () => {
    expect((await listOrgHomeCompetitions(mixed.bracket.auth.orgId))[0]!.in_play).toBe(2);
    try {
      await touch(mixed.stale);
      expect((await staleFlags(mixed.bracket.divisionId))[mixed.stale]).toBe(false);
      expect((await listOrgHomeCompetitions(mixed.bracket.auth.orgId))[0]!.in_play).toBe(3);
    } finally {
      await age(mixed.stale, 25);
    }
  });

  it("competition shell: the live-now strip lists the two, not the stale one", async () => {
    const shell = (await getPublicCompetition(mixed.orgSlug, mixed.compSlug))!;
    expect(shell.liveNow.map((f) => f.id).sort()).toEqual([mixed.bare, mixed.fresh].sort());
    expect(shell.liveNow.map((f) => f.live_stale)).toEqual([false, false]);
  });

  it("discovery: the /live wall and in_play_count leave the stale match out", async () => {
    expect(await wallIds(mixed.compSlug)).toEqual([mixed.bare, mixed.fresh].sort());
    const [entry] = await getDiscoveryDirectory({ q: mixed.suffix });
    expect(entry!.in_play_count).toBe(2);
    expect((await getDiscoveryDirectory({ q: mixed.suffix, status: "live" })).map((e) => e.id)).toEqual([mixed.bracket.competitionId]);
  });

  it("EMPTY: a competition whose only in-play match is stale counts nothing anywhere, until it is scored again", async () => {
    const orgCount = async () => (await listOrgHomeCompetitions(onlyStale.bracket.auth.orgId))[0]!.in_play;
    const liveNow = async () => (await getPublicCompetition(onlyStale.orgSlug, onlyStale.compSlug))!.liveNow.map((f) => f.id);
    const directoryLive = async () => (await getDiscoveryDirectory({ q: onlyStale.suffix, status: "live" })).map((e) => e.id);
    expect(await orgCount()).toBe(0);
    expect(await liveNow()).toEqual([]);
    expect(await wallIds(onlyStale.compSlug)).toEqual([]);
    expect((await getDiscoveryDirectory({ q: onlyStale.suffix }))[0]!.in_play_count).toBe(0);
    expect(await directoryLive()).toEqual([]);
    try {
      await touch(onlyStale.fixtureId);
      expect(await orgCount()).toBe(1);
      expect(await liveNow()).toEqual([onlyStale.fixtureId]);
      expect(await wallIds(onlyStale.compSlug)).toEqual([onlyStale.fixtureId]);
      expect((await getDiscoveryDirectory({ q: onlyStale.suffix }))[0]!.in_play_count).toBe(1);
      expect(await directoryLive()).toEqual([onlyStale.bracket.competitionId]);
    } finally {
      await age(onlyStale.fixtureId, 25);
    }
  });
});

describe.skipIf(!HAS_DB)("every read that hands out a PublicFixture carries live_stale", () => {
  it("division page, embed widget, public schedule, match page and the match page's live poll all say the stale match is stale", async () => {
    const expected = { [mixed.fresh]: false, [mixed.stale]: true, [mixed.bare]: false };
    const pick = (fixtures: { id: string; live_stale?: boolean }[]) =>
      Object.fromEntries(fixtures.filter((f) => Object.hasOwn(expected, f.id)).map((f) => [f.id, f.live_stale]));

    const division = (await getPublicDivision(mixed.orgSlug, mixed.compSlug, mixed.divSlug))!;
    expect(pick(division.fixtures)).toEqual(expected);

    const embed = await embedDivisionData(mixed.bracket.divisionId);
    if (!embed.ok) throw new Error(`rig: the embed did not resolve (${embed.reason})`);
    expect(pick(embed.data.fixtures)).toEqual(expected);

    const schedule = (await publicSchedule(mixed.orgSlug, mixed.compSlug, mixed.divSlug)) as { fixtures: { id: string; live_stale?: boolean }[] };
    expect(pick(schedule.fixtures)).toEqual(expected);

    let checked = 0;
    for (const [id, stale] of Object.entries(expected)) {
      const page = (await getPublicFixture(mixed.orgSlug, mixed.compSlug, mixed.divSlug, id))!;
      expect(page.fixture.live_stale, `match page ${id}`).toBe(stale);
      const body = (await publicFixture(id)) as Record<string, unknown>;
      // The row the poll builds its match centre from carries the flag, and so does the body the page's live island reads.
      expect(vi.mocked(loadMatchCentre).mock.calls.at(-1)![1].live_stale, `poll ${id}`).toBe(stale);
      expect(body.live_stale, `poll body ${id}`).toBe(stale);
      checked += 1;
    }
    expect(checked).toBe(3);
  });
});

describe.skipIf(!HAS_DB)("the real write path: a score event brings a stale match back to live", () => {
  it("a match scored, left 25 hours, then scored again is live again", async () => {
    const { bracket } = await publishedLeague(2);
    const id = bracket.fixtureIds[0]!;
    await post(bracket.auth, id, "core.start");
    expect((await fixtureRow(id)).status, "premise: started").toBe("in_play");
    expect((await staleFlags(bracket.divisionId))[id], "just scored").toBe(false);

    await age(id, 25);
    expect((await staleFlags(bracket.divisionId))[id], "left 25 hours").toBe(true);

    await post(bracket.auth, id, "badminton.game.summary", { home: 21, away: 10 });
    expect((await fixtureRow(id)).status, "premise: one game of three keeps it in play").toBe("in_play");
    expect((await staleFlags(bracket.divisionId))[id], "scored again").toBe(false);
    expect((await listOrgHomeCompetitions(bracket.auth.orgId))[0]!.in_play).toBe(1);
  });
});
