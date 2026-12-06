// A1 (plan limits and streaming credits): what V577 §1-§2 changes, proved at the DOORS that read it - not by pinning the
// catalogue. Real Postgres; skipped without DATABASE_URL.
//
// Three sequences, each driven through the real producer and the real consumer:
//   1. An organisation over the new limits that staff covered with an override at its CURRENT usage (the A0 census list,
//      A1 Step 0). The override is written by the real /admin route, then read by the real doors: `frozenCompetitionIds`,
//      `createCompetition` and `createEntrants`. After its `expires_at` the plan's figure governs again.
//   2. An organisation granted the OLD monthly Seazn-credit rate this period is topped up to the new one on its next read.
//   3. The three keys V577 INSERTS resolve on every plan an organisation can hold (never the "no row" answer).
//
// Expected figures come from a DIRECT SQL read of `plan_entitlements` (m7), never from the function under test. The one
// typed table is the design's rulebook for the three new keys (design §2, §6), written once, below.
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { getLimit, hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { PaymentRequiredError } from "@/lib/errors";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planInt as planIntFrom } from "@/lib/__tests__/_plan-catalogue";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { frozenCompetitionIds } from "../entitlement-freeze";
import { creditBreakdown, ensureMonthlyStreamGrant, grantMonthlyStreamCredits } from "../stream-credits";

const staffMock = vi.hoisted(() => ({ staffId: "" }));
// The route is the REAL producer of the override; only the session gate is stood in for. The staff actor must be a real
// users row: staff_audit_log.actor_id references users(id).
vi.mock("@/lib/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin")>()),
  requireSuperadmin: async () => ({ id: staffMock.staffId, staff_role: "superadmin" }),
}));

import { POST as postOverride } from "@/app/api/admin/orgs/[id]/entitlement-override/route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

const GENERIC_CONFIG = {
  resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false,
};

/** The reason A1 Step 0 stamps on every staff override it lists. */
const OVERRIDE_REASON = "plan limits 2026-12: existing events kept";

const planInt = (plan: string, key: string) => planIntFrom(sql, plan, key);

async function planRowExists(plan: string, key: string): Promise<boolean> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from plan_entitlements where plan_key = ${plan} and feature_key = ${key}`;
  return row!.n === 1;
}

async function seedSports(): Promise<void> {
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('generic', 'score', 'Score', ${sql.json(GENERIC_CONFIG)}, true)
    on conflict do nothing`;
}

/** A real organisation with an owner, on `plan` in a billing group of its own. */
async function seedOrg(plan: "community" | "pro"): Promise<{ orgId: string; auth: AuthCtx }> {
  const s = uniq();
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`v577-${s}@test.local`}, 'V577 Owner', true) returning id`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"V577 Org " + s}, ${"v577-org-" + s}, ${ownerId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${ownerId}, 'owner')`;
  await setOrgPlan(orgId, plan);
  await seedSports();
  await invalidateOrgEntitlements(orgId);
  return { orgId, auth: { orgId, via: "session", userId: ownerId, role: "owner", keyId: null } };
}

const oneEntrant = (name: string) => [
  {
    kind: "individual" as const,
    display_name: name,
    members: [{ new_person: { full_name: name }, is_captain: false, roles: [] }],
    seed: null,
    team_id: null,
    copy_roster_from_entrant_id: null,
    badge_url: null,
  },
];

