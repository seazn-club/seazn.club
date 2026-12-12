// Section 1 of the Event Pass migration, one rung (plan 2026-12-06 Task C1), through the shared migration harness: a scratch schema
// migrated by the real Flyway to the migration before it, seeded the way a database that holds larger passes looks, then taken through it.
// The file is found by its NAME SUFFIX, never by its number: a second branch to merge renumbers it and no test, constant or comment here moves.
//
// What is held: every pass that names the retired larger rung names `event_pass` after the file, with everything else about the
// row untouched; the count the migration prints is the count that was repointed; a database with no such pass repoints none and
// says so (the empty case); the rung's `plans` and `plan_entitlements` rows stay for the app version still running before the
// deploy (expand-only); and a payment-refusal history row that names the retired rung is history, not a pass, and is not touched.
//
// Expected values come from the seed (rows counted as they are inserted), never from the migration. Another sport: N/A (no sport
// input). Second call: section 1 is run AGAIN, from the file, on the data it has already migrated: it must not error, must repoint
// nothing and change no row; and a larger pass that arrives after the first run (the old app writing one in the migrate -> deploy window)
// is still repointed, so the second run is not a no-op by construction. The empty scratch covers a database with nothing to move.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrationLocation, openMigrationScratch, type MigrationScratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;
/** The suffix that names the migration whatever its number becomes (the plan's rule: a second branch to merge renumbers, no test moves). */
const MIGRATION_SUFFIX = "__event_pass_clock_and_credits.sql";
const RETIRED = "event_pass_l";
const LIVE = "event_pass";

let seeded: MigrationScratch;
let empty: MigrationScratch;
let seededNotices: string[] = [];
let emptyNotices: string[] = [];
/** The passes the seeded scratch held before the migration: id -> what the row said. */
const before = new Map<string, { pass_key: string; org_id: string; stripe_payment_intent: string | null; purchased_at: string }>();
let retiredSeeded = 0;
let liveSeeded = 0;
let planRowsBefore = 0;
let entitlementRowsBefore = 0;

beforeAll(async () => {
  if (!HAS_DB) return;
  seeded = await openMigrationScratch(MIGRATION_SUFFIX);
  empty = await openMigrationScratch(MIGRATION_SUFFIX);
  const db = seeded.db;
  const owner = await user(db);
  const orgA = await org(db, owner);
  const orgB = await org(db, owner);
  // Three larger passes (two orgs, one with a payment intent and one without), and two passes of the one rung that stays.
  const plan: [string, string, string | null][] = [
    [orgA, RETIRED, "pi_seed_a"],
    [orgA, RETIRED, null],
    [orgB, RETIRED, "pi_seed_b"],
    [orgA, LIVE, "pi_seed_c"],
    [orgB, LIVE, null],
  ];
  for (const [orgId, passKey, intent] of plan) {
    const comp = await competition(db, orgId);
    await db`
      insert into competition_passes (competition_id, org_id, pass_key, stripe_payment_intent)
      values (${comp}, ${orgId}, ${passKey}, ${intent})`;
    if (passKey === RETIRED) retiredSeeded++;
    else liveSeeded++;
  }
  // A refusal the old app wrote for the larger rung: history that a human resolves, never a pass.
  await db`
    insert into pass_mint_refusals (stripe_ref, session_id, org_id, competition_id, pass_key, reason)
    values ('pi_refused_seed', 'cs_refused_seed', ${orgA}, ${randomUUID()}, ${RETIRED}, 'price_mismatch')`;
  for (const r of await db<{ competition_id: string; pass_key: string; org_id: string; stripe_payment_intent: string | null; purchased_at: Date }[]>`
    select competition_id, pass_key, org_id, stripe_payment_intent, purchased_at from competition_passes`) {
    before.set(r.competition_id, {
      pass_key: r.pass_key,
      org_id: r.org_id,
      stripe_payment_intent: r.stripe_payment_intent,
      purchased_at: r.purchased_at.toISOString(),
    });
  }
  [{ n: planRowsBefore }] = await db<{ n: number }[]>`select count(*)::int as n from plans where key = ${RETIRED}`;
  [{ n: entitlementRowsBefore }] = await db<{ n: number }[]>`select count(*)::int as n from plan_entitlements where plan_key = ${RETIRED}`;

  seededNotices = await seeded.apply();
  emptyNotices = await empty.apply();
}, 900_000);

afterAll(async () => {
  await seeded?.close();
  await empty?.close();
});

