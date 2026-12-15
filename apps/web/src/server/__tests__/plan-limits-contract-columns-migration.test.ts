// The plan-limits CONTRACT migration, release B (plan 2026-12-06, PR 2 / batch G, Task G1), through the shared migration harness: a scratch
// schema migrated by the real Flyway to the migration before it (the schema release A left: the percent columns and V577's two triggers still
// there), seeded with competitions and carts as the app wrote them, then taken through the file itself. The file is found by its NAME SUFFIX.
//
// What is held:
//   1. The file APPLIES on that schema, and what it takes out is exactly the percent column on both tables, V577's two triggers and the
//      function they call: after it none of the three exists, and the two column comments no longer promise a column that is gone.
//   2. Everything the app reads survives it: every rate in basis points (locked competitions, stamped carts, never-locked ones) reads what it
//      read before, and the replacement keeps working (a lock is first-wins, a stamp moves the cart's rate).
//   3. Empty case: a database holding no competition and no cart applies, and the replacement still writes and reads.
//
// Expected values are the premise rows themselves, read back before the run; the dropped objects are named by the file's own rulebook (V577's
// trigger and function names), which is the one thing here that is typed. Nothing is read from the code under test.
// Another sport: N/A (the fee columns are not per sport).
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
const SUFFIX = "__plan_limits_contract_columns.sql";
/** V577's objects, which this file removes. */
const PERCENT_TABLES = ["competitions", "registration_groups"] as const;
const TRIGGERS = ["trg_competitions_fee_bps_from_percent", "trg_registration_groups_fee_bps_from_percent"] as const;
const FUNCTION = "fee_bps_from_legacy_percent";
/** Flyway runs of one scratch: the earlier migrations, then the file. Measured at 30 s each under load 100; the budget follows the count. */
const SCRATCH_BUDGET_MS = 3 * 180_000;

/** The percent columns that exist on the two tables of the scratch schema. */
const percentColumns = (db: postgres.Sql) => db<{ table_name: string }[]>`
  select table_name from information_schema.columns
  where table_schema = current_schema() and column_name = 'fee_percent' and table_name in ${db([...PERCENT_TABLES])}
  order by table_name`;
const triggersLeft = (db: postgres.Sql) => db<{ tgname: string }[]>`
  select t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = current_schema() and not t.tgisinternal and t.tgname in ${db([...TRIGGERS])} order by t.tgname`;
const functionsLeft = (db: postgres.Sql) => db<{ proname: string }[]>`
  select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = current_schema() and p.proname = ${FUNCTION}`;
const commentOf = async (db: postgres.Sql, table: string, column: string) =>
  (await db<{ c: string | null }[]>`select col_description(${table}::regclass, a.attnum) as c from pg_attribute a
    where a.attrelid = ${table}::regclass and a.attname = ${column}`)[0]?.c ?? "";

