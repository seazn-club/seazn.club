// Schedule board, exact times (Task 7): a start typed to the minute in the move panel is stored exactly, locks the match, and the
// automatic tools leave it where it is. The board sends ONE PATCH for it: `{ scheduled_at, court_id, schedule_locked: true }`.
//
// Driven through the real usecases: `patchFixture` (the route's own door), then the real `autoSchedule` in both follow-up modes (Re-plan
// is `reflow`, Improve times is `polish`) and `applySchedule`, reading what the database holds. The board here is deliberately far from
// compact (a match moved three hours later) so that "it did not move" is the lock's doing, not a board with nothing to improve.
//
// Real Postgres required; skipped without DATABASE_URL.
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { createStages, generateStageFixtures } from "../stages";
import { applySchedule, autoSchedule, putScheduleSettings } from "../schedule";
import { patchFixture } from "../fixtures";
import { createVenue, createCourt } from "../venues";

const HAS_DB = !!process.env.DATABASE_URL;

const T0 = "2026-08-01T09:00:00.000Z";
const MIN = 60_000;

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Org " + suffix}, ${"org-" + suffix})
    returning id`;
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('generic', 'score', 'Score', ${sql.json({ resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false })}, true)
    on conflict do nothing`;
  for (const feature of ["scheduling.constraints", "scheduling.board", "scheduling.multi_division"]) {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value)
      values (${orgId}, ${feature}, true)
      on conflict (org_id, feature_key) do update set bool_value = true`;
  }
  return { orgId, via: "session", userId: null, role: "owner", keyId: null };
}

async function seedStage(auth: AuthCtx): Promise<{ stageId: string; court: string }> {
  const competition = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Free minute " + randomUUID().slice(0, 6),
    visibility: "private",
    branding: {},
  });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: 4 }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "L", config: {} });
  const venue = await createVenue(auth, { name: "Main", sort: 0 });
  const c1 = await createCourt(auth, venue.id, { name: "C1", sort: 0, tags: [] });
  const c2 = await createCourt(auth, venue.id, { name: "C2", sort: 1, tags: [] });
  await putScheduleSettings(auth, division.id, {
    config: {
      startAt: T0,
      matchMinutes: 30,
      gapMinutes: 0,
      courts: [c1.id, c2.id],
      perEntrantMinRest: 30,
      blackouts: [],
      sessionWindows: [],
    },
    tz: "UTC",
  });
  await generateStageFixtures(auth, stage.id);
  return { stageId: stage.id, court: c1.id };
}

type Row = { id: string; scheduled_at: Date; court_id: string; schedule_locked: boolean; schedule_source: string };
const rowOf = async (id: string): Promise<Row> =>
  (await sql<Row[]>`select id, scheduled_at, court_id, schedule_locked, schedule_source from fixtures where id = ${id}`)[0]!;

/** Build and apply a board, then return the match placed LATEST (the last round), so a later move cannot break round order. */
async function appliedBoard(auth: AuthCtx, stageId: string): Promise<{ last: string; lastAt: number; lastCourt: string }> {
  const built = await autoSchedule(auth, stageId, { only_unlocked: false, mode: "build" });
  await applySchedule(auth, stageId, {
    assignments: built.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
    source: "auto",
  });
  const latest = [...built.assignments].sort((a, b) => Date.parse(b.scheduled_at) - Date.parse(a.scheduled_at))[0]!;
  return { last: latest.fixture_id, lastAt: Date.parse(latest.scheduled_at), lastCourt: latest.court_id! };
}

describe.skipIf(!HAS_DB)("a start typed to the minute is kept exactly, locked, and left alone by the automatic tools", () => {
  it("stores the typed minute, locks it as a manual placement, and survives Re-plan and Improve times", async () => {
    const auth = await seedOrg();
    const { stageId } = await seedStage(auth);
    const { last, lastAt, lastCourt } = await appliedBoard(auth, stageId);

    // The move panel's one request: a start at an odd minute, three hours later than the solver had it, and the lock.
    const typed = new Date(lastAt + 187 * MIN); // lastAt + 3h07m: minute :07 more than any slot the solver would choose
    expect(typed.getUTCMinutes() % 5, "a minute no row size reaches").not.toBe(0);
    await patchFixture(auth, last, { scheduled_at: typed.toISOString(), court_id: lastCourt, schedule_locked: true });
    const moved = await rowOf(last);
    expect(moved.scheduled_at.toISOString()).toBe(typed.toISOString());
    expect(moved.schedule_locked).toBe(true);
    expect(moved.schedule_source).toBe("manual");

    for (const mode of ["reflow", "polish"] as const) {
      const out = await autoSchedule(auth, stageId, { only_unlocked: true, mode });
      await applySchedule(auth, stageId, {
        assignments: out.assignments.map((a) => ({ fixture_id: a.fixture_id, scheduled_at: a.scheduled_at, court_id: a.court_id })),
        source: "auto",
      });
      const after = await rowOf(last);
      expect(after.scheduled_at.toISOString(), `${mode} left the typed minute alone`).toBe(typed.toISOString());
      expect(after.schedule_locked, `${mode} kept the lock`).toBe(true);
    }
  }, 240_000);

  it("a second move to another minute keeps the lock; once it is unlocked, Improve times may move it", async () => {
    const auth = await seedOrg();
    const { stageId } = await seedStage(auth);
    const { last, lastAt, lastCourt } = await appliedBoard(auth, stageId);

    const first = new Date(lastAt + 187 * MIN);
    await patchFixture(auth, last, { scheduled_at: first.toISOString(), court_id: lastCourt, schedule_locked: true });
    const second = new Date(first.getTime() + 6 * MIN); // 09:13 after 09:07, in the plan's words
    await patchFixture(auth, last, { scheduled_at: second.toISOString(), court_id: lastCourt, schedule_locked: true });
    const kept = await rowOf(last);
    expect(kept.scheduled_at.toISOString()).toBe(second.toISOString());
    expect(kept.schedule_locked).toBe(true);

    // Unlocked, the same match is the solver's to move: Improve times pulls it back towards the compact board it was part of.
    await patchFixture(auth, last, { schedule_locked: false });
    const out = await autoSchedule(auth, stageId, { only_unlocked: true, mode: "polish" });
    const proposed = out.assignments.find((a) => a.fixture_id === last);
    expect(proposed, "unlocked, the match is part of the run").toBeDefined();
    expect(Date.parse(proposed!.scheduled_at), "and the run moves it").not.toBe(second.getTime());
  }, 240_000);
});
