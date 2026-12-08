// What stands in the way of an Event Pass: its own window once it is held, and a finished competition before it is bought.
//
// Two layers are proven here:
//   1. passLockReason (pure) — which of the two reasons, from the competition's status and the database's answer about the pass.
//   2. The TS resolver (DB-backed) — an ended pass puts a community org's competition back on the Community caps, limits as well as
//      switches, asked through the real hasFeature/getLimit.
//
// The window itself (the day tables, status and end date having no part in it) is server/usecases/__tests__/event-pass-clock.test.ts's, and
// the SQL twin is entitlements-sql-parity.test.ts's. Real Postgres required for layer 2; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { planFiniteInt, planInt } from "./_plan-catalogue";
import { getLimit, hasFeature, invalidateOrgEntitlements, passLockReason, PASS_LOCK_REASONS } from "@/lib/entitlements";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

// V207__competitions.sql: check (status in ('draft','published','live','completed','archived'))
const RUNNING = ["draft", "published", "live"];
const OVER = ["completed", "archived"];

describe("passLockReason", () => {
  it("a pass that applies is never in the way, whatever the competition's status", () => {
    for (const status of [...RUNNING, ...OVER]) expect(passLockReason(status, true), status).toBeNull();
  });

  it("a pass whose window is over has expired, whatever the competition's status", () => {
    for (const status of [...RUNNING, ...OVER]) expect(passLockReason(status, false), status).toBe("expired");
  });

  it("with no pass, only a finished competition closes the sale", () => {
    for (const status of RUNNING) expect(passLockReason(status, null), status).toBeNull();
    for (const status of OVER) expect(passLockReason(status, null), status).toBe("terminal");
  });

  // Exhaustiveness: PASS_LOCK_REASONS is what surfaces map over, so every member
  // must be a value passLockReason can actually return. Adding a third reason to
  // the union without teaching this function to produce it reds here.
  it("can produce every reason in PASS_LOCK_REASONS", () => {
    const produced = [passLockReason("archived", null), passLockReason("live", false)];
    expect([...produced].sort()).toEqual([...PASS_LOCK_REASONS].sort());
  });
});

// ---------------------------------------------------------------------------
// 2. TS resolver — the window through hasFeature/getLimit
// ---------------------------------------------------------------------------
// `realtime` is the probe key the parity suite uses: community false, event_pass
// true — so a pass LIFT and its removal are both visible.
async function seedCommunityOrg(): Promise<string> {
  const s = uniq();
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`passlock-${s}@test.local`}, 'Pass Lock Owner', true) returning id`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"PassLock " + s}, ${"passlock-" + s}, ${ownerId}) returning id`;
  await sql`
    with _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status)
      select o.created_by, 'community', 'active' from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  return orgId;
}

async function seedCompetition(orgId: string, label: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status)
    values (${orgId}, ${label + " " + uniq()}, ${label + "-" + uniq()}, 'live')
    returning id`;
  return id;
}

async function addPass(orgId: string, competitionId: string): Promise<void> {
  await sql`
    insert into competition_passes (competition_id, org_id)
    values (${competitionId}, ${orgId})`;
  await invalidateOrgEntitlements(orgId);
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("an ended Event Pass (TS resolver)", () => {
  let orgId: string;
  beforeEach(async () => {
    orgId = await seedCommunityOrg();
    await invalidateOrgEntitlements(orgId);
  });

  it("an ended pass puts its competition back on the Community caps, the limits and the switches both", async () => {
    const compId = await seedCompetition(orgId, "ended");
    await addPass(orgId, compId);
    // Pass lifts the entrants cap from the community row to the event_pass row while it applies (both read from the table).
    const communityCap = await planFiniteInt(sql, "community", "entrants.per_division.max");
    const passCap = await planInt(sql, "event_pass", "entrants.per_division.max");
    expect(passCap === null || passCap > communityCap, "premise: the pass lifts the cap").toBe(true);
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);
    expect(await getLimit(orgId, "entrants.per_division.max", compId)).toBe(passCap);

    // 30 days from the first match (design 2026-12-06 §4): the 31st is over.
    await sql`update competition_passes set clock_started_at = now() - interval '31 days' where competition_id = ${compId}`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime", compId)).toBe(false);
    expect(await getLimit(orgId, "entrants.per_division.max", compId)).toBe(communityCap);
  });

  // Acceptance §14: the pass is bound to the competition ID, never the name. A
  // rename cannot relock/unlock, and a brand-new competition (new id) with the
  // same name has NO pass row of its own.
  it("does not follow a rename onto a fresh competition of the same name", async () => {
    const compId = await seedCompetition(orgId, "year1");
    await addPass(orgId, compId);
    const [{ name }] = await sql<{ name: string }[]>`
      select name from competitions where id = ${compId}`;
    // Rename does not touch eligibility.
    await sql`update competitions set name = ${name + " (Year 2)"} where id = ${compId}`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);

    // A genuinely new competition reusing the same display name has no pass.
    const [{ id: freshId }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug, status)
      values (${orgId}, ${name}, ${"fresh-" + uniq()}, 'live') returning id`;
    expect(await hasFeature(orgId, "realtime", freshId)).toBe(false);
  });
});
