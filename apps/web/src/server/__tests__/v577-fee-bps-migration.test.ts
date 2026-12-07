// V577 §3, card fee rates in basis points (plan 2026-12-06 Task A2a; review I4b), through the shared V577 harness: a scratch
// schema migrated by the real Flyway to the migration before V577, seeded the way production looked before it, then taken
// through V577 itself.
//
// What is held: every percent a row locked, stamped or granted before V577 reads the same rate in basis points after it
// (2 -> 200, 5 -> 500, NULL stays NULL); the percent rows and columns are untouched (expand-only, the old app still reads them);
// the plan rows carry the owner's figures; and the old app's percent-only writes in the migrate -> deploy window are carried
// into bps while the new app's dual writes are left alone.
//
// Expected bps for the plan rows that §3 SETS are the design's figures, written once below as a rulebook row. Every other
// expectation is the row's own pre-migration percent read back from the scratch schema, × 100.
// Another sport: N/A (no sport input). Second call: N/A for a migration (Flyway applies a version once); the trigger cases
// below write twice.
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openV577Scratch, v577Location, type V577Scratch } from "./_v577-harness";

const HAS_DB = !!process.env.DATABASE_URL;

/** Design §2 (owner rulings 2026-12-06): the card fee per plan, in basis points. The rulebook row, written once. */
const RULEBOOK_FEE_BPS: Record<string, number> = { community: 500, pro: 300, event_pass: 250 };
/** The retired L rung is the Event Pass's twin on the fee (entitlements-sql-parity's rule; its passes repoint to event_pass). */
const TWIN_OF: Record<string, string> = { event_pass_l: "event_pass" };

let scratch: V577Scratch;
let notices: string[] = [];
/** What the scratch schema held BEFORE V577, read back after seeding. */
const before = {
  planPercent: new Map<string, number | null>(),
  competitions: new Map<string, number | null>(),
  groups: new Map<string, number | null>(),
  overrides: [] as { org_id: string; int_value: number | null; expires_at: Date | null; reason: string | null }[],
};

beforeAll(async () => {
  if (!HAS_DB) return;
  scratch = await openV577Scratch();
  const db = scratch.db;
  const owner = await user(db);
  const orgA = await org(db, owner);
  const orgB = await org(db, owner);

  // Competitions locked at 2 (the old Pro rate) and 5 (Community's), and one never locked.
  for (const pct of [2, 5, null]) {
    const id = await competition(db, orgA);
    await db`update competitions set fee_percent = ${pct} where id = ${id}`;
  }
  // Carts the old app stamped at 5 and 2, and one it never stamped (an offline cart).
  const [comp] = await db<{ id: string }[]>`select id from competitions where org_id = ${orgA} limit 1`;
  for (const pct of [5, 2, null]) {
    await db`
      insert into registration_groups (org_id, competition_id, contact_name, contact_email, access_token_hash, currency, fee_percent)
      values (${orgA}, ${comp!.id}, 'Cart', ${`cart-${randomUUID().slice(0, 6)}@test.local`}, ${randomUUID()}, 'gbp', ${pct})`;
  }
  // A staff fee deal at 1% with an expiry and a reason, and one written NULL.
  const expires = new Date(Date.now() + 30 * 86_400_000);
  await db`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, expires_at, reason)
    values (${orgA}, 'registration.fee_percent', null, 1, ${expires}, 'fee deal'),
           (${orgB}, 'registration.fee_percent', null, null, null, 'null deal')`;

  for (const r of await db<{ plan_key: string; int_value: number | null }[]>`
    select plan_key, int_value from plan_entitlements where feature_key = 'registration.fee_percent'`) before.planPercent.set(r.plan_key, r.int_value);
  for (const r of await db<{ id: string; fee_percent: number | null }[]>`select id, fee_percent from competitions`) before.competitions.set(r.id, r.fee_percent);
  for (const r of await db<{ id: string; fee_percent: number | null }[]>`select id, fee_percent from registration_groups`) before.groups.set(r.id, r.fee_percent);
  before.overrides = await db`
    select org_id, int_value, expires_at, reason from org_entitlement_overrides where feature_key = 'registration.fee_percent' order by org_id`;

  notices = await scratch.applyV577();
}, 600_000);

afterAll(async () => {
  await scratch?.close();
});