describe.skipIf(!HAS_DB)("Event Pass migration §1: one rung", () => {
  it("the harness found the migration by its suffix and started both scratch schemas one migration before it", async () => {
    const loc = migrationLocation(MIGRATION_SUFFIX);
    expect(loc.previous).toBeLessThan(loc.version);
    expect(loc.migrations, "anti-vacuity: the tree's migrations were read").toBeGreaterThan(300);
    expect(retiredSeeded, "anti-vacuity: larger passes were seeded").toBe(3);
    expect(liveSeeded).toBe(2);
    expect(before.size).toBe(retiredSeeded + liveSeeded);
    expect(await seeded.version()).toBe(loc.version);
    expect(await empty.version()).toBe(loc.version);
  });

  it("every larger pass names event_pass after the migration, and nothing else about any pass row changed", async () => {
    const rows = await seeded.db<{ competition_id: string; pass_key: string; org_id: string; stripe_payment_intent: string | null; purchased_at: Date }[]>`
      select competition_id, pass_key, org_id, stripe_payment_intent, purchased_at from competition_passes`;
    let checked = 0;
    for (const r of rows) {
      const was = before.get(r.competition_id);
      expect(was, "the row existed before the migration").toBeDefined();
      expect(
        { pass_key: r.pass_key, org_id: r.org_id, stripe_payment_intent: r.stripe_payment_intent, purchased_at: r.purchased_at.toISOString() },
        r.competition_id,
      ).toEqual({
        // The rung a row names after the file: the retired one becomes the live one, the live one stays.
        pass_key: was!.pass_key === RETIRED ? LIVE : was!.pass_key,
        org_id: was!.org_id,
        stripe_payment_intent: was!.stripe_payment_intent,
        purchased_at: was!.purchased_at,
      });
      checked++;
    }
    console.log(`event-pass migration §1 pass rows checked=${checked} (repointed ${retiredSeeded})`);
    expect(checked).toBe(before.size);
    expect(rows.filter((r) => r.pass_key === RETIRED), "no pass still names the larger rung").toHaveLength(0);
    expect(rows.filter((r) => r.pass_key === LIVE)).toHaveLength(retiredSeeded + liveSeeded);
  });

  it("prints the number of passes it repointed", () => {
    const line = seededNotices.find((l) => l.includes("§1") && l.includes(RETIRED));
    expect(line, `a count notice naming the retired rung among ${JSON.stringify(seededNotices)}`).toBeDefined();
    expect(line).toContain(String(retiredSeeded));
  });

  it("empty case: a database with no larger pass repoints none, says so, and still applies", () => {
    const line = emptyNotices.find((l) => l.includes("§1") && l.includes(RETIRED));
    expect(line, `a count notice among ${JSON.stringify(emptyNotices)}`).toBeDefined();
    expect(line).toMatch(/\b0\b/);
  });

  it("second call: section 1 run again on the migrated data errors on nothing, repoints nothing and changes no row; a larger pass that arrives later is still repointed", async () => {
    // Both statements are taken FROM THE FILE (section 1's block, and the update inside it), never retyped here, so a change to the
    // migration is what this runs.
    const sql = readFileSync(migrationLocation(MIGRATION_SUFFIX).file, "utf8");
    const section = /--\s*§1\s+One rung\.[\s\S]*?\bdo\s+\$\$[\s\S]*?\$\$;/.exec(sql)?.[0] ?? "";
    const block = /\bdo\s+\$\$[\s\S]*?\$\$;/.exec(section)?.[0] ?? "";
    const update = /\bupdate\s+competition_passes\b[^;]*;/i.exec(block)?.[0] ?? "";
    expect(block, "anti-vacuity: section 1's block was read from the migration file").toContain("competition_passes");
    expect(update, "anti-vacuity: and its update statement").toContain("update competition_passes");

    const snapshot = async () =>
      (await seeded.db`select competition_id, pass_key, org_id, stripe_payment_intent, purchased_at from competition_passes order by competition_id`).map((r) => ({ ...r }));
    const was = await snapshot();
    expect(was.length, "anti-vacuity: the second run has migrated rows to leave alone").toBe(before.size);

    await seeded.db.unsafe(block); // the whole block again: it must not throw
    expect(await snapshot(), "no row changed").toEqual(was);
    expect((await seeded.db.unsafe(update)).count, "a second run repoints nothing").toBe(0);

    // Not a no-op by construction: a larger pass written after the first run is repointed by the same statement, then a third run moves none.
    const late = await competition(seeded.db, (await seeded.db<{ id: string }[]>`select id from organizations limit 1`)[0]!.id);
    await seeded.db`insert into competition_passes (competition_id, org_id, pass_key) select ${late}, org_id, ${RETIRED} from competitions where id = ${late}`;
    expect((await seeded.db.unsafe(update)).count, "a larger pass that arrives later is repointed").toBe(1);
    const [{ pass_key }] = await seeded.db<{ pass_key: string }[]>`select pass_key from competition_passes where competition_id = ${late}`;
    expect(pass_key).toBe(LIVE);
    expect((await seeded.db.unsafe(update)).count, "and a third run moves none").toBe(0);
  });

  it("expand-only: the retired rung's plans row and entitlement rows stay for the app version running before the deploy", async () => {
    const [{ n: plans }] = await seeded.db<{ n: number }[]>`select count(*)::int as n from plans where key = ${RETIRED}`;
    const [{ n: ents }] = await seeded.db<{ n: number }[]>`select count(*)::int as n from plan_entitlements where plan_key = ${RETIRED}`;
    expect(planRowsBefore, "anti-vacuity: the rung had a plans row before").toBe(1);
    expect(entitlementRowsBefore, "anti-vacuity: and entitlement rows").toBeGreaterThan(5);
    expect({ plans, ents }).toEqual({ plans: planRowsBefore, ents: entitlementRowsBefore });
  });

  it("a refusal row that names the larger rung is history and is not rewritten", async () => {
    const [row] = await seeded.db<{ pass_key: string }[]>`select pass_key from pass_mint_refusals where stripe_ref = 'pi_refused_seed'`;
    expect(row?.pass_key).toBe(RETIRED);
  });
});

async function user(db: postgres.Sql): Promise<string> {
  const [u] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`onerung-${randomUUID().slice(0, 8)}@test.local`}, 'One Rung Owner', true) returning id`;
  return u!.id;
}

async function org(db: postgres.Sql, owner: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [o] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by) values (${"One rung " + s}, ${"one-rung-" + s}, ${owner}) returning id`;
  return o!.id;
}

async function competition(db: postgres.Sql, orgId: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [c] = await db<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Pass " + s}, ${"pass-" + s}) returning id`;
  return c!.id;
}
