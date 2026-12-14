// The places-per-division and divisions-per-competition figures (plan limits PR 4, task D8), through the shared migration harness: a
// scratch schema migrated by the real Flyway to the migration before the one under test, seeded the way a staging database looks
// (an organisation above the new figures, a staff override, a division holding more places than Community will now hold), then taken
// through the file. The file is found by its NAME SUFFIX, never its number.
//
// Expected values come from the owner's decision of 2026-12-13, typed ONCE here as the decision itself (it is the oracle, not the file
// under test): places per division Community 16, Pro 64, Event Pass 128, and divisions per competition Community 4 (unchanged), Pro 10,
// Event Pass 15. What is held: the rows of those two keys are exactly those figures after the file; every OTHER plan row (the retired larger rung, and any other plan the catalogue still holds) is untouched; a staff override and every entrant already in a division keep
// their rows (a figure moves what can be ADDED, it deletes nothing); the file runs over data above the new figures without error;
// the empty database (nothing but the catalogue) applies too; and the figures are written by a statement that raises unless it hit
// exactly one row, so a catalogue row that is not where the file expects it fails the migration instead of doing nothing.
// Second call: the figure statements run again on the migrated catalogue and change nothing.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
const MIGRATION_SUFFIX = "__streaming_cost_courts_chess.sql";
const PLACES = "entrants.per_division.max";
const DIVISIONS = "divisions.per_competition.max";

/** The owner's decision (2026-12-13): the figure each plan holds after the migration. */
const DECIDED: Record<string, Record<string, number | null>> = {
  [PLACES]: { community: 16, pro: 64, event_pass: 128 },
  [DIVISIONS]: { community: 4, pro: 10, event_pass: 15 },
};

let seeded: MigrationScratch;
let empty: MigrationScratch;
/** Every plan_entitlements row of the two keys before the file, by "plan/key": what the migration may NOT touch is read from here. */
const before = new Map<string, number | null>();
let overrideOrg = "";
let entrantsBefore = 0;
let divisionsBefore = 0;

beforeAll(async () => {
  if (!HAS_DB) return;
  seeded = await openMigrationScratch(MIGRATION_SUFFIX);
  empty = await openMigrationScratch(MIGRATION_SUFFIX);
  const db = seeded.db;
  for (const r of await db<{ plan_key: string; feature_key: string; int_value: number | null }[]>`
    select plan_key, feature_key, int_value from plan_entitlements where feature_key in ${db(Object.keys(DECIDED))}`) {
    before.set(`${r.plan_key}/${r.feature_key}`, r.int_value);
  }
  // Staging-shaped data above the new figures: one division holding 40 places (Community now holds 16), one organisation with a staff
  // override of 200 places, and a competition with a pass on it.
  const owner = await user(db);
  const org = await organisation(db, owner);
  overrideOrg = org;
  await db`insert into org_entitlement_overrides (org_id, feature_key, int_value, reason) values (${org}, ${PLACES}, 200, 'seeded staff limit')`;
  const comp = await competition(db, org);
  const division = await division40(db, org, comp);
  for (let i = 0; i < 40; i++) {
    await db`insert into entrants (division_id, org_id, kind, display_name) values (${division}, ${org}, 'individual', ${"Seed " + i})`;
  }
  // ...and the same competition holding 20 divisions (a competition made when the Event Pass held 25: above every new figure).
  for (let i = 0; i < 19; i++) await division40(db, org, comp);
  [{ n: entrantsBefore }] = await db<{ n: number }[]>`select count(*)::int as n from entrants`;
  [{ n: divisionsBefore }] = await db<{ n: number }[]>`select count(*)::int as n from divisions`;
  await seeded.apply();
  await empty.apply();
}, 900_000);

afterAll(async () => {
  await seeded?.close();
  await empty?.close();
});

async function figure(db: postgres.Sql, plan: string, key: string): Promise<number | null> {
  const rows = await db<{ int_value: number | null }[]>`select int_value from plan_entitlements where plan_key = ${plan} and feature_key = ${key}`;
  expect(rows, `${plan}/${key} has exactly one row`).toHaveLength(1);
  return rows[0]!.int_value;
}

