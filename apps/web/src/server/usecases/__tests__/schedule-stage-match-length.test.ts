// Task 9 (match length by stage): Auto-schedule and the board's write gate place and judge every match at ITS stage's length.
//
// One division, two courts, two stages of one league each: stage A plays at the division's 10 minutes, stage B at its own 20.
// Real Postgres; skipped without DATABASE_URL. The solver is unreachable (port 1), so the greedy placer answers: deterministic.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { applySchedule, autoSchedule, moveFixture, putScheduleSettings, validateSchedule } from "../schedule";
import { createVenue, createCourt } from "../venues";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const MIN = 60_000;
/** The numbers the organiser typed: the division's length, and stage B's own. */
const A_MINUTES = 10;
const B_MINUTES = 20;
const START_AT = "2030-06-10T08:00:00.000Z";

interface Seeded {
  auth: AuthCtx;
  divisionId: string;
  stageA: string;
  stageB: string;
  courts: [string, string];
}

/** A division with two league stages of 6 matches each. `bMinutes` is what stage B is set to (null leaves it with the division's). */
async function seed(bMinutes: number | null, noBackToBack = false): Promise<Seeded> {
  const { auth } = await seedOrg("pro");
  for (const feature of ["scheduling.constraints", "scheduling.board"]) {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value)
      values (${auth.orgId}, ${feature}, true)
      on conflict (org_id, feature_key) do update set bool_value = true`;
  }
  const tag = randomUUID().slice(0, 6);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: `Stage Length ${tag}`, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: `Div ${tag}`,
    slug: `stage-length-${tag}`,
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  const venue = await createVenue(auth, { name: "Main", sort: 0 });
  const c1 = await createCourt(auth, venue.id, { name: "Court 1", sort: 0, tags: [] });
  const c2 = await createCourt(auth, venue.id, { name: "Court 2", sort: 1, tags: [] });
  await createEntrants(
    auth,
    division.id,
    [1, 2, 3, 4].map((n) => ({ kind: "individual" as const, display_name: `E${n}`, seed: n, members: [] })),
  );
  const [a] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "Groups", config: {} });
  const [b] = await createStages(auth, division.id, { seq: 2, kind: "league", name: "Final round", config: {} });
  await putScheduleSettings(auth, division.id, {
    config: {
      startAt: START_AT,
      matchMinutes: A_MINUTES,
      gapMinutes: 0,
      courts: [c1.id, c2.id],
      perEntrantMinRest: 0,
      blackouts: [],
      sessionWindows: [],
      ...(bMinutes === null ? {} : { stageMatchMinutes: { [b!.id]: bMinutes } }),
      ...(noBackToBack ? { constraints: { noBackToBack: true, startWindows: [], fieldFairness: "off" as const, parallelism: "mixed" as const, crossPersonClash: "warn" as const } } : {}),
    },
  });
  expect((await generateStageFixtures(auth, a!.id)).fixtures).toHaveLength(6);
  expect((await generateStageFixtures(auth, b!.id)).fixtures).toHaveLength(6);
  return { auth, divisionId: division.id, stageA: a!.id, stageB: b!.id, courts: [c1.id, c2.id] };
}

async function scheduleStage(s: Seeded, stageId: string): Promise<{ fixture_id: string; scheduled_at: string; court_id: string }[]> {
  const proposal = await autoSchedule(s.auth, stageId, { only_unlocked: false, mode: "build" });
  expect(proposal.assignments, "every match of the stage is placed").toHaveLength(6);
  const rows = proposal.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id }));
  await applySchedule(s.auth, stageId, { assignments: rows, source: "auto" });
  return rows;
}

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

describe.skipIf(!HAS_DB)("a stage with its own match length", () => {
  it("Auto-schedule keeps both stages' matches apart on each court, and the board refuses a card into the longer match", async () => {
    const s = await seed(B_MINUTES);
    await scheduleStage(s, s.stageA);
    await scheduleStage(s, s.stageB);

    const placed = await sql<{ id: string; stage_id: string; scheduled_at: Date; court_id: string }[]>`
      select id, stage_id, scheduled_at, court_id from fixtures where division_id = ${s.divisionId} order by scheduled_at`;
    expect(placed).toHaveLength(12);
    // The length of each card is what was TYPED for its stage, never read back from the code under test.
    const minutesOf = (stageId: string): number => (stageId === s.stageB ? B_MINUTES : A_MINUTES);
    let pairs = 0;
    for (const x of placed) {
      for (const y of placed) {
        if (x.id >= y.id || x.court_id !== y.court_id) continue;
        pairs += 1;
        const xs = x.scheduled_at.getTime();
        const ys = y.scheduled_at.getTime();
        const apart = xs + minutesOf(x.stage_id) * MIN <= ys || ys + minutesOf(y.stage_id) * MIN <= xs;
        expect(apart, `${x.id} and ${y.id} on one court overlap`).toBe(true);
      }
    }
    expect(pairs, "anti-vacuity: some pair shared a court").toBeGreaterThan(0);

    // The differential: a 10-minute match dropped into the second half of a 20-minute one. With one 10-minute length it would be
    // accepted (the long match would end at the half); at its own 20 it is a court clash.
    const long = placed.find((f) => f.stage_id === s.stageB)!;
    const short = placed.find((f) => f.stage_id === s.stageA)!;
    await expect(
      moveFixture(s.auth, short.id, {
        scheduled_at: new Date(long.scheduled_at.getTime() + (A_MINUTES * MIN)).toISOString(),
        court_id: long.court_id,
      }),
    ).rejects.toMatchObject({ code: "SCHEDULE_CONFLICT" });
  }, 240_000);

  it("with one match between, a pair is held to the longer of its two matches, at the write gate and on the board alike", async () => {
    const s = await seed(B_MINUTES, true);
    const fx = await sql<{ id: string; stage_id: string; round_no: number; home_entrant_id: string; away_entrant_id: string }[]>`
      select id, stage_id, round_no, home_entrant_id, away_entrant_id from fixtures where division_id = ${s.divisionId}`;
    const of = (stageId: string, round: number, entrant: string) => {
      const f = fx.find((x) => x.stage_id === stageId && x.round_no === round && [x.home_entrant_id, x.away_entrant_id].includes(entrant));
      expect(f, `a round ${round} match of one entrant`).toBeDefined();
      return f!.id;
    };
    const entrant = fx.find((x) => x.stage_id === s.stageA && x.round_no === 1)!.home_entrant_id;
    const [a1, a2, a3, b1] = [of(s.stageA, 1, entrant), of(s.stageA, 2, entrant), of(s.stageA, 3, entrant), of(s.stageB, 1, entrant)];
    const atMinute = (m: number) => new Date(Date.parse(START_AT) + m * MIN).toISOString();
    const rest = (conflicts: { fixture_id: string; code: string }[]) => conflicts.filter((c) => c.code === "warn.rest").map((c) => c.fixture_id).sort();

    // Two 10-minute matches with exactly one 10-minute match between them: nothing to warn about.
    await moveFixture(s.auth, a1!, { scheduled_at: atMinute(0), court_id: s.courts[0] });
    expect(rest(await moveFixture(s.auth, a2!, { scheduled_at: atMinute(A_MINUTES * 2), court_id: s.courts[1] }))).toEqual([]);
    // The 20-minute match runs 12:00 to 12:20; a 10-minute one 15 minutes later owes it a 20-minute gap, not 10.
    await moveFixture(s.auth, b1!, { scheduled_at: atMinute(240), court_id: s.courts[0] });
    const gap = A_MINUTES + 5;
    const moved = await moveFixture(s.auth, a3!, { scheduled_at: atMinute(240 + B_MINUTES + gap), court_id: s.courts[1] });
    expect(rest(moved), "the write gate warns about the moved card").toEqual([a3]);
    const board = await validateSchedule(s.auth, s.divisionId);
    expect(rest(board.conflicts), "the board warns about the same pair, on both its cards, and on no other").toEqual([a3, b1].sort());
  }, 240_000);

  it("a stage with no length of its own schedules exactly as the division does", async () => {
    // Stage B is the one the entry names, so stage B is the one scheduled.
    const plain = await seed(null);
    const same = await seed(A_MINUTES);
    const a = await scheduleStage(plain, plain.stageB);
    const b = await scheduleStage(same, same.stageB);
    const shape = (rows: typeof a, courts: readonly string[]) =>
      rows.map((r) => `${r.scheduled_at}@${courts.indexOf(r.court_id)}`).sort();
    expect(shape(a, plain.courts)).toHaveLength(6);
    expect(shape(b, same.courts)).toEqual(shape(a, plain.courts));
  }, 240_000);
});