/** The real staff route, as /admin/orgs/[id] calls it. `expires_at` is a date in the future (the route refuses a past one). */
async function staffOverride(orgId: string, featureKey: string, intValue: number): Promise<Response> {
  const expires = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const id = orgId;
  return postOverride(
    new Request(`http://test/api/admin/orgs/${id}/entitlement-override`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ feature_key: featureKey, int_value: intValue, expires_at: expires, reason: OVERRIDE_REASON }),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(async () => {
  if (!HAS_DB || staffMock.staffId) return;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`v577-staff-${uniq()}@test.local`}, 'V577 Staff', true) returning id`;
  staffMock.staffId = id;
});

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("an org over the new limits, covered by a staff override at its current usage", () => {
  it("an org over the new limits with a staff override at its current usage keeps its existing event", async () => {
    const { orgId, auth } = await seedOrg("community");

    // The org is over BOTH new limits: three live competitions against the plan's active figure, and a pre-start division
    // holding more than the plan's entrant figure. Both figures are read from the Community row.
    const planActive = (await planInt("community", "competitions.max_active"))!;
    const planEntrants = (await planInt("community", "entrants.per_division.max"))!;
    const competitionsHeld = 3;
    const divisionHeld = planEntrants + 6;
    const overrideEntrants = planEntrants + 8;
    expect(competitionsHeld, "premise: the org holds more competitions than the plan's figure").toBeGreaterThan(planActive);
    expect(divisionHeld, "premise: the division already holds more than the plan's figure").toBeGreaterThan(planEntrants);

    const newCompetition = () =>
      createCompetition(auth, { ends_on: "2030-12-31", name: `Cup ${uniq()}`, visibility: "private", branding: {} });
    // The plan's own figure fills first; the next one is refused. So the override below is what opens the door.
    const comps: string[] = [];
    for (let i = 0; i < planActive; i++) comps.push((await newCompetition()).id);
    await expect(newCompetition(), "premise: one more does not fit the plan's figure on its own").rejects.toThrow(PaymentRequiredError);

    // STAFF STEP: the real route, once per key, each leaving its audit row.
    const resActive = await staffOverride(orgId, "competitions.max_active", competitionsHeld);
    const resEntrants = await staffOverride(orgId, "entrants.per_division.max", overrideEntrants);
    expect([resActive.status, resEntrants.status]).toEqual([200, 200]);
    const audit = await sql<{ n: number }[]>`
      select count(*)::int as n from staff_audit_log
       where actor_id = ${staffMock.staffId} and action = 'entitlement_override' and target_id = ${orgId}`;
    expect(audit[0]!.n, "each override wrote its staff_audit_log row").toBe(2);

    // The org now holds its third competition (the door reads the override); the newest carries the pre-start division.
    while (comps.length < competitionsHeld) comps.push((await newCompetition()).id);
    expect(comps.length).toBe(competitionsHeld);
    // Deterministic recency (the freeze keeps the most recently active): comps[0] oldest, comps[2] newest.
    for (const [i, id] of comps.entries()) {
      await sql`update competitions set created_at = now() - make_interval(days => ${competitionsHeld - i}) where id = ${id}`;
    }
    const keeper = comps[competitionsHeld - 1]!;
    const division = await createDivision(auth, keeper, {
      name: "Open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG,
    });
    await sql`
      insert into entrants (division_id, kind, display_name, status)
      select ${division.id}, 'individual', 'Seed ' || g, 'confirmed' from generate_series(1, ${divisionHeld}) g`;

    // No competition is frozen: the override IS the org's active figure, and the read left no mark behind.
    expect(await getLimit(orgId, "competitions.max_active")).toBe(competitionsHeld);
    expect([...(await frozenCompetitionIds(orgId))]).toEqual([]);
    const [marks] = await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${orgId} and frozen_at is not null`;
    expect(marks!.n).toBe(0);

    // The division takes entrants up to the override and no further: the first two clear the plan's figure, the third is refused.
    expect(await getLimit(orgId, "entrants.per_division.max", keeper)).toBe(overrideEntrants);
    const room = overrideEntrants - divisionHeld;
    expect(room, "premise: the override leaves room above what the division holds").toBeGreaterThan(0);
    for (let i = 0; i < room; i++) {
      const rows = await createEntrants(auth, division.id, oneEntrant(`Over plan ${i}`));
      expect(rows).toHaveLength(1);
    }
    await expect(createEntrants(auth, division.id, oneEntrant("Past the override"))).rejects.toMatchObject({
      status: 402, featureKey: "entrants.per_division.max",
    });

    // The override lapses. Nothing is deleted: the plan's figures govern again, and the second call refuses at the plan's figure.
    await sql`update org_entitlement_overrides set expires_at = now() - interval '1 minute' where org_id = ${orgId}`;
    await invalidateOrgEntitlements(orgId);
    expect(await getLimit(orgId, "entrants.per_division.max", keeper)).toBe(planEntrants);
    expect(await getLimit(orgId, "competitions.max_active")).toBe(planActive);
    await expect(createEntrants(auth, division.id, oneEntrant("After expiry"))).rejects.toBeInstanceOf(PaymentRequiredError);

    // The competitions beyond the plan's figure now freeze (the overflow's size, read from the plan row); the keeper does not.
    const frozen = await frozenCompetitionIds(orgId);
    expect(frozen.size, "anti-vacuity: the overflow froze something").toBe(competitionsHeld - planActive);
    expect(frozen.has(keeper), "the newest competition keeps its place").toBe(false);
    // The division's existing entrants are untouched by the lapse.
    const [kept] = await sql<{ n: number }[]>`select count(*)::int as n from entrants where division_id = ${division.id}`;
    expect(kept!.n).toBe(overrideEntrants);
  });
});

