// The Enterprise retirement migration (plan 2026-12-06 PR 5, Task E2; owner ruling 2026-12-14: there is no Enterprise subscription anywhere),
// through the shared migration harness: a scratch schema migrated by the real Flyway to the migration before it, seeded, then taken through it.
// The file is found by its NAME SUFFIX, never by its number.
//
// Two things are held, both about a premise the rest of PR 5 stands on:
//   1. The migration ASSERTS "no Enterprise subscription" instead of moving one. Over a database that has none it applies (and says how many
//      subscriptions it looked at); over one that has any, whatever its status, it refuses by name with the count, and a refused run leaves the
//      schema where it was, so a fixed database migrates on the next run. The `enterprise` plan rows stay (PR 6 deletes them).
//   2. The SQL resolver reads a plan key the way TypeScript does (lib/plan-keys.ts `knownPlanKey`): a key that is not Community or Pro is
//      Community. Before, `org_has_feature` took the raw key, so a subscription on `event_pass` read as the pass's whole matrix.
//
// Expected values: the guard's message names the count the test seeded; the resolver's answers are the `plan_entitlements` cells of the plan
// each key resolves to, read from the table (never from the function), the known keys being the TypeScript declaration `PLAN_KEYS`.
// Empty case: a database with no Enterprise subscription at all. Second call: a refused run, the data fixed, the run again. State
// transitions: an active and a cancelled Enterprise row both refuse. Another sport: N/A (plans are not per sport).
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PLAN_KEYS } from "@/lib/types";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
const MIGRATION_SUFFIX = "__enterprise_retired.sql";
/** The plan this migration's guard is about. */
const ENTERPRISE = "enterprise";
/** What a test that runs Flyway three times (a refusal, another, the run that applies) may take: a run is seconds on a quiet machine and was measured at
 *  30 s each at load average 100, so the budget follows the count of runs and not the vitest default. */
const FLYWAY_RUNS_BUDGET_MS = 3 * 180_000;

/** A real owner, a real subscription on `planKey`, and the organisation that bills through it: every foreign key live. */
async function seedOrg(db: postgres.Sql, planKey: string, status = "active"): Promise<{ orgId: string; subscriptionId: string }> {
  const s = randomUUID().slice(0, 8);
  const [user] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`e2-${s}@test.local`}, 'E2 Owner', true) returning id`;
  const [sub] = await db<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status) values (${user!.id}, ${planKey}, ${status}) returning id`;
  const [org] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${"E2 " + s}, ${"e2-" + s}, ${user!.id}, ${sub!.id}) returning id`;
  return { orgId: org!.id, subscriptionId: sub!.id };
}

const subscriptionCount = async (db: postgres.Sql) => Number((await db<{ n: string }[]>`select count(*) as n from subscriptions`)[0]!.n);

/** The text every failure of a Flyway run carries: Node's message, plus what the process printed. */
function failureText(err: unknown): string {
  const e = err as { message?: string; stdout?: string; stderr?: string };
  return `${e.message ?? ""}\n${e.stdout ?? ""}\n${e.stderr ?? ""}`;
}

let clean: MigrationScratch;
let refused: MigrationScratch;
let previous: number;
let target: number;

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ previous, version: target } = migrationLocation(MIGRATION_SUFFIX));
  clean = await openMigrationScratch(MIGRATION_SUFFIX);
  refused = await openMigrationScratch(MIGRATION_SUFFIX);
}, 900_000);

afterAll(async () => {
  await clean?.close();
  await refused?.close();
});

describe.skipIf(!HAS_DB)("the Enterprise retirement migration: the guard", () => {
  it("applies over a database with no Enterprise subscription, and says how many subscriptions it looked at", async () => {
    const db = clean.db;
    // Every plan the product sells or sold, except the retired one, so the guard is proven to read the KEY and not to pass over an empty table.
    const plans = (await db<{ key: string }[]>`select key from plans where key <> ${ENTERPRISE} order by key`).map((r) => r.key);
    expect(plans.length, "premise: plans other than enterprise exist").toBeGreaterThan(2);
    for (const key of plans) await seedOrg(db, key);
    await seedOrg(db, "pro", "canceled");
    const looked = await subscriptionCount(db);
    expect(looked, "premise: the table is not empty").toBeGreaterThanOrEqual(plans.length + 1);

    const notices = await clean.apply();

    expect(await clean.version()).toBe(target);
    const said = notices.find((n) => /V\d+: no subscription is on the retired enterprise plan/.test(n));
    expect(said, `the migration's notice, in: ${notices.join(" | ")}`).toBeDefined();
    expect(said).toContain(`(${looked} subscriptions checked)`);
    // The plan rows stay until PR 6: the guard moved nothing.
    const [{ n }] = await db<{ n: string }[]>`select count(*) as n from plans where key = ${ENTERPRISE}`;
    expect(Number(n)).toBe(1);
    console.log(`enterprise retirement: guard passed over ${looked} subscriptions across ${plans.length + 1} seeded states`);
  }, FLYWAY_RUNS_BUDGET_MS);

  it("the guard's own text, run again on the migrated database, raises nothing and changes no row", async () => {
    const text = readFileSync(migrationLocation(MIGRATION_SUFFIX).file, "utf8");
    const block = /\ndo \$\$[\s\S]*?\n\$\$;/.exec(text)?.[0];
    expect(block, "the migration's first DO block").toBeTruthy();
    const before = await subscriptionCount(clean.db);
    await clean.db.unsafe(block!);
    await clean.db.unsafe(block!);
    expect(await subscriptionCount(clean.db)).toBe(before);
  });

  it("refuses over Enterprise subscriptions, active or cancelled, naming how many; the refused run changes nothing, and the fixed database then migrates", async () => {
    const db = refused.db;
    const active = await seedOrg(db, ENTERPRISE);
    const cancelled = await seedOrg(db, ENTERPRISE, "canceled");
    await seedOrg(db, "pro");
    const resolverBefore = (await db<{ def: string }[]>`select pg_get_functiondef('org_has_feature(uuid,text,uuid)'::regprocedure) as def`)[0]!.def;

    let failure = "";
    try {
      await refused.apply();
    } catch (err) {
      failure = failureText(err);
    }
    expect(failure, "the run must fail").not.toBe("");
    expect(failure).toMatch(/2 subscriptions are on the retired enterprise plan/);
    expect(failure).toMatch(/Enterprise was retired 2026-12 and none was expected/);

    // Flyway runs the file in one transaction: the schema is where it was, and the resolver is still the old one.
    expect(await refused.version()).toBe(previous);
    expect((await db<{ def: string }[]>`select pg_get_functiondef('org_has_feature(uuid,text,uuid)'::regprocedure) as def`)[0]!.def).toBe(resolverBefore);

    // One by one: the count follows the data, and the last Enterprise row is what stops the run.
    await db`update subscriptions set plan_key = 'pro' where id = ${active.subscriptionId}`;
    let again = "";
    try {
      await refused.apply();
    } catch (err) {
      again = failureText(err);
    }
    expect(again).toMatch(/1 subscription is on the retired enterprise plan/);

    await db`update subscriptions set plan_key = 'pro' where id = ${cancelled.subscriptionId}`;
    await refused.apply();
    expect(await refused.version()).toBe(target);
  }, FLYWAY_RUNS_BUDGET_MS);
});