describe.skipIf(!HAS_DB)("the plan figures of the migration", () => {
  it("the harness found the migration by its suffix and anti-vacuity holds: the seed is above the new figures", async () => {
    const loc = migrationLocation(MIGRATION_SUFFIX);
    expect(loc.previous).toBeLessThan(loc.version);
    expect(await seeded.version()).toBe(loc.version);
    expect(await empty.version()).toBe(loc.version);
    expect(entrantsBefore, "the seeded division holds more places than Community's new figure").toBeGreaterThan(DECIDED[PLACES]!.community!);
    expect(divisionsBefore, "the seeded competition holds more divisions than the largest new figure").toBeGreaterThan(DECIDED[DIVISIONS]!.event_pass!);
    expect(before.size, "the before-figures were read: one row per plan that states the key").toBeGreaterThanOrEqual(5);
  });

  for (const [label, db] of [
    ["seeded", () => seeded.db],
    ["empty", () => empty.db],
  ] as const) {
    it(`${label}: every decided figure is what the owner decided`, async () => {
      let checked = 0;
      for (const [key, plans] of Object.entries(DECIDED)) {
        for (const [plan, want] of Object.entries(plans)) {
          expect(await figure(db(), plan, key), `${plan} / ${key}`).toBe(want);
          checked++;
        }
      }
      console.log(`plan-division-figures ${label} figures checked=${checked}`);
      expect(checked, "anti-vacuity: the three plans of every decided key").toBe(3 * Object.keys(DECIDED).length);
    });
  }

  it("no other plan's row moved: the retired larger rung and every other plan the catalogue holds keep their figures", async () => {
    let checked = 0;
    for (const [id, was] of before) {
      const [plan, key] = id.split("/") as [string, string];
      if (plan in DECIDED[key]!) continue;
      expect(await figure(seeded.db, plan, key), id).toBe(was);
      checked++;
    }
    expect(checked, "anti-vacuity: the other plans' rows were compared").toBeGreaterThanOrEqual(2);
  });

  it("a staff override and every place already held survive: a figure moves what can be added, it deletes nothing", async () => {
    const rows = await seeded.db<{ int_value: number | null }[]>`
      select int_value from org_entitlement_overrides where org_id = ${overrideOrg} and feature_key = ${PLACES}`;
    expect(rows.map((r) => r.int_value)).toEqual([200]);
    const [{ n }] = await seeded.db<{ n: number }[]>`select count(*)::int as n from entrants`;
    expect(n).toBe(entrantsBefore);
    const [{ d }] = await seeded.db<{ d: number }[]>`select count(*)::int as d from divisions`;
    expect(d, "a competition above the new divisions figure keeps every division").toBe(divisionsBefore);
  });

  it("second call: the figure statements, taken from the file, run again on the migrated catalogue and change nothing", async () => {
    const text = readFileSync(migrationLocation(MIGRATION_SUFFIX).file, "utf8");
    const helper = /create function pg_temp\.set_plan_figure_once[\s\S]*?\n\$\$;/.exec(text)?.[0] ?? "";
    const blocks = [...text.matchAll(/\bdo\s+\$\$[\s\S]*?\$\$;/g)].map((m) => m[0]).filter((b) => Object.keys(DECIDED).some((k) => b.includes(k)));
    expect(helper, "anti-vacuity: the helper was read from the file").toContain("raise exception");
    expect(blocks.length, "anti-vacuity: one block per decided key was read from the file").toBe(Object.keys(DECIDED).length);
    const snapshot = async () =>
      (await seeded.db`select plan_key, feature_key, int_value from plan_entitlements order by plan_key, feature_key`).map((r) => ({ ...r }));
    const was = await snapshot();
    await seeded.db.unsafe("drop function if exists pg_temp.set_plan_figure_once(text, text, integer)");
    await seeded.db.unsafe(helper);
    for (const b of blocks) await seeded.db.unsafe(b);
    expect(await snapshot()).toEqual(was);
  });

  it("a catalogue row that is not where the file expects it fails the migration: the helper raises unless it hit exactly one row", async () => {
    const text = readFileSync(migrationLocation(MIGRATION_SUFFIX).file, "utf8");
    const helper = /create function pg_temp\.set_plan_figure_once[\s\S]*?\n\$\$;/.exec(text)?.[0] ?? "";
    const name = /pg_temp\.(set_plan_figure_once)/.exec(helper)?.[1] ?? "";
    expect(name, "anti-vacuity: the helper name was read from the file").not.toBe("");
    await seeded.db.unsafe("drop function if exists pg_temp.set_plan_figure_once(text, text, integer)");
    await seeded.db.unsafe(helper);
    await expect(seeded.db.unsafe(`select pg_temp.${name}('no_such_plan', '${PLACES}', 1)`)).rejects.toThrow(/expected to update exactly one/);
    expect(await figure(seeded.db, "community", PLACES), "the refused call wrote nothing").toBe(DECIDED[PLACES]!.community);
  });
});

async function user(db: postgres.Sql): Promise<string> {
  const [u] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`figures-${randomUUID().slice(0, 8)}@test.local`}, 'Figures Owner', true) returning id`;
  return u!.id;
}

async function organisation(db: postgres.Sql, owner: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [o] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by) values (${"Figures " + s}, ${"figures-" + s}, ${owner}) returning id`;
  return o!.id;
}

async function competition(db: postgres.Sql, orgId: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [c] = await db<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Figures " + s}, ${"figures-" + s}) returning id`;
  return c!.id;
}

async function division40(db: postgres.Sql, orgId: string, competitionId: string): Promise<string> {
  const [sport] = await db<{ key: string }[]>`select key from sports limit 1`;
  const key = sport?.key ?? "generic";
  if (!sport) {
    await db`insert into sports (key, name, module_version, position_catalog) values (${key}, 'Seed sport', '1', '{}'::jsonb)`;
  }
  const s = randomUUID().slice(0, 8);
  const [d] = await db<{ id: string }[]>`
    insert into divisions (competition_id, org_id, name, slug, sport_key, variant_key, config, module_version)
    values (${competitionId}, ${orgId}, ${"Div " + s}, ${"div-" + s}, ${key}, 'default', '{}'::jsonb, '1') returning id`;
  return d!.id;
}
