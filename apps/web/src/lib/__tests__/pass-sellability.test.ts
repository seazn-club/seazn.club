// WHICH EVENT PASS RUNGS ARE SOLD — the authority, and what stays for a pass that was bought before.
//
// One rung is sold. The larger rung stopped being sold: its `plans` and `plan_entitlements` rows stay until the contract migration,
// because the app version running before a deploy still reads them and a larger pass the old app writes in the window between the
// migration and the deploy still has to resolve. the one-rung migration repoints the passes that exist; the second describe below is the requirement
// most likely to break silently, because nothing a customer can reach exercises it any more.
//
// The authority is ONE list: `PASS_KEYS` is what is sold, `RETIRED_PASS_KEYS` is what is not, both in lib/currency.ts. Selling
// surfaces read the first; the resolver reads the rows by the key a pass stores.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  ALL_PLAN_KEYS,
  PASS_KEYS,
  RETIRED_PASS_KEYS,
  SUPPORTED_CURRENCIES,
  isPassKey,
  isRetiredPassKey,
  passPrice,
} from "@/lib/currency";
import stripePlans from "@/config/stripe-plans.json";
import { sql } from "@/lib/db";
import { getLimit, hasFeature, invalidateOrgEntitlements } from "@/lib/entitlements";
import { intIsBetter } from "@/lib/pass-vs-plan";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

