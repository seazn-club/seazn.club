// The Online Chess package's own rate (plan limits PR 4, task D4), through the shared migration harness: a scratch schema migrated by the
// real Flyway to the migration before the one under test, seeded the way a database looks while packages exist (a paid package, a paid
// one with cameras, an unpaid one, a paid one on the off-sale size 256, a refunded one), then taken through the file. The file is found by
// its NAME SUFFIX, never its number.
//
// Expected values are the OWNER'S rulings of 2026-12-13, typed once here as the decision itself (it is the oracle, not the file under
// test): a package that exists before the file was bought at 1 credit per 16 players and keeps rate 1; a package written by the app
// version running before the deploy (an insert that never names the column) reads rate 1 too; a rate below 1 is refused by the
// table; the table's size CHECK is NOT changed, so a row on the off-sale size 256 stays valid.
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
const MIGRATION_SUFFIX = "__streaming_cost_courts_chess.sql";
const CHECK_VIOLATION = "23514";

let seeded: MigrationScratch;
let empty: MigrationScratch;
const ids: Record<string, string> = {};
let rowsBefore: { id: string; credits_paid: number; credits_refunded: number; credits_forfeited: number; size: number }[] = [];
let org = "";

beforeAll(async () => {
  if (!HAS_DB) return;
  seeded = await openMigrationScratch(MIGRATION_SUFFIX);
  empty = await openMigrationScratch(MIGRATION_SUFFIX);
  const db = seeded.db;
  const owner = await user(db);
  org = await organisation(db, owner);
  const comp = await competition(db, org);
  // The four shapes V560's CHECKs allow, each on its own division (one live row per division) plus a refunded one beside a live one.
  ids.unpaid16 = await seedPackage(db, org, comp, { size: 16 });
  ids.paid16 = await seedPackage(db, org, comp, { size: 16, paid: { credits: 1, cameras: false, by: owner } });
  ids.paid64Cameras = await seedPackage(db, org, comp, { size: 64, paid: { credits: 8, cameras: true, by: owner } });
  ids.paid256 = await seedPackage(db, org, comp, { size: 256, paid: { credits: 16, cameras: false, by: owner } });
  ids.refunded32 = await seedPackage(db, org, comp, { size: 32, paid: { credits: 2, cameras: false, by: owner }, refunded: true });
  rowsBefore = await db`select id, credits_paid, credits_refunded, credits_forfeited, size from division_online_packages order by id`;
  await seeded.apply();
  await empty.apply();
}, 900_000);

afterAll(async () => {
  await seeded?.close();
  await empty?.close();
});