/** A real owner, a community subscription and the organisation that bills through it: every foreign key live. */
async function seedOrg(db: postgres.Sql): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [u] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`g1b-${s}@test.local`}, 'G1B Owner', true) returning id`;
  const [sub] = await db<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status) values (${u!.id}, 'community', 'active') returning id`;
  const [org] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id) values (${"G1B " + s}, ${"g1b-" + s}, ${u!.id}, ${sub!.id}) returning id`;
  return org!.id;
}

/** `withPercent`: the row as release A's predecessor wrote it, both lock columns in ONE statement (the percent rounded down). Only valid before
 *  this file: the column is gone after it. */
async function seedCompetition(db: postgres.Sql, orgId: string, feeBps: number | null, withPercent = false): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const percent = feeBps === null ? null : Math.floor(feeBps / 100);
  const [c] = withPercent
    ? await db<{ id: string }[]>`
        insert into competitions (org_id, name, slug, status, fee_bps, fee_percent)
        values (${orgId}, ${"G1B cup " + s}, ${"g1b-cup-" + s}, 'live', ${feeBps}, ${percent}) returning id`
    : await db<{ id: string }[]>`
        insert into competitions (org_id, name, slug, status, fee_bps) values (${orgId}, ${"G1B cup " + s}, ${"g1b-cup-" + s}, 'live', ${feeBps}) returning id`;
  return c!.id;
}

async function seedCart(db: postgres.Sql, orgId: string, competitionId: string, feeBps: number | null, withPercent = false): Promise<string> {
  const percent = feeBps === null ? null : Math.floor(feeBps / 100);
  const email = `cart-${randomUUID().slice(0, 6)}@test.local`;
  const [g] = withPercent
    ? await db<{ id: string }[]>`
        insert into registration_groups (org_id, competition_id, contact_name, contact_email, access_token_hash, currency, fee_bps, fee_percent)
        values (${orgId}, ${competitionId}, 'Cart', ${email}, ${randomUUID()}, 'gbp', ${feeBps}, ${percent}) returning id`
    : await db<{ id: string }[]>`
        insert into registration_groups (org_id, competition_id, contact_name, contact_email, access_token_hash, currency, fee_bps)
        values (${orgId}, ${competitionId}, 'Cart', ${email}, ${randomUUID()}, 'gbp', ${feeBps}) returning id`;
  return g!.id;
}

let target: number;
let previous: number;
let seeded: MigrationScratch;
const before = {
  percentColumns: [] as { table_name: string }[],
  triggers: [] as { tgname: string }[],
  functions: [] as { proname: string }[],
  fee: new Map<string, number | null>(),
};

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ version: target, previous } = migrationLocation(SUFFIX));
  seeded = await openMigrationScratch(SUFFIX);
  const db = seeded.db;

  const org = await seedOrg(db);
  // The rows the percent columns hold on the schema release A left: locked at a rate (both columns written), stamped at one, never locked.
  const lockedComp = await seedCompetition(db, org, 300, true);
  const looseComp = await seedCompetition(db, org, null, true);
  const passComp = await seedCompetition(db, org, 250, true);
  const carts = [
    await seedCart(db, org, lockedComp, 300, true),
    await seedCart(db, org, looseComp, 500, true),
    await seedCart(db, org, looseComp, null, true),
    await seedCart(db, org, passComp, 250, true),
  ];
  for (const [table, ids] of [["competitions", [lockedComp, looseComp, passComp]], ["registration_groups", carts]] as const) {
    for (const id of ids) {
      const [r] = await db.unsafe<{ fee_bps: number | null }[]>(`select fee_bps from ${table} where id = $1`, [id]);
      before.fee.set(`${table}/${id}`, r!.fee_bps);
    }
  }
  before.percentColumns = await percentColumns(db);
  before.triggers = await triggersLeft(db);
  before.functions = await functionsLeft(db);

  await seeded.apply();
}, 900_000);

afterAll(async () => {
  await seeded?.close();
});

describe.skipIf(!HAS_DB)("the plan-limits contract migration, release B: it drops the percent columns over what release A left", () => {
  it("found its file by suffix, started one migration before it, and applied", async () => {
    expect(previous).toBeLessThan(target);
    expect(await seeded.version()).toBe(target);
    // Anti-vacuity: what the claims below stand on was really there before the run.
    expect(before.percentColumns.map((r) => r.table_name), "premise: both percent columns existed").toEqual([...PERCENT_TABLES].sort());
    expect(before.triggers.map((r) => r.tgname), "premise: both triggers existed").toEqual([...TRIGGERS].sort());
    expect(before.functions.map((r) => r.proname), "premise: the trigger function existed").toEqual([FUNCTION]);
    expect(before.fee.size, "competitions and carts seeded").toBe(7);
  }, SCRATCH_BUDGET_MS);

  it("the percent columns, the two triggers and their function are gone, and the comments no longer promise a column", async () => {
    const db = seeded.db;
    expect(await percentColumns(db)).toEqual([]);
    expect(await triggersLeft(db)).toEqual([]);
    expect(await functionsLeft(db)).toEqual([]);
    for (const table of PERCENT_TABLES) {
      const comment = await commentOf(db, table, "fee_bps");
      expect(comment, `${table}.fee_bps keeps a comment`).toMatch(/basis points/);
      expect(comment, `${table}.fee_bps comment does not point at a migration still to come`).not.toMatch(/contract migration|fee_percent/);
    }
  });

  it("every rate in basis points reads what it read: locked competitions, stamped carts, and the never-locked ones", async () => {
    let checked = 0;
    for (const [key, was] of before.fee) {
      const [table, id] = key.split("/") as [string, string];
      const [r] = await seeded.db.unsafe<{ fee_bps: number | null }[]>(`select fee_bps from ${table} where id = $1`, [id]);
      expect(r, key).toBeDefined();
      expect(r!.fee_bps, key).toBe(was);
      checked++;
    }
    console.log(`contract columns: ${checked} basis-point rates checked`);
    expect(checked).toBe(before.fee.size);
    expect([...before.fee.values()], "premise: a real rate and a null both seeded").toEqual(expect.arrayContaining([250, 300, 500, null]));
  });

  it("the replacement keeps working: a cart is stamped and a competition locked in basis points alone, and a second write moves them", async () => {
    const db = seeded.db;
    const org = await seedOrg(db);
    const comp = await seedCompetition(db, org, null);
    const cart = await seedCart(db, org, comp, 250);
    await db`update competitions set fee_bps = 250 where id = ${comp} and (fee_bps is null or fee_bps = 0)`;
    await db`update competitions set fee_bps = 500 where id = ${comp} and (fee_bps is null or fee_bps = 0)`;
    await db`update registration_groups set checkout_session_id = ${"cs_" + randomUUID().slice(0, 8)}, fee_bps = 300, updated_at = now() where id = ${cart}`;
    expect((await db<{ fee_bps: number }[]>`select fee_bps from competitions where id = ${comp}`)[0]!.fee_bps, "first-wins lock").toBe(250);
    expect((await db<{ fee_bps: number }[]>`select fee_bps from registration_groups where id = ${cart}`)[0]!.fee_bps).toBe(300);
  });
});

describe.skipIf(!HAS_DB)("the plan-limits contract migration, release B: the empty case", () => {
  it("a database with no competition and no cart applies, and the replacement still writes and reads", async () => {
    const scratch = await openMigrationScratch(SUFFIX);
    try {
      const db = scratch.db;
      for (const table of PERCENT_TABLES) {
        const [{ n }] = await db.unsafe<{ n: string }[]>(`select count(*) as n from ${table}`);
        expect(Number(n), `premise: ${table} is empty`).toBe(0);
      }
      expect((await percentColumns(db)).length, "premise: the percent columns exist before the run").toBe(PERCENT_TABLES.length);
      await scratch.apply();
      expect(await scratch.version()).toBe(target);
      expect(await percentColumns(db)).toEqual([]);
      const org = await seedOrg(db);
      const comp = await seedCompetition(db, org, 275);
      expect((await db<{ fee_bps: number }[]>`select fee_bps from competitions where id = ${comp}`)[0]!.fee_bps).toBe(275);
    } finally {
      await scratch.close();
    }
  }, SCRATCH_BUDGET_MS);
});