describe.skipIf(!HAS_DB)("V577 §3: card fee rates in basis points (I4b)", () => {
  it("the harness found V577 by its suffix and started the scratch schema one migration before it", () => {
    const loc = v577Location();
    expect(loc.previous).toBeLessThan(loc.version);
    expect(loc.migrations, "anti-vacuity: the tree's migrations were read").toBeGreaterThan(300);
    expect(before.planPercent.size, "anti-vacuity: the percent plan rows existed before V577").toBeGreaterThanOrEqual(3);
    expect([...before.competitions.values()]).toEqual(expect.arrayContaining([2, 5, null]));
    expect(before.competitions.size).toBe(3);
    expect(before.groups.size).toBe(3);
  });

  it("pre-migration locked competitions and registration groups at 2 and 5 read 200 and 500 bps after V577; null stays null", async () => {
    const comps = await scratch.db<{ id: string; fee_bps: number | null; fee_percent: number | null }[]>`
      select id, fee_bps, fee_percent from competitions`;
    const groups = await scratch.db<{ id: string; fee_bps: number | null; fee_percent: number | null }[]>`
      select id, fee_bps, fee_percent from registration_groups`;
    let checked = 0;
    for (const [rows, was] of [[comps, before.competitions], [groups, before.groups]] as const) {
      expect(rows.length).toBe(was.size);
      for (const row of rows) {
        const pct = was.get(row.id);
        expect(pct, "the row existed before V577").not.toBeUndefined();
        expect({ fee_bps: row.fee_bps, fee_percent: row.fee_percent }, row.id).toEqual({
          fee_bps: pct === null ? null : pct! * 100,
          fee_percent: pct, // expand-only: the percent the old app reads is untouched
        });
        checked++;
      }
    }
    console.log(`v577 §3 lock rows checked=${checked}`);
    expect(checked).toBe(6);
  });

  it("a staff fee override at 1% reads 100 bps with its expiry and reason; a NULL override stays NULL; the percent rows stay", async () => {
    const bps = await scratch.db<{ org_id: string; int_value: number | null; expires_at: Date | null; reason: string | null }[]>`
      select org_id, int_value, expires_at, reason from org_entitlement_overrides where feature_key = 'registration.fee_bps' order by org_id`;
    expect(bps).toEqual(before.overrides.map((o) => ({ ...o, int_value: o.int_value === null ? null : o.int_value * 100 })));
    expect(bps.map((o) => o.int_value).sort()).toEqual([100, null]);
    const [{ n }] = await scratch.db<{ n: number }[]>`
      select count(*)::int as n from org_entitlement_overrides where feature_key = 'registration.fee_percent'`;
    expect(n, "expand-only: the old app's override rows stay").toBe(before.overrides.length);
  });

  it("every plan with a percent fee row has a bps row: the design's figures on the live plans, the L rung as its twin, today's rate × 100 on the rest", async () => {
    const rows = new Map(
      (await scratch.db<{ plan_key: string; int_value: number | null }[]>`
        select plan_key, int_value from plan_entitlements where feature_key = 'registration.fee_bps'`).map((r) => [r.plan_key, r.int_value]),
    );
    let checked = 0;
    for (const [plan, pct] of before.planPercent) {
      const expected = RULEBOOK_FEE_BPS[TWIN_OF[plan] ?? plan] ?? (pct === null ? null : pct * 100);
      expect(rows.get(plan), `${plan}: bps row`).toBe(expected);
      checked++;
    }
    for (const plan of Object.keys(RULEBOOK_FEE_BPS)) expect(rows.has(plan), `${plan} carries the ruled figure`).toBe(true);
    for (const plan of Object.keys(TWIN_OF)) expect(before.planPercent.has(plan), `premise: ${plan} had a percent row, so its twin case ran`).toBe(true);
    expect(rows.size, "no bps row for a plan without a percent row").toBe(before.planPercent.size);
    const pctAfter = await scratch.db<{ plan_key: string; int_value: number | null }[]>`
      select plan_key, int_value from plan_entitlements where feature_key = 'registration.fee_percent'`;
    expect(new Map(pctAfter.map((r) => [r.plan_key, r.int_value])), "expand-only: the percent rows are untouched").toEqual(before.planPercent);
    console.log(`v577 §3 plan rows checked=${checked}`);
    expect(checked).toBeGreaterThanOrEqual(3);
  });

  it("V577 reports what §3 carried", () => {
    const section = notices.filter((n) => n.startsWith("V577 §3"));
    expect(section, notices.join("\n")).toEqual([
      `V577 §3: ${[...before.planPercent.keys()].filter((p) => !(p in RULEBOOK_FEE_BPS) && !(p in TWIN_OF)).length} other plan fee rows carried into basis points`,
      `V577 §3: ${before.overrides.length} fee overrides carried into basis points`,
      `V577 §3: 2 locked competitions carried into basis points`,
      `V577 §3: 2 stamped carts carried into basis points`,
    ]);
  });

  it("the old app's percent-only writes in the migrate -> deploy window are carried into bps; the new app's dual writes are left alone", async () => {
    const db = scratch.db;
    const [{ id: orgId }] = await db<{ id: string }[]>`select id from organizations limit 1`;
    const comp = await competition(db, orgId);

    // The old app locks a competition (its statement, V312): bps follows.
    await db`update competitions set fee_percent = 3 where id = ${comp} and fee_percent is null`;
    expect(await feeOf(db, "competitions", comp)).toEqual({ fee_bps: 300, fee_percent: 3 });
    // Second call: the same statement again moves nothing.
    await db`update competitions set fee_percent = 3 where id = ${comp} and fee_percent is null`;
    expect(await feeOf(db, "competitions", comp)).toEqual({ fee_bps: 300, fee_percent: 3 });

    // The new app locks a competition at 2.5%: both columns as it wrote them, never 200 from the percent.
    const comp2 = await competition(db, orgId);
    await db`update competitions set fee_bps = 250, fee_percent = 2 where id = ${comp2} and fee_bps is null`;
    expect(await feeOf(db, "competitions", comp2)).toEqual({ fee_bps: 250, fee_percent: 2 });

    // The old app inserts a cart already stamped, and re-stamps it on a re-mint: bps follows both times.
    const [g] = await db<{ id: string }[]>`
      insert into registration_groups (org_id, competition_id, contact_name, contact_email, access_token_hash, currency, fee_percent)
      values (${orgId}, ${comp}, 'Old app', 'old-app@test.local', ${randomUUID()}, 'gbp', 5) returning id`;
    expect(await feeOf(db, "registration_groups", g!.id)).toEqual({ fee_bps: 500, fee_percent: 5 });
    await db`update registration_groups set fee_percent = 3 where id = ${g!.id}`;
    expect(await feeOf(db, "registration_groups", g!.id)).toEqual({ fee_bps: 300, fee_percent: 3 });

    // The new app stamps the same cart at 2.5%, then re-stamps it at the same rate: left as written.
    await db`update registration_groups set fee_bps = 250, fee_percent = 2 where id = ${g!.id}`;
    expect(await feeOf(db, "registration_groups", g!.id)).toEqual({ fee_bps: 250, fee_percent: 2 });
    await db`update registration_groups set fee_bps = 250, fee_percent = 2 where id = ${g!.id}`;
    expect(await feeOf(db, "registration_groups", g!.id)).toEqual({ fee_bps: 250, fee_percent: 2 });

    // A new-app insert that stamps both is left alone too.
    const [g2] = await db<{ id: string }[]>`
      insert into registration_groups (org_id, competition_id, contact_name, contact_email, access_token_hash, currency, fee_percent, fee_bps)
      values (${orgId}, ${comp}, 'New app', 'new-app@test.local', ${randomUUID()}, 'gbp', 2, 250) returning id`;
    expect(await feeOf(db, "registration_groups", g2!.id)).toEqual({ fee_bps: 250, fee_percent: 2 });
  });
});

async function user(db: postgres.Sql): Promise<string> {
  const [u] = await db<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`v577-${randomUUID().slice(0, 8)}@test.local`}, 'V577 Owner', true) returning id`;
  return u!.id;
}

async function org(db: postgres.Sql, owner: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [o] = await db<{ id: string }[]>`
    insert into organizations (name, slug, created_by) values (${"V577 " + s}, ${"v577-" + s}, ${owner}) returning id`;
  return o!.id;
}

async function competition(db: postgres.Sql, orgId: string): Promise<string> {
  const s = randomUUID().slice(0, 8);
  const [c] = await db<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Fee " + s}, ${"fee-" + s}) returning id`;
  return c!.id;
}

async function feeOf(db: postgres.Sql, table: "competitions" | "registration_groups", id: string) {
  const [row] = await db.unsafe<{ fee_bps: number | null; fee_percent: number | null }[]>(
    `select fee_bps, fee_percent from ${table} where id = $1`,
    [id],
  );
  return { fee_bps: row!.fee_bps, fee_percent: row!.fee_percent };
}