describe.skipIf(!HAS_DB)("monthly Seazn credits after the figure is raised", () => {
  // The pre-V577 Community figure (V426's row, replaced by V577 §1). An INPUT: the rate an org was granted before the
  // new figure existed. The expected figure is read from the table.
  const OLD_COMMUNITY_RATE = 1;
  const PERIOD_NOW = new Date("2031-05-15T12:00:00Z");

  it("streaming credits: an org granted the old monthly rate this period is topped up to the new rate on its next read", async () => {
    const { orgId } = await seedOrg("community");
    const newRate = (await planInt("community", "streaming.credits.monthly"))!;
    expect(newRate, "premise: the figure was raised above the old rate").toBeGreaterThan(OLD_COMMUNITY_RATE);

    // The period already holds the old grant (what the app running before V577 wrote).
    expect(await grantMonthlyStreamCredits(orgId, OLD_COMMUNITY_RATE, PERIOD_NOW)).toBe(OLD_COMMUNITY_RATE);

    const topUp = await ensureMonthlyStreamGrant(orgId, PERIOD_NOW);
    expect(topUp, "the next read tops up by the difference, not the whole rate").toBe(newRate - OLD_COMMUNITY_RATE);
    const after = await creditBreakdown(sql, orgId);
    expect(after.monthly).toBe(newRate);

    // A second call writes nothing.
    const countRows = async () =>
      (await sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${orgId}`)[0]!.n;
    const before = await countRows();
    expect(await ensureMonthlyStreamGrant(orgId, PERIOD_NOW)).toBe(0);
    expect(await countRows()).toBe(before);
    expect((await creditBreakdown(sql, orgId)).monthly).toBe(newRate);
  });
});

// design §2 / §6 (the rulebook, written once): the three keys V577 inserts. A passed competition lifts its own competition
// to the pass's row; `online_chess.credits_per_16` has NO pass row, so it falls through to the org's plan (m2).
const RULEBOOK = {
  community: { ownChannelFree: false, courtsAtOnce: 1, chessCreditsPer16: 2 },
  pro: { ownChannelFree: false, courtsAtOnce: 4, chessCreditsPer16: 2 },
  passed: { ownChannelFree: true, courtsAtOnce: 8, chessCreditsPer16: 2 },
} as const;
const OWN_CHANNEL_FREE = "streaming.own_channel_free";
const COURTS_AT_ONCE = "streaming.courts_at_once.max";
const CHESS_PER_16 = "online_chess.credits_per_16";

describe.skipIf(!HAS_DB)("the keys V577 inserts", () => {
  it("new keys resolve on every plan an org can hold", async () => {
    const community = await seedOrg("community");
    const pro = await seedOrg("pro");
    // A passed competition: a Community org that bought an Event Pass for one competition.
    const passed = await createCompetition(community.auth, {
      ends_on: "2030-12-31", name: `Passed ${uniq()}`, visibility: "private", branding: {},
    });
    await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${passed.id}, ${community.orgId}, 'event_pass')`;
    await invalidateOrgEntitlements(community.orgId);

    // Each subject names the plan row each key must come from, so a row that is missing cannot hide behind a resolver
    // answer that happens to equal the default (a bool `false` is also what "no row" resolves to).
    const subjects = [
      { name: "a Community org", orgId: community.orgId, competitionId: undefined, want: RULEBOOK.community,
        rows: { free: "community", courts: "community", chess: "community" } },
      { name: "a Pro org", orgId: pro.orgId, competitionId: undefined, want: RULEBOOK.pro,
        rows: { free: "pro", courts: "pro", chess: "pro" } },
      { name: "a passed competition", orgId: community.orgId, competitionId: passed.id, want: RULEBOOK.passed,
        rows: { free: "event_pass", courts: "event_pass", chess: "community" } },
    ] as const;

    let checked = 0;
    for (const s of subjects) {
      expect(await planRowExists(s.rows.free, OWN_CHANNEL_FREE), `${s.name}: a ${s.rows.free} row for ${OWN_CHANNEL_FREE}`).toBe(true);
      expect(await hasFeature(s.orgId, OWN_CHANNEL_FREE, s.competitionId), `${s.name}: ${OWN_CHANNEL_FREE}`).toBe(s.want.ownChannelFree);
      checked++;
      expect(await planRowExists(s.rows.courts, COURTS_AT_ONCE), `${s.name}: a ${s.rows.courts} row for ${COURTS_AT_ONCE}`).toBe(true);
      expect(await getLimit(s.orgId, COURTS_AT_ONCE, s.competitionId), `${s.name}: ${COURTS_AT_ONCE}`).toBe(s.want.courtsAtOnce);
      checked++;
      expect(await planRowExists(s.rows.chess, CHESS_PER_16), `${s.name}: a ${s.rows.chess} row for ${CHESS_PER_16}`).toBe(true);
      expect(await getLimit(s.orgId, CHESS_PER_16, s.competitionId), `${s.name}: ${CHESS_PER_16}`).toBe(s.want.chessCreditsPer16);
      checked++;
    }
    console.log(`checked=${checked}`);
    expect(checked, "3 subjects x 3 keys").toBe(9);
  });
});