describe.skipIf(!HAS_DB)("the package rate column of the migration", () => {
  it("the harness found the migration by its suffix, and the seed holds every shape (anti-vacuity: 5 rows, 3 paid-and-live)", async () => {
    const loc = migrationLocation(MIGRATION_SUFFIX);
    expect(await seeded.version()).toBe(loc.version);
    expect(await empty.version()).toBe(loc.version);
    expect(rowsBefore, "the seed is five package rows").toHaveLength(5);
    expect(rowsBefore.filter((r) => r.credits_paid > 0), "four of them were paid").toHaveLength(4);
    expect(rowsBefore.map((r) => r.size).sort((a, b) => a - b), "one is on the off-sale size").toEqual([16, 16, 32, 64, 256]);
  });

  it("every row that existed before reads rate 1 (what it was charged), whatever its state, and no credit figure moved", async () => {
    const rows = await seeded.db<{ id: string; credits_per_16: number; credits_paid: number; credits_refunded: number; credits_forfeited: number; size: number }[]>`
      select id, credits_per_16, credits_paid, credits_refunded, credits_forfeited, size from division_online_packages order by id`;
    expect(rows).toHaveLength(rowsBefore.length);
    let checked = 0;
    for (const r of rows) {
      expect(r.credits_per_16, `package ${r.id}`).toBe(1);
      const was = rowsBefore.find((b) => b.id === r.id)!;
      expect({ paid: r.credits_paid, refunded: r.credits_refunded, forfeited: r.credits_forfeited, size: r.size }).toEqual({
        paid: was.credits_paid, refunded: was.credits_refunded, forfeited: was.credits_forfeited, size: was.size,
      });
      checked += 1;
    }
    console.log(`online-package-rate seeded rows checked=${checked}`);
    expect(checked, "anti-vacuity: all five seeded rows were read").toBe(5);
  });

  it("an insert that never names the column (the app version running before the deploy) reads rate 1", async () => {
    const comp = await competition(seeded.db, org);
    const id = await seedPackage(seeded.db, org, comp, { size: 32 });
    const [r] = await seeded.db<{ credits_per_16: number }[]>`select credits_per_16 from division_online_packages where id = ${id}`;
    expect(r!.credits_per_16).toBe(1);
  });

  it("the column holds a rate of 1 or more: 2 is accepted, 1 is accepted, 0 and a negative are refused by the table", async () => {
    const comp = await competition(seeded.db, org);
    const accepted: number[] = [];
    for (const rate of [1, 2, 3]) {
      const d = await division(seeded.db, org, comp);
      await seeded.db`insert into division_online_packages (org_id, division_id, division_name, size, credits_per_16) values (${org}, ${d}, 'rate', 16, ${rate})`;
      accepted.push(rate);
    }
    expect(accepted).toEqual([1, 2, 3]);
    const refused: number[] = [];
    for (const rate of [0, -1]) {
      const d = await division(seeded.db, org, comp);
      await expect(
        seeded.db`insert into division_online_packages (org_id, division_id, division_name, size, credits_per_16) values (${org}, ${d}, 'rate', 16, ${rate})`,
      ).rejects.toMatchObject({ code: CHECK_VIOLATION });
      refused.push(rate);
    }
    expect(refused, "anti-vacuity: both off-range rates were driven to their refusal").toEqual([0, -1]);
    // the column cannot be left null either
    const d = await division(seeded.db, org, comp);
    await expect(
      seeded.db`insert into division_online_packages (org_id, division_id, division_name, size, credits_per_16) values (${org}, ${d}, 'rate', 16, null)`,
    ).rejects.toMatchObject({ code: "23502" });
  });

  it("the size CHECK is untouched: a package on the off-sale size 256 still reads, and a new one on 256 is still accepted by the table", async () => {
    const comp = await competition(seeded.db, org);
    const d = await division(seeded.db, org, comp);
    await seeded.db`insert into division_online_packages (org_id, division_id, division_name, size) values (${org}, ${d}, 'old size', 256)`;
    const [r] = await seeded.db<{ size: number; credits_per_16: number }[]>`select size, credits_per_16 from division_online_packages where id = ${ids.paid256!}`;
    expect(r).toEqual({ size: 256, credits_per_16: 1 });
  });

  it("the empty database (nothing but the catalogue) takes the file, and the column is a whole number of credits", async () => {
    const [col] = await empty.db<{ data_type: string; column_default: string | null; is_nullable: string }[]>`
      select data_type, column_default, is_nullable from information_schema.columns
       where table_schema = current_schema() and table_name = 'division_online_packages' and column_name = 'credits_per_16'`;
    expect(col).toEqual({ data_type: "smallint", column_default: "1", is_nullable: "NO" });
    const [{ n }] = await empty.db<{ n: number }[]>`select count(*)::int as n from division_online_packages`;
    expect(n).toBe(0);
  });
});

async function user(db: postgres.Sql): Promise<string> {
  const [u] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`rate-${randomUUID().slice(0, 8)}@test.local`}, 'Rate Owner', true) returning id`;
  return u!.id;
}

async function organisation(db: postgres.Sql, owner: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [o] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by) values (${"Rate " + s}, ${"rate-" + s}, ${owner}) returning id`;
  return o!.id;
}

async function competition(db: postgres.Sql, orgId: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [c] = await db<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Rate " + s}, ${"rate-" + s}) returning id`;
  return c!.id;
}

async function division(db: postgres.Sql, orgId: string, competitionId: string): Promise<string> {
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

/** A package row as it can exist BEFORE the file: written by the columns V560 declares, never naming the new one. */
async function seedPackage(
  db: postgres.Sql, orgId: string, competitionId: string,
  o: { size: number; paid?: { credits: number; cameras: boolean; by: string }; refunded?: boolean },
): Promise<string> {
  const d = await division(db, orgId, competitionId);
  const [p] = await db<{ id: string }[]>`
    insert into division_online_packages (org_id, division_id, division_name, size, cameras_paid, credits_paid, paid_at, paid_by, credits_refunded, refunded_at)
    values (${orgId}, ${d}, 'seed', ${o.size}, ${o.paid?.cameras ?? null}, ${o.paid?.credits ?? 0}, ${o.paid ? db`now()` : null}, ${o.paid?.by ?? null},
            ${o.refunded ? o.paid!.credits : 0}, ${o.refunded ? db`now()` : null})
    returning id`;
  return p!.id;
}
