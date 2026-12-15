// The plan-limits CONTRACT migration, release A (plan 2026-12-06, PR 2 / batch G, Task G1), through the shared migration harness: a scratch schema
// migrated by the real Flyway to the migration before it (the schema PR 1 left: every expand-phase column, row and function still there),
// seeded with every row the expand phase repointed, then taken through the contract file itself. The file is found by its NAME SUFFIX.
//
// What is held:
//   1. The contract APPLIES on that schema, and what is left is exactly what the plan says is left: the rate columns in basis points
//      (competitions, carts) read what they read before; every plan row, plan figure and staff override that is not a percent-fee row or a
//      retired plan's row is untouched; the three live plans are all that remains of `plans`.
//   2. The resolver is untouched by it: `org_has_feature` answers every (organisation, feature) pair the same before and after, over a
//      community org, a pro org and an org holding an Event Pass on one competition (the pass clock reads `pass_ends_at`, not the
//      dropped `pass_applies`).
//   3. The refusal is the guard (V101, V271 foreign keys): a subscription on a retired plan, or a pass naming the retired rung, stops the run,
//      a refused run changes nothing, and the same run applies once the row is moved. Nothing here deletes a subscription or a pass.
//   4. Empty case: a database holding no competition, cart, pass or percent override applies, and the replacement still writes and reads.
//   5. Both directions on the schema it leaves. The percent COLUMNS and V577's two triggers are still there (they go in the next release's V591,
//      because prod.yml migrates before it deploys and the app still serving in that window is PR 1's): the app that ran before this release
//      still stamps, locks and reads through them, and this release's own code writes basis points alone, which the trigger must not touch.
//
// Expected values: the survivors are the pre-migration snapshot MINUS the rule the plan states (the percent-fee key, the two retired plan
// keys), written once below as the rulebook; the live plans are the engine's own declarations (`PLAN_KEYS`, `PASS_KEYS`); the fee figures
// are the design's (owner rulings 2026-12-06: Community 5%, Pro 3%, the Event Pass 2.5%). Nothing is read back from the code under test.
// Another sport: N/A (plans are not per sport).
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASS_KEYS } from "@/lib/currency";
import { PLAN_KEYS } from "@/lib/types";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
const SUFFIX = "__plan_limits_contract.sql";
/** The rulebook: what the contract takes out. */
const PERCENT_FEE_KEY = "registration.fee_percent";
const RETIRED_PLANS = ["event_pass_l", "enterprise"] as const;
/** Design §2 (owner rulings 2026-12-06): the card fee per live plan, in basis points. */
const FEE_BPS: Record<string, number> = { community: 500, pro: 300, event_pass: 250 };
/** Flyway runs of one scratch: the earlier migrations, then the file. Measured at 30 s each under load 100; the budget follows the count. */
const SCRATCH_BUDGET_MS = 3 * 180_000;

type PlanRow = { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null };
type OverrideRow = { org_id: string; feature_key: string; bool_value: boolean | null; int_value: number | null; reason: string | null };

const planRows = (db: postgres.Sql) => db<PlanRow[]>`
  select plan_key, feature_key, bool_value, int_value from plan_entitlements order by plan_key, feature_key`;
const overrideRows = (db: postgres.Sql) => db<OverrideRow[]>`
  select org_id, feature_key, bool_value, int_value, reason from org_entitlement_overrides order by org_id, feature_key`;
const planKeys = async (db: postgres.Sql) => (await db<{ key: string }[]>`select key from plans order by key`).map((r) => r.key);

/** The text every failure of a Flyway run carries: Node's message, plus what the process printed. */
function failureText(err: unknown): string {
  const e = err as { message?: string; stdout?: string; stderr?: string };
  return `${e.message ?? ""}\n${e.stdout ?? ""}\n${e.stderr ?? ""}`;
}