describe("PASS_KEYS and RETIRED_PASS_KEYS — the rungs that are sold and the one that is not", () => {
  it("sells at least one rung, with no repeats, and no rung is both sold and retired", () => {
    // Non-empty is not decoration: an empty sold list would make every "no surface offers the larger pass" assertion pass
    // vacuously, on a product that sells no pass at all.
    expect(PASS_KEYS.length).toBeGreaterThan(0);
    expect(new Set(PASS_KEYS).size).toBe(PASS_KEYS.length);
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
    for (const key of RETIRED_PASS_KEYS) {
      expect(PASS_KEYS as readonly string[], `${key} is retired, so it is not sold`).not.toContain(key);
    }
  });

  it("tells a sold rung from a retired one, and both stay plan keys for as long as their rows stay", () => {
    // `isPassKey` is what the checkout route's validation, the webhook and the reconcile paths read a rung back out of Stripe
    // metadata with, and what the readers use to fall back on a stored key that is not sold.
    for (const key of PASS_KEYS) {
      expect(isPassKey(key), key).toBe(true);
      expect(isRetiredPassKey(key), key).toBe(false);
    }
    for (const key of RETIRED_PASS_KEYS) {
      expect(isPassKey(key), key).toBe(false);
      expect(isRetiredPassKey(key), key).toBe(true);
      expect(ALL_PLAN_KEYS, `${key} keeps its plans row until the contract migration`).toContain(key);
    }
    for (const key of PASS_KEYS) expect(ALL_PLAN_KEYS).toContain(key);
  });

  it("every rung that is sold is one we can actually charge for", () => {
    // The list decides what a buy surface offers, so a rung named here with no price seed would put a dead button in front of a
    // customer.
    const seeded = new Map((stripePlans.passes ?? []).map((p) => [p.key as string, p]));
    let checked = 0;
    for (const key of PASS_KEYS) {
      expect(seeded.has(key), `${key} has no stripe-plans.json price`).toBe(true);
      for (const currency of SUPPORTED_CURRENCIES) {
        expect(passPrice(currency, key), `${key} in ${currency}`).toBeGreaterThan(0);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every rung in every currency").toBe(PASS_KEYS.length * SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
  });
});

// ── Dormancy ────────────────────────────────────────────────────────────────
//
// Everything below is about an org that holds a pass stored under the retired larger rung: one the old app wrote in the window
// between the migration and the deploy (the one-rung migration repoints the ones that exist when it runs). Nothing a customer can reach sells one
// any more, so nothing a customer can reach exercises these paths either — which is exactly why they are the ones that rot.
describe.skipIf(!HAS_DB)("an org holding a pass stored under the retired larger rung keeps everything it bought", () => {
  let orgId = "";
  let compId = "";

  beforeAll(async () => {
    const s = uniq();
    const [{ id: ownerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`dormant-l-${s}@test.local`}, 'Dormant L Owner', true) returning id`;
    const [{ id: org }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by)
      values (${"Dormant L " + s}, ${"dormant-l-" + s}, ${ownerId}) returning id`;
    orgId = org;
    // The resolvers take a different LEFT JOIN arm without a subscriptions row,
    // so seed one the way lib/auth.ts would.
    await sql`
      with _seed_sub as (
        insert into subscriptions (owner_user_id, plan_key, status)
        values (${ownerId}, 'community', 'active') returning id
      )
      update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
    const [{ id: comp }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug)
      values (${orgId}, ${"Dormant L Cup " + s}, ${"dormant-l-cup-" + s}) returning id`;
    compId = comp;
    await sql`
      insert into competition_passes (competition_id, org_id, pass_key)
      values (${compId}, ${orgId}, 'event_pass_l')`;
    await invalidateOrgEntitlements(orgId);
  });

  afterAll(async () => {
    if (orgId) await sql`delete from organizations where id = ${orgId}`;
  });

  it("still resolves L's OWN caps, not M's and not the org's plan", async () => {
    // Read from the matrix rather than typed here, so a legitimate reprice of
    // the rung moves the expectation with it instead of leaving this suite
    // asserting yesterday's numbers — and so the two sides cannot both be
    // wrong in the same direction.
    const [entrants] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'event_pass_l' and feature_key = 'entrants.per_division.max'`;
    const [divisions] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'event_pass_l' and feature_key = 'divisions.per_competition.max'`;
    const [mEntrants] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
       where plan_key = 'event_pass' and feature_key = 'entrants.per_division.max'`;
    // Anti-vacuity: the two rungs must differ on this axis, or "resolves L's
    // own cap" is satisfied by resolving M's.
    expect(entrants!.int_value).not.toBe(mEntrants!.int_value);

    expect(await getLimit(orgId, "entrants.per_division.max", compId)).toBe(entrants!.int_value);
    expect(await getLimit(orgId, "divisions.per_competition.max", compId)).toBe(
      divisions!.int_value,
    );
    // …and the org's own community plan is NOT what answered — the pass is
    // doing the lifting.
    expect(await getLimit(orgId, "entrants.per_division.max")).not.toBe(entrants!.int_value);
  });

  it("still lifts the flag features the rung grants", async () => {
    // `realtime` is community-false / pass-true, the established probe key for
    // the pass in entitlements-sql-parity.test.ts.
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
  });
});

// ── The repoint is safe ─────────────────────────────────────────────────────
//
// The one-rung migration repoints every pass that names the retired larger rung to the one rung that is sold. That is only safe if the pass that
// is sold lifts a competition at least as far as the retired one did on EVERY key the retired one speaks about, so nobody holds
// less after the migration than they bought. The sweep reads the retired rung's own rows (the keys it speaks about) and asks the
// REAL resolver the same question of two competitions in one org: one holding the retired rung, one holding the rung that is sold.
// "At least as far" is the engine's own ordering (`intIsBetter`: a cap is better when higher or unlimited, the card fee when
// lower), never a table typed here.
describe.skipIf(!HAS_DB)("the pass that is sold lifts a competition at least as far as the retired larger pass, on every key", () => {
  let orgId = "";
  let retiredComp = "";
  let soldComp = "";

  beforeAll(async () => {
    const s = uniq();
    const [{ id: ownerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`repoint-${s}@test.local`}, 'Repoint Owner', true) returning id`;
    const [{ id: org }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by)
      values (${"Repoint " + s}, ${"repoint-" + s}, ${ownerId}) returning id`;
    orgId = org;
    await sql`
      with _seed_sub as (
        insert into subscriptions (owner_user_id, plan_key, status)
        values (${ownerId}, 'community', 'active') returning id
      )
      update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
    const make = async (slug: string, passKey: string): Promise<string> => {
      const [{ id }] = await sql<{ id: string }[]>`
        insert into competitions (org_id, name, slug)
        values (${orgId}, ${"Repoint " + slug + " " + s}, ${`repoint-${slug}-${s}`}) returning id`;
      await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${id}, ${orgId}, ${passKey})`;
      return id;
    };
    retiredComp = await make("retired", "event_pass_l");
    soldComp = await make("sold", "event_pass");
    await invalidateOrgEntitlements(orgId);
  });

  afterAll(async () => {
    if (orgId) await sql`delete from organizations where id = ${orgId}`;
  });

  it("answers no worse for the rung that is sold on every key the retired rung has a row for", async () => {
    const rows = await sql<{ feature_key: string; bool_value: boolean | null; int_value: number | null }[]>`
      select feature_key, bool_value, int_value from plan_entitlements where plan_key = 'event_pass_l' order by feature_key`;
    let flags = 0;
    let caps = 0;
    const worse: string[] = [];
    for (const row of rows) {
      if (row.bool_value !== null) {
        const had = await hasFeature(orgId, row.feature_key, retiredComp);
        const has = await hasFeature(orgId, row.feature_key, soldComp);
        if (had && !has) worse.push(`${row.feature_key}: was on, now off`);
        flags++;
      } else {
        const had = await getLimit(orgId, row.feature_key, retiredComp);
        const has = await getLimit(orgId, row.feature_key, soldComp);
        if (intIsBetter(row.feature_key, had, has)) worse.push(`${row.feature_key}: was ${had}, now ${has}`);
        caps++;
      }
    }
    console.info(`repoint sweep: ${rows.length} keys (${flags} flags, ${caps} caps)`);
    // Anti-vacuity: the retired rung speaks about many keys, of both shapes, and every one was asked.
    expect(rows.length, "the retired rung has entitlement rows").toBeGreaterThan(10);
    expect(flags).toBeGreaterThan(0);
    expect(caps).toBeGreaterThan(0);
    expect(flags + caps).toBe(rows.length);
    // TWO keys are lower on the sold rung by the owner's decision of 2026-12-13: the pass holds 128 teams or players per division (the retired
    // larger rung keeps the 512 it was seeded with) and 15 divisions per competition (the retired rung's 20), until the contract migration drops
    // the retired rung. Everything else must still be no worse. The exemption is itself asserted, in both directions: it is the figure the
    // owner decided on one side and the retired row on the other.
    const OWNER_LOWERED: Record<string, number> = { "entrants.per_division.max": 128, "divisions.per_competition.max": 15 };
    for (const [key, decided] of Object.entries(OWNER_LOWERED)) {
      expect(await getLimit(orgId, key, soldComp), `the sold pass's ${key} is the owner's figure`).toBe(decided);
      expect(
        worse.filter((w) => w.startsWith(`${key}:`)).length,
        `anti-vacuity: ${key}, a lowered key, was seen, so the exemption below is exercised`,
      ).toBe(1);
    }
    expect(
      worse.filter((w) => !Object.keys(OWNER_LOWERED).some((k) => w.startsWith(`${k}:`))),
      "keys where the pass that is sold lifts less than the retired one did",
    ).toEqual([]);
  });

  it("the sweep's comparison is live: the two rungs answer differently on the entrants cap", async () => {
    // Asked in both directions, the same predicate must report a difference on at least one cap. If it reported none, the sweep above
    // could pass on a comparison that never compares.
    const had = await getLimit(orgId, "entrants.per_division.max", retiredComp);
    const has = await getLimit(orgId, "entrants.per_division.max", soldComp);
    expect(intIsBetter("entrants.per_division.max", has, had) || intIsBetter("entrants.per_division.max", had, has), "premise: the two answers differ").toBe(true);
  });
});
