// A division that never saved schedule settings plays at its sport's usual match length (`loadSettings`), and every screen that
// measures a match must say the same: Needs you (result missing), the officials' busy window, the court calendar's stranded count,
// and a sibling division's write gate. Football, because its usual length is not the schema's 30. Real Postgres; skipped without
// DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { defaultMatchMinutes } from "@/lib/match-length";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { autoAssignOfficials, createOfficial } from "../officials";
import { getScheduleSettings, moveFixture, putScheduleSettings } from "../schedule";
import { getCompetitionDesk } from "../competition-desk";
import { createCourt, createVenue, putCourtCalendar } from "../venues";
import { GENERIC_CONFIG, seedFootballCatalog, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const MIN = 60_000;
/** A Tuesday (weekday 2, 0 = Sunday); the organisation has no time zone, so the court's hours are read in UTC. */
const TUESDAY = "2030-06-11";
const at = (minutesAfterMidnight: number): string => new Date(Date.parse(`${TUESDAY}T00:00:00.000Z`) + minutesAfterMidnight * MIN).toISOString();

/** The sport's own declared length for this division, never a typed number. */
const FOOTBALL_MINUTES = defaultMatchMinutes("football", "default");

beforeEach(() => {
  vi.stubEnv("PLACEMENT_SERVICE_HOST", "127.0.0.1:1");
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** A football division of four teams with one league stage (six matches) and no schedule-settings row. */
async function seedRowlessFootball(auth: AuthCtx, competitionId: string): Promise<{ divisionId: string; fixtureIds: string[] }> {
  const division = await createDivision(auth, competitionId, {
    name: "Football",
    slug: `football-${randomUUID().slice(0, 6)}`,
    sport_key: "football",
    variant_key: "default",
    config: {},
  });
  await createEntrants(
    auth,
    division.id,
    [1, 2, 3, 4].map((n) => ({ kind: "team" as const, display_name: `Side ${n}`, seed: n, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {} });
  const { fixtures } = await generateStageFixtures(auth, stage!.id);
  const rows = await sql`select 1 from schedule_settings where division_id = ${division.id}`;
  expect(rows, "premise: nothing has saved this division's settings").toHaveLength(0);
  return { divisionId: division.id, fixtureIds: fixtures.map((f) => f.id) };
}

async function seedCompetition(auth: AuthCtx): Promise<string> {
  const comp = await createCompetition(auth, {
    starts_on: "2030-06-01",
    ends_on: "2030-12-31",
    name: `Rowless ${randomUUID().slice(0, 6)}`,
    visibility: "private",
    branding: {},
  });
  return comp.id;
}

async function seedCourtPair(auth: AuthCtx): Promise<[string, string]> {
  const venue = await createVenue(auth, { name: "Ground", sort: 0 });
  const a = await createCourt(auth, venue.id, { name: "Pitch 1", sort: 0, tags: [] });
  const b = await createCourt(auth, venue.id, { name: "Pitch 2", sort: 1, tags: [] });
  return [a.id, b.id];
}

async function placeAt(fixtureId: string, scheduledAt: string, courtId: string | null): Promise<void> {
  await sql`update fixtures set scheduled_at = ${scheduledAt}, court_id = ${courtId} where id = ${fixtureId}`;
}

describe.skipIf(!HAS_DB)("a division with no saved schedule settings has one match length everywhere", () => {
  it("the board, the officials' busy window, the court calendar and Needs you all use the sport's usual length", async () => {
    expect(FOOTBALL_MINUTES, "anti-vacuity: the sport's usual length is not the schema's 30").toBeGreaterThan(30);
    const { auth } = await seedOrg("pro");
    await seedFootballCatalog();
    const competitionId = await seedCompetition(auth);
    const { divisionId, fixtureIds } = await seedRowlessFootball(auth, competitionId);
    const [court1, court2] = await seedCourtPair(auth);

    // The board.
    expect((await getScheduleSettings(auth, divisionId)).config.matchMinutes).toBe(FOOTBALL_MINUTES);

    // Officials: one referee, two matches that overlap only if a match lasts the sport's length, not 30.
    await createOfficial(auth, { display_name: "Ref", role_keys: ["referee"] });
    await placeAt(fixtureIds[0]!, at(10 * 60), court1);
    await placeAt(fixtureIds[1]!, at(10 * 60 + FOOTBALL_MINUTES - 5), court2);
    const proposal = await autoAssignOfficials(auth, divisionId, {
      policy: { roles: ["referee"], poolLock: false, blockStay: false, fairness: "tournament", teamRefKeepDivision: false, restMinMinutes: 0, blockGapMinutes: 30 },
      rng_seed: "rowless",
    });
    expect(proposal.assignments, "the referee is busy for the whole of the first match").toHaveLength(1);
    expect(proposal.conflicts.map((c) => c.kind)).toEqual(["role_unfilled"]);

    // The court calendar: open 09:00-14:00. One match ends exactly at closing, one starts 10 minutes later and runs over.
    await placeAt(fixtureIds[2]!, at(14 * 60 - FOOTBALL_MINUTES), court1);
    await placeAt(fixtureIds[3]!, at(14 * 60 - FOOTBALL_MINUTES + 10), court1);
    const calendar = await putCourtCalendar(auth, court1, { hours: [{ weekday: 2, open_min: 540, close_min: 840 }], exceptions: [] });
    expect(calendar.strandedFixtureCount, "only the match that runs past closing").toBe(1);

    // Needs you: one match kicked off 5 minutes less than a length ago, one 5 minutes more.
    await sql`update divisions set status = 'active' where id = ${divisionId}`;
    const now = Date.now();
    await sql`update fixtures set status = 'in_play', scheduled_at = ${new Date(now - (FOOTBALL_MINUTES - 5) * MIN).toISOString()} where id = ${fixtureIds[4]!}`;
    await sql`update fixtures set status = 'in_play', scheduled_at = ${new Date(now - (FOOTBALL_MINUTES + 5) * MIN).toISOString()} where id = ${fixtureIds[5]!}`;
    const desk = await getCompetitionDesk(auth, competitionId);
    expect(desk.divisions.get(divisionId)!.attention).toContainEqual({ kind: "result_missing", count: 1, fixtureIds: [fixtureIds[5]!] });
  }, 120_000);

  it("a sibling division's write gate holds its court for the sport's usual length", async () => {
    const { auth } = await seedOrg("pro");
    await seedFootballCatalog();
    for (const feature of ["scheduling.constraints", "scheduling.board"]) {
      await sql`
        insert into org_entitlement_overrides (org_id, feature_key, bool_value)
        values (${auth.orgId}, ${feature}, true)
        on conflict (org_id, feature_key) do update set bool_value = true`;
    }
    const competitionId = await seedCompetition(auth);
    const football = await seedRowlessFootball(auth, competitionId);
    const [court1] = await seedCourtPair(auth);
    await placeAt(football.fixtureIds[0]!, at(10 * 60), court1);

    // The other division has a saved 30-minute length, so borrowing it for the football match would leave its pitch free at 10:30.
    const other = await createDivision(auth, competitionId, {
      name: "Other",
      slug: `other-${randomUUID().slice(0, 6)}`,
      sport_key: "generic",
      variant_key: "score",
      config: GENERIC_CONFIG,
    });
    await createEntrants(auth, other.id, [1, 2].map((n) => ({ kind: "individual" as const, display_name: `E${n}`, seed: n, members: [] })));
    const [stage] = await createStages(auth, other.id, { seq: 1, kind: "league", name: "League", config: {} });
    const { fixtures } = await generateStageFixtures(auth, stage!.id);
    await putScheduleSettings(auth, other.id, {
      config: { matchMinutes: 30, gapMinutes: 0, courts: [court1], perEntrantMinRest: 0, blackouts: [], sessionWindows: [] },
    });

    await expect(
      moveFixture(auth, fixtures[0]!.id, { scheduled_at: at(10 * 60 + FOOTBALL_MINUTES - 5), court_id: court1 }),
    ).rejects.toMatchObject({ code: "SCHEDULE_CONFLICT" });
    // ...and the pitch is free once the football match is over.
    await moveFixture(auth, fixtures[0]!.id, { scheduled_at: at(10 * 60 + FOOTBALL_MINUTES), court_id: court1 });
  }, 120_000);
});