async function seedOwner(db: postgres.Sql, tag: string): Promise<string> {
  const [u] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`g1-${tag}-${randomUUID().slice(0, 6)}@test.local`}, 'G1 Owner', true) returning id`;
  return u!.id;
}

/** A real owner, a real subscription on `planKey`, and the organisation that bills through it: every foreign key live. */
async function seedOrg(db: postgres.Sql, planKey: string, status = "active"): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const ownerId = await seedOwner(db, planKey);
  const [sub] = await db<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status) values (${ownerId}, ${planKey}, ${status}) returning id`;
  const [org] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id) values (${"G1 " + s}, ${"g1-" + s}, ${ownerId}, ${sub!.id}) returning id`;
  return org!.id;
}

/** `withPercent`: the row as PR 1's app wrote it, both lock columns in ONE statement (the percent rounded down). The V577 trigger turns a
 *  percent-only UPDATE into bps, so the seed writes both at INSERT, as the app did. */
async function seedCompetition(db: postgres.Sql, orgId: string, feeBps: number | null, withPercent = false): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const percent = feeBps === null ? null : Math.floor(feeBps / 100);
  const [c] = withPercent
    ? await db<{ id: string }[]>`
        insert into competitions (org_id, name, slug, status, fee_bps, fee_percent)
        values (${orgId}, ${"G1 cup " + s}, ${"g1-cup-" + s}, 'live', ${feeBps}, ${percent}) returning id`
    : await db<{ id: string }[]>`
        insert into competitions (org_id, name, slug, status, fee_bps) values (${orgId}, ${"G1 cup " + s}, ${"g1-cup-" + s}, 'live', ${feeBps}) returning id`;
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

const grantPass = (db: postgres.Sql, orgId: string, competitionId: string, passKey: string) => db`
  insert into competition_passes (competition_id, org_id, stripe_payment_intent, pass_key) values (${competitionId}, ${orgId}, ${"pi_" + randomUUID().slice(0, 8)}, ${passKey})`;

const FEATURES = ["realtime", "scheduling.board", "officials.auto"];
async function answers(db: postgres.Sql, subjects: Record<string, { org: string; comp: string | null }>): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  for (const [name, { org, comp }] of Object.entries(subjects)) {
    for (const f of FEATURES) {
      const [r] = await db<{ v: boolean }[]>`select org_has_feature(${org}, ${f}, ${comp}) as v`;
      out.set(`${name}/${f}`, r!.v);
    }
  }
  return out;
}

let target: number;
let previous: number;
let seeded: MigrationScratch;
let notices: string[] = [];
const before = {
  plans: [] as PlanRow[],
  overrides: [] as OverrideRow[],
  planKeys: [] as string[],
  fee: new Map<string, number | null>(),
  answers: new Map<string, boolean>(),
};
let subjects: Record<string, { org: string; comp: string | null }> = {};

beforeAll(async () => {
  if (!HAS_DB) return;
  ({ version: target, previous } = migrationLocation(SUFFIX));
  seeded = await openMigrationScratch(SUFFIX);
  const db = seeded.db;

  const community = await seedOrg(db, "community");
  const pro = await seedOrg(db, "pro");
  const passed = await seedOrg(db, "community");
  // The rows the expand phase left: competitions locked at a rate (the dual-write wrote both columns), carts stamped at one, and never-locked ones.
  const lockedComp = await seedCompetition(db, pro, 300, true);
  const looseComp = await seedCompetition(db, community, null, true);
  const passComp = await seedCompetition(db, passed, 250, true);
  const carts = [
    await seedCart(db, pro, lockedComp, 300, true),
    await seedCart(db, community, looseComp, 500, true),
    await seedCart(db, community, looseComp, null, true),
    await seedCart(db, passed, passComp, 250, true),
  ];
  for (const [table, ids] of [["competitions", [lockedComp, looseComp, passComp]], ["registration_groups", carts]] as const) {
    for (const id of ids) {
      const [r] = await db.unsafe<{ fee_bps: number | null }[]>(`select fee_bps from ${table} where id = $1`, [id]);
      before.fee.set(`${table}/${id}`, r!.fee_bps);
    }
  }
  // The pass the one-rung migration repointed: on the live rung. It is what makes "the pass clock stays" a claim about a real pass.
  await grantPass(db, passed, passComp, "event_pass");
  // Staff deals: a card-fee override on each key (the percent one is what the contract takes), and a bystander on another key.
  await db`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, reason)
    values (${pro}, ${PERCENT_FEE_KEY}, null, 1, 'old percent deal'),
           (${pro}, 'registration.fee_bps', null, 100, 'bps deal'),
           (${community}, 'api.write', true, null, 'bystander')`;

  subjects = {
    community: { org: community, comp: null },
    pro: { org: pro, comp: null },
    "community+pass": { org: passed, comp: passComp },
    "community-no-pass": { org: passed, comp: looseComp },
  };
  before.plans = await planRows(db);
  before.overrides = await overrideRows(db);
  before.planKeys = await planKeys(db);
  before.answers = await answers(db, subjects);

  notices = await seeded.apply();
}, 900_000);

afterAll(async () => {
  await seeded?.close();
});

describe.skipIf(!HAS_DB)("the plan-limits contract migration: it applies over what the expand phase left", () => {
  it("found its file by suffix, started the scratch schema one migration before it, and applied", async () => {
    expect(previous).toBeLessThan(target);
    expect(await seeded.version()).toBe(target);
    // Anti-vacuity: the seeds are what the claims below stand on.
    expect(before.fee.size, "competitions and carts seeded").toBe(7);
    expect(before.plans.filter((r) => r.feature_key === PERCENT_FEE_KEY).length, "premise: percent fee rows existed").toBeGreaterThanOrEqual(3);
    for (const plan of RETIRED_PLANS) {
      expect(before.planKeys, `premise: the ${plan} plan row existed`).toContain(plan);
      expect(before.plans.filter((r) => r.plan_key === plan).length, `premise: ${plan} carried entitlement rows`).toBeGreaterThan(0);
    }
    expect(before.overrides.some((o) => o.feature_key === PERCENT_FEE_KEY), "premise: a percent override existed").toBe(true);
  }, SCRATCH_BUDGET_MS);

  it("says what it removed: the percent-fee rows and the retired plans' rows, with their counts", () => {
    const percentPlanRows = before.plans.filter((r) => r.feature_key === PERCENT_FEE_KEY).length;
    const percentOverrides = before.overrides.filter((o) => o.feature_key === PERCENT_FEE_KEY).length;
    const line = notices.find((n) => /plan_entitlements/.test(n) && /registration\.fee_percent/.test(n));
    expect(line, `the percent-fee notice, in: ${notices.join(" | ")}`).toBeDefined();
    expect(line).toContain(`${percentPlanRows} plan`);
    const overrideLine = notices.find((n) => /org_entitlement_overrides/.test(n) && /registration\.fee_percent/.test(n));
    expect(overrideLine, `the override notice, in: ${notices.join(" | ")}`).toContain(`${percentOverrides} org_entitlement_overrides`);
    const retiredLine = notices.find((n) => /retired plans/.test(n));
    expect(retiredLine, `the retired-plans notice, in: ${notices.join(" | ")}`).toContain(`${RETIRED_PLANS.length} retired plans`);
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
    console.log(`contract: ${checked} basis-point rates checked`);
    expect(checked).toBe(before.fee.size);
    expect([...before.fee.values()], "premise: a real rate and a null both seeded").toEqual(expect.arrayContaining([250, 300, 500, null]));
  });

  it("the plan matrix is the matrix minus the percent-fee key and the retired plans' rows, and the fee rates are the design's figures", async () => {
    const after = await planRows(seeded.db);
    const expected = before.plans.filter((r) => r.feature_key !== PERCENT_FEE_KEY && !(RETIRED_PLANS as readonly string[]).includes(r.plan_key));
    expect(after).toEqual(expected);
    expect(after.length, "anti-vacuity: rows survived").toBeGreaterThan(100);
    for (const [plan, bps] of Object.entries(FEE_BPS)) {
      expect(after.find((r) => r.plan_key === plan && r.feature_key === "registration.fee_bps")?.int_value, `${plan} fee`).toBe(bps);
    }
    console.log(`contract: ${after.length} plan rows survive of ${before.plans.length}`);
  });

  it("the plans left are the live ones, declared by the engine: the two plans and the one pass rung", async () => {
    expect(await planKeys(seeded.db)).toEqual([...PLAN_KEYS, ...PASS_KEYS].sort());
  });

  it("staff overrides: only the percent-fee deal went; the bps deal and the bystander are as they were", async () => {
    const after = await overrideRows(seeded.db);
    expect(after).toEqual(before.overrides.filter((o) => o.feature_key !== PERCENT_FEE_KEY));
    // Anti-vacuity: the two seeded survivors are among them (a fresh schema also carries the quick-match system org's own override).
    const kept = new Set(after.map((o) => `${o.org_id}/${o.feature_key}`));
    for (const [name, feature] of [["pro", "registration.fee_bps"], ["community", "api.write"]] as const) {
      expect(kept.has(`${subjects[name]!.org}/${feature}`), `${name}/${feature} survives`).toBe(true);
    }
    expect(after.length).toBeLessThan(before.overrides.length);
  });

  it("the resolver answers every organisation and feature as it did, the Event Pass included", async () => {
    const after = await answers(seeded.db, subjects);
    expect(after.size).toBe(Object.keys(subjects).length * FEATURES.length);
    const differing = [...after].filter(([k, v]) => before.answers.get(k) !== v).map(([k]) => k);
    expect(differing.join(", ")).toBe("");
    // Witness: the pass changes an answer the same org gets without it, so "the pass clock stays" is not "nothing resolved".
    expect([...after].filter(([k, v]) => k.startsWith("community+pass/") && v !== after.get(k.replace("community+pass/", "community-no-pass/"))).length)
      .toBeGreaterThan(0);
    console.log(`contract: ${after.size} resolver answers compared`);
  });

  it("the replacement keeps working: a cart is stamped and a competition locked in basis points alone, and a second write moves them", async () => {
    const db = seeded.db;
    const org = subjects.community!.org;
    const comp = await seedCompetition(db, org, null);
    const cart = await seedCart(db, org, comp, 250);
    await db`update competitions set fee_bps = 250 where id = ${comp} and (fee_bps is null or fee_bps = 0)`;
    await db`update competitions set fee_bps = 500 where id = ${comp} and (fee_bps is null or fee_bps = 0)`;
    await db`update registration_groups set fee_bps = 300 where id = ${cart}`;
    expect((await db<{ fee_bps: number }[]>`select fee_bps from competitions where id = ${comp}`)[0]!.fee_bps, "first-wins lock").toBe(250);
    expect((await db<{ fee_bps: number }[]>`select fee_bps from registration_groups where id = ${cart}`)[0]!.fee_bps).toBe(300);
  });
});

describe.skipIf(!HAS_DB)("the plan-limits contract migration: the schema it leaves works for the app before it and for the app after it", () => {
  // PR 1's statement shapes, copied from `git show 1439a0fdf1:` (registrations/lookups.ts `regGroupCols`, checkout.ts's stamp, checkout-completion.ts's
  // lock): the app that is still serving between this migration and this release's deploy, and after a rollback.
  it("the app before it: its cart read, its stamp and its lock still run, over the columns this release keeps", async () => {
    const db = seeded.db;
    const org = subjects.pro!.org;
    const comp = await seedCompetition(db, org, null);
    const cart = await seedCart(db, org, comp, null);
    const [read] = await db<{ fee_percent: number | null; fee_bps: number | null }[]>`
      select g.fee_percent, g.fee_bps from registration_groups g where g.id = ${cart}`;
    expect(read, "the old cart read selects fee_percent").toEqual({ fee_percent: null, fee_bps: null });
    const [stamped] = await db<{ id: string }[]>`
      update registration_groups set checkout_session_id = ${"cs_" + randomUUID().slice(0, 8)}, fee_bps = 275, fee_percent = 2, updated_at = now()
      where id = ${cart} returning id`;
    expect(stamped?.id, "the old stamp wrote both columns").toBe(cart);
    await db`update competitions set fee_bps = 275, fee_percent = 2 where id = ${comp} and (fee_bps is null or fee_bps = 0)`;
    const [after] = await db<{ fee_bps: number | null; fee_percent: number | null }[]>`select fee_bps, fee_percent from competitions where id = ${comp}`;
    expect(after, "the old lock wrote both, and bps is what the new app reads").toEqual({ fee_bps: 275, fee_percent: 2 });
  });

  it("the app before it: a percent-only write (the rollback shape) is still carried into bps by V577's trigger", async () => {
    const db = seeded.db;
    const comp = await seedCompetition(db, subjects.pro!.org, null);
    await db`update competitions set fee_percent = 3 where id = ${comp}`;
    expect((await db<{ fee_bps: number | null }[]>`select fee_bps from competitions where id = ${comp}`)[0]!.fee_bps).toBe(300);
  });

  it("this release's code, over the columns and triggers this release keeps: a write that does not name the percent is never overwritten or nulled", async () => {
    const db = seeded.db;
    const org = subjects.community!.org;
    // INSERT without fee_percent: the trigger sees a null percent and leaves a real rate, and a null, as they are.
    const locked = await seedCompetition(db, org, 250);
    const loose = await seedCompetition(db, org, null);
    expect((await db<{ fee_bps: number | null }[]>`select fee_bps from competitions where id = ${locked}`)[0]!.fee_bps).toBe(250);
    expect((await db<{ fee_bps: number | null }[]>`select fee_bps from competitions where id = ${loose}`)[0]!.fee_bps).toBeNull();
    // UPDATE of fee_bps alone (the lock, first-wins, and the cart stamp): the trigger is `update of fee_percent`, so it does not fire.
    await db`update competitions set fee_bps = 500 where id = ${loose} and (fee_bps is null or fee_bps = 0)`;
    await db`update competitions set fee_bps = 300 where id = ${loose} and (fee_bps is null or fee_bps = 0)`;
    const cart = await seedCart(db, org, loose, 250);
    await db`update registration_groups set checkout_session_id = ${"cs_" + randomUUID().slice(0, 8)}, fee_bps = 300, updated_at = now() where id = ${cart}`;
    expect((await db<{ fee_bps: number | null }[]>`select fee_bps from competitions where id = ${loose}`)[0]!.fee_bps, "first-wins lock").toBe(500);
    expect((await db<{ fee_bps: number | null; fee_percent: number | null }[]>`select fee_bps, fee_percent from registration_groups where id = ${cart}`)[0])
      .toEqual({ fee_bps: 300, fee_percent: null });
  });
});

describe.skipIf(!HAS_DB)("the plan-limits contract migration: the foreign keys are the guard", () => {
  it("refuses over a subscription on a retired plan, active or cancelled; a refused run changes nothing; the moved row then migrates", async () => {
    const scratch = await openMigrationScratch(SUFFIX);
    try {
      const db = scratch.db;
      const active = await seedOrg(db, "enterprise");
      await seedOrg(db, "pro");
      const planRowsBefore = await planRows(db);
      const keysBefore = await planKeys(db);
      const [{ owner }] = await db<{ owner: string }[]>`select owner_user_id as owner from subscriptions where plan_key = 'enterprise'`;

      let failure = "";
      try {
        await scratch.apply();
      } catch (err) {
        failure = failureText(err);
      }
      expect(failure, "the run must fail").not.toBe("");
      expect(failure).toMatch(/subscriptions_plan_key_fkey|violates foreign key/);
      expect(await scratch.version(), "a refused run leaves the schema where it was").toBe(previous);
      expect(await planRows(db)).toEqual(planRowsBefore);
      expect(await planKeys(db)).toEqual(keysBefore);
      expect(Number((await db<{ n: string }[]>`select count(*) as n from subscriptions where plan_key = 'enterprise'`)[0]!.n), "nothing deleted a subscription").toBe(1);

      // Cancelled is still a row, and is still the key.
      await db`update subscriptions set status = 'canceled' where owner_user_id = ${owner}`;
      let again = "";
      try {
        await scratch.apply();
      } catch (err) {
        again = failureText(err);
      }
      expect(again, "a cancelled subscription refuses too").toMatch(/violates foreign key/);

      await db`update subscriptions set plan_key = 'pro' where id = (select subscription_id from organizations where id = ${active})`;
      await scratch.apply();
      expect(await scratch.version()).toBe(target);
    } finally {
      await scratch.close();
    }
  }, SCRATCH_BUDGET_MS);

  it("refuses over a pass naming the retired rung and leaves the pass row alone; repointed to the live rung, it migrates", async () => {
    const scratch = await openMigrationScratch(SUFFIX);
    try {
      const db = scratch.db;
      const org = await seedOrg(db, "community");
      const comp = await seedCompetition(db, org, null);
      await grantPass(db, org, comp, "event_pass_l");

      let failure = "";
      try {
        await scratch.apply();
      } catch (err) {
        failure = failureText(err);
      }
      expect(failure, "the run must fail").not.toBe("");
      expect(failure).toMatch(/competition_passes_pass_key_fkey|violates foreign key/);
      expect(await scratch.version()).toBe(previous);
      expect((await db<{ pass_key: string }[]>`select pass_key from competition_passes where competition_id = ${comp}`).map((r) => r.pass_key), "the migration deletes no pass").toEqual(["event_pass_l"]);

      await db`update competition_passes set pass_key = 'event_pass' where competition_id = ${comp}`;
      await scratch.apply();
      expect(await scratch.version()).toBe(target);
      expect((await db<{ pass_key: string }[]>`select pass_key from competition_passes where competition_id = ${comp}`).map((r) => r.pass_key)).toEqual(["event_pass"]);
    } finally {
      await scratch.close();
    }
  }, SCRATCH_BUDGET_MS);
});

describe.skipIf(!HAS_DB)("the plan-limits contract migration: the empty case", () => {
  it("a database with no competition, cart, pass or percent override applies, and says it removed none of them", async () => {
    const scratch = await openMigrationScratch(SUFFIX);
    try {
      const db = scratch.db;
      for (const table of ["competitions", "registration_groups", "competition_passes"]) {
        const [{ n }] = await db.unsafe<{ n: string }[]>(`select count(*) as n from ${table}`);
        expect(Number(n), `premise: ${table} is empty`).toBe(0);
      }
      // A fresh schema holds one subscription and one override (the quick-match system org's), and none of them is a retired plan or the percent-fee key.
      expect(Number((await db<{ n: string }[]>`select count(*) as n from subscriptions where plan_key in ${db([...RETIRED_PLANS])}`)[0]!.n)).toBe(0);
      expect(Number((await db<{ n: string }[]>`select count(*) as n from org_entitlement_overrides where feature_key = ${PERCENT_FEE_KEY}`)[0]!.n)).toBe(0);
      const planRowsBefore = await planRows(db);
      const out = await scratch.apply();
      expect(await scratch.version()).toBe(target);
      expect(out.some((n) => /registration\.fee_percent/.test(n)), `the notices, in: ${out.join(" | ")}`).toBe(true);
      expect(await planRows(db)).toEqual(
        planRowsBefore.filter((r) => r.feature_key !== PERCENT_FEE_KEY && !(RETIRED_PLANS as readonly string[]).includes(r.plan_key)),
      );
    } finally {
      await scratch.close();
    }
  }, SCRATCH_BUDGET_MS);
});