describe.skipIf(!HAS_DB)("the Enterprise retirement migration: the resolver reads a plan key the way TypeScript does", () => {
  it("a key that is not Community or Pro resolves what Community resolves; the known keys are unchanged", async () => {
    // A fresh scratch of its own: the first suite's schemas are already past this migration.
    const scratch = await openMigrationScratch(MIGRATION_SUFFIX);
    try {
      const db = scratch.db;
      const plans = (await db<{ key: string }[]>`select key from plans where key <> ${ENTERPRISE} order by key`).map((r) => r.key);
      const known = new Set<string>(PLAN_KEYS);
      const unknown = plans.filter((k) => !known.has(k));
      expect(plans.filter((k) => known.has(k)).sort(), "premise: both known plans have a row").toEqual([...PLAN_KEYS].sort());
      expect(unknown.length, "premise: a plan that is not Community or Pro has a row (event_pass)").toBeGreaterThan(0);
      expect(unknown).toContain("event_pass");

      const orgs = new Map<string, string>();
      for (const key of plans) orgs.set(key, (await seedOrg(db, key)).orgId);
      const features = (
        await db<{ feature_key: string }[]>`select distinct feature_key from plan_entitlements where bool_value is not null order by feature_key`
      ).map((r) => r.feature_key);
      expect(features.length, "premise: boolean entitlements exist").toBeGreaterThan(5);

      // The cells of the plan each key resolves to, read from the catalogue table.
      const cells = new Map<string, boolean>();
      for (const r of await db<{ plan_key: string; feature_key: string; bool_value: boolean }[]>`
        select plan_key, feature_key, bool_value from plan_entitlements where bool_value is not null`) {
        cells.set(`${r.plan_key}/${r.feature_key}`, r.bool_value);
      }
      const expected = (plan: string, feature: string) => cells.get(`${known.has(plan) ? plan : "community"}/${feature}`) ?? false;
      const answers = async () => {
        const out = new Map<string, boolean>();
        for (const plan of plans) {
          for (const feature of features) {
            const [r] = await db<{ v: boolean }[]>`select org_has_feature(${orgs.get(plan)!}, ${feature}) as v`;
            out.set(`${plan}/${feature}`, r!.v);
          }
        }
        return out;
      };

      // The witness: before the migration an unknown key read its own matrix, so some cell differs from Community's. Without one this test
      // could not tell the migration from no migration.
      const raw = await answers();
      const witnesses = unknown.flatMap((p) => features.filter((f) => raw.get(`${p}/${f}`) !== expected(p, f)).map((f) => `${p}/${f}`));
      expect(witnesses.length, "premise: the raw key reads differently from Community on some key").toBeGreaterThan(0);
      for (const plan of PLAN_KEYS) {
        for (const feature of features) expect(raw.get(`${plan}/${feature}`), `before: ${plan}/${feature}`).toBe(expected(plan, feature));
      }

      await scratch.apply();

      const now = await answers();
      const wrong = [...now].filter(([k, v]) => v !== expected(k.split("/")[0]!, k.split("/").slice(1).join("/"))).map(([k]) => k);
      expect(wrong.join(", ")).toBe("");
      const checked = plans.length * features.length;
      expect(now.size).toBe(checked);
      console.log(`enterprise retirement: resolver checked ${checked} cells over ${plans.length} plans (${unknown.join(", ")} unknown), ${witnesses.length} differed before`);
    } finally {
      await scratch.close();
    }
  }, FLYWAY_RUNS_BUDGET_MS);
});
