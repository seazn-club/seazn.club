// The SQL resolver (org_has_feature, V228) and the TS resolver
// (lib/entitlements.ts) answer the SAME question for two different callers —
// public views resolve in SQL, the app resolves in TS. V228 was written before
// override expiry + comped_until (V266), Event Passes (V270/V271) and the
// past_due grace anchor (V291) existed, so it has silently drifted four
// mechanisms behind, plus a fifth semantic fork on a null bool_value.
//
// This suite is the tie: every assertion pairs a TS answer with the SQL answer
// for the same org, so the two cannot diverge again without failing here.
//
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { planFiniteInt } from "./_plan-catalogue";
import { PASS_KEYS, RETIRED_PASS_KEYS } from "@/lib/currency";
import { PLAN_KEYS } from "@/lib/types";
import { syncSubscription } from "@/lib/billing";
import {
  getLimit,
  hasFeature,
  invalidateOrgEntitlements,
} from "@/lib/entitlements";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

/** Community org with an explicit subscriptions row. A raw
 *  `insert into organizations` does NOT create one (only lib/auth.ts does), and
 *  the resolvers' LEFT JOIN would then take a different arm than production. */
async function seedOrg(): Promise<string> {
  const s = uniq();
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`parity-${s}@test.local`}, 'Parity Owner', true) returning id`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"Parity " + s}, ${"parity-" + s}, ${ownerId}) returning id`;
  await sql`
    with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active' from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  return orgId;
}

/** competitions has no `sport` column — sport lives on divisions. Only
 *  (org_id, name, slug) are NOT NULL without a default; slug is unique per org. */
async function seedCompetition(orgId: string, label: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug)
    values (${orgId}, ${label + " " + uniq()}, ${label + "-" + uniq()}) returning id`;
  return id;
}

/** The SQL resolver must agree with the TS resolver on every mechanism the TS
 *  one implements — including taking a competition, which is what an Event Pass
 *  is scoped by. The 3-arg overload does not exist yet; that IS the drift. */
async function sqlHasFeature(orgId: string, key: string, compId?: string) {
  const [row] = await sql<{ v: boolean }[]>`
    select org_has_feature(${orgId}, ${key}, ${compId ?? null}) as v`;
  return row.v;
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

// The probe key is `realtime`, not `branding`: V310 made branding free for
// community, so it can no longer show a DEGRADE (community and pro both answer
// true) or a pass LIFT. `realtime` keeps the shape this suite needs —
// community false, pro true, event_pass true.
describe.skipIf(!HAS_DB)("org_has_feature parity with lib/entitlements", () => {
  let orgId: string;
  beforeEach(async () => {
    orgId = await seedOrg();
    await invalidateOrgEntitlements(orgId);
  });

  it("ignores an EXPIRED override, like the TS resolver does", async () => {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, expires_at)
      values (${orgId}, 'realtime', true, now() - interval '1 day')`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  it("degrades a LAPSED comp to community", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', comped_until = now() - interval '1 day',
          stripe_subscription_id = null, status = 'active'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  // #314 (2): the comp-expiry guard is an AND of "comped_until lapsed" with
  // "the subscription isn't genuinely live" (id null OR status outside
  // LIVE_SUBSCRIPTION_STATUSES) — the row above only ever exercises the
  // id-is-null disjunct. A PAYING org that was ALSO comped in the past (a
  // staff grant layered on top of a real subscription) must keep resolving
  // its own live plan once the comp lapses, not fall back to community —
  // otherwise a real subscriber loses their paid plan the moment an old comp
  // date passes.
  it("keeps a LIVE paying subscription on plan after its OWN comp lapses", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', comped_until = now() - interval '1 day',
          stripe_subscription_id = 'sub_live', status = 'active'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  it("degrades past_due beyond the 14-day grace", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'past_due',
          status_changed_at = now() - interval '15 days',
          stripe_subscription_id = 'sub_test'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  // #314 (1): the row above only proves the DEGRADE past 14 days — there was
  // no positive case proving a past_due row WITHIN the grace still resolves
  // its paid plan. Without this, an arm widened to degrade every past_due
  // row (dropping the 14-day guard entirely) would ship green: nothing here
  // pinned that dunning gets its grace period at all.
  it("keeps a past_due subscription on plan WITHIN the 14-day grace", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'past_due',
          status_changed_at = now() - interval '3 days',
          stripe_subscription_id = 'sub_test'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  // #314 (3): both resolvers anchor the past_due grace on
  // `coalesce(status_changed_at, updated_at)` specifically to cover rows the
  // V291 backfill never saw (a status_changed_at of null on a row written
  // before that migration). Every other past_due case in this file has a
  // real status_changed_at, so the fallback itself has never been exercised
  // here — a regression that dropped the coalesce (using status_changed_at
  // bare) would silently stop degrading every pre-backfill row, since
  // `null <= now() - interval '14 days'` is NULL, not true, in both SQL and
  // the equivalent TS comparison.
  it("degrades past_due via the updated_at fallback when status_changed_at is NULL", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'past_due',
          status_changed_at = null,
          updated_at = now() - interval '15 days',
          stripe_subscription_id = 'sub_test'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  // V313's arm. It had to be added in BOTH resolvers: the public surfaces
  // (public_competitions_v's branding, the realtime reads in public-site/data.ts)
  // go through the SQL function and never touch lib/entitlements.ts, so a
  // TypeScript-only fix would have left half the app conveying Pro to departed
  // orgs.
  it("degrades a cancelled subscription that was never comped", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'canceled', stripe_subscription_id = 'sub_gone'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  // And the guard, in both: an indefinite staff comp writes comped_until = null,
  // so only comped_at separates it from the row above.
  it("keeps an indefinite comp alive on a cancelled subscription", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'canceled', stripe_subscription_id = 'sub_gone',
          comped_until = null, comped_at = now()
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  // PR 5 (E1a for TypeScript, V588 for SQL): `subscriptions.plan_key` is a foreign key to `plans`, whose rows include the pass rungs, and a key that
  // is neither Community nor Pro is Community in BOTH resolvers (lib/plan-keys.ts `knownPlanKey`). Before V588 the SQL one read the raw key, so a
  // subscription on `event_pass` answered the pass's whole matrix on every public surface while the app answered Community. The probe keys are
  // the ones where the unknown plan's OWN row grants and Community's does not, so a resolver that reads the raw key is told apart from one that
  // does not. The unknown keys are the engine's own declarations of the pass rungs (`PASS_KEYS`, `RETIRED_PASS_KEYS`), as `plans` rows.
  it("resolves a plan key that is neither Community nor Pro as Community, in both resolvers, on every key where it would differ", async () => {
    const known = new Set<string>(PLAN_KEYS);
    const unknown = (await sql<{ key: string }[]>`select key from plans where key in ${sql([...PASS_KEYS, ...RETIRED_PASS_KEYS])} order by key`)
      .map((r) => r.key)
      .filter((k) => !known.has(k));
    expect(unknown, "the premise: the pass rungs are plans rows that are not Community or Pro").toContain("event_pass");
    let checked = 0;
    for (const plan of unknown) {
      const probes = (
        await sql<{ feature_key: string }[]>`
          select u.feature_key from plan_entitlements u
            join plan_entitlements c on c.plan_key = 'community' and c.feature_key = u.feature_key
           where u.plan_key = ${plan} and u.bool_value and c.bool_value is false
           order by u.feature_key`
      ).map((r) => r.feature_key);
      expect(probes.length, `${plan}: it grants something Community does not`).toBeGreaterThan(0);
      await sql`
        update subscriptions set plan_key = ${plan}, status = 'active'
        where id = (select subscription_id from organizations o where o.id = ${orgId})`;
      await invalidateOrgEntitlements(orgId);
      for (const key of probes) {
        expect(await hasFeature(orgId, key), `server: ${plan} / ${key}`).toBe(false);
        expect(await sqlHasFeature(orgId, key), `database: ${plan} / ${key}`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
    console.log(`sql parity: unknown plan keys (${unknown.join(", ")}) checked=${checked}`);
  });

  it("honours an Event Pass for the competition in scope, and only that one", async () => {
    const passedId = await seedCompetition(orgId, "passed");
    const otherId = await seedCompetition(orgId, "other");
    await sql`
      insert into competition_passes (competition_id, org_id) values (${passedId}, ${orgId})`;
    await invalidateOrgEntitlements(orgId);

    expect(await hasFeature(orgId, "realtime", passedId)).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime", passedId)).toBe(true);
    expect(await hasFeature(orgId, "realtime", otherId)).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime", otherId)).toBe(false);
  });

  // The two ends come from the design (2026-12-06 §4): 30 days from the first match, 90 from the purchase. A minute on each side of both,
  // so neither resolver can round, and the same answers on a finished competition long past its end date, which ends no pass.
  it("both resolvers end a pass at its own two ends, to the minute, and neither asks the competition", async () => {
    const shapes = [
      { label: "29 days 23:59 after the first match", bought: "40 days", started: "29 days 23 hours 59 minutes", applies: true },
      { label: "30 days 00:01 after the first match", bought: "40 days", started: "30 days 1 minute", applies: false },
      { label: "no match, 89 days 23:59 after the purchase", bought: "89 days 23 hours 59 minutes", started: null, applies: true },
      { label: "no match, 90 days 00:01 after the purchase", bought: "90 days 1 minute", started: null, applies: false },
      { label: "a late first match, 90 days 00:01 after the purchase", bought: "90 days 1 minute", started: "5 days", applies: false },
    ];
    let checked = 0;
    for (const finished of [false, true]) {
      for (const { label, bought, started, applies } of shapes) {
        const compId = await seedCompetition(orgId, `ends-${checked}`);
        if (finished) await sql`update competitions set status = 'completed', ends_on = '2020-01-01' where id = ${compId}`;
        // Seconds, not days: a day of the session's calendar is 23 or 25 hours when the clocks change.
        await sql`
          insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at)
          values (${compId}, ${orgId},
                  now() - make_interval(secs => extract(epoch from ${bought}::interval)),
                  now() - make_interval(secs => extract(epoch from ${started}::interval)))`;
        await invalidateOrgEntitlements(orgId);
        const where = `${label}${finished ? ", competition finished" : ""}`;
        expect(await hasFeature(orgId, "realtime", compId), `server: ${where}`).toBe(applies);
        expect(await sqlHasFeature(orgId, "realtime", compId), `database: ${where}`).toBe(applies);
        checked++;
      }
    }
    expect(checked).toBe(shapes.length * 2);
    console.log(`sql parity: pass ends checked=${checked}`);
  });

  it("coalesces a null-bool Event Pass row THROUGH to the plan, not into a deny", async () => {
    // A pass row whose bool_value is null is NO answer, not a deny: it must fall
    // through to the plan row, exactly as org_has_feature's coalesce does.
    // Latent today — no shipped pass key is null-bool where community is true —
    // so a run-unique key builds precisely that shape. Before the fix the TS
    // resolver took the pass row as authoritative and denied while SQL allowed.
    // See issue #209.
    const key = `passnull-${uniq()}`;
    await sql`
      insert into plan_entitlements (plan_key, feature_key, bool_value, int_value)
      values ('community',  ${key}, true, null),
             ('event_pass', ${key}, null, 7)`;
    const passedId = await seedCompetition(orgId, "passnull");
    await sql`
      insert into competition_passes (competition_id, org_id) values (${passedId}, ${orgId})`;
    await invalidateOrgEntitlements(orgId);

    // try/finally, not a bare trailing delete: this is the only test in the
    // suite that adds an `event_pass` row, and a failed assertion used to leak
    // it into the shared DB — where the rung-parity test below would then
    // report it as a genuine M-only key and fail for a second, misleading
    // reason on every later run.
    try {
      expect(await sqlHasFeature(orgId, key, passedId)).toBe(true);
      expect(await hasFeature(orgId, key, passedId)).toBe(true);
    } finally {
      await sql`delete from plan_entitlements where feature_key = ${key}`;
    }
  });

  // Trial-end backstop (fix/trialing-trial-end-backstop): the resolver never
  // read trial_end before, so a trialing sub whose trial had ended kept
  // granting Pro for ever once its transition webhook went missing. Both
  // resolvers must agree at every point around the 1-day grace boundary.
  it("keeps a MID-TRIAL subscription on its paid plan", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'trialing', stripe_subscription_id = 'sub_test',
          trial_end = now() + interval '5 days'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  it("degrades a trialing sub whose trial_end is 2 days past", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'trialing', stripe_subscription_id = 'sub_test',
          trial_end = now() - interval '2 days'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  it("does NOT degrade a trialing sub within the 1-day grace (trial_end 12h ago)", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'trialing', stripe_subscription_id = 'sub_test',
          trial_end = now() - interval '12 hours'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  it("keeps a trialing sub with a NULL trial_end on its paid plan", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'trialing', stripe_subscription_id = 'sub_test',
          trial_end = null
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  it("leaves an ACTIVE subscription unaffected by the trial-end backstop", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'active', stripe_subscription_id = 'sub_test'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  it("treats a null-bool override as no answer, not as a deny", async () => {
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value)
      values (${orgId}, 'exports', null, 5)`;
    await invalidateOrgEntitlements(orgId);
    // community has exports=true since V285; an int-only override must not deny it.
    expect(await hasFeature(orgId, "exports")).toBe(true);
    expect(await sqlHasFeature(orgId, "exports")).toBe(true);
  });

  // v17 #288: SQL org_has_feature was missing the 'incomplete' arm entirely
  // (fell through to coalesce(plan_key)='pro') while entitlements.ts's
  // orgPlanKey has carried it since #206/#223-B — a never-paid first
  // invoice read Pro on every SQL-resolved public surface until Stripe
  // auto-expired the subscription ~23h later. V338 copies the TS arm into
  // SQL verbatim.
  it("degrades an INCOMPLETE subscription (never-paid first invoice) to community", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'incomplete', stripe_subscription_id = 'sub_incomplete'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  // #314 (4): STATUS_MAP (lib/billing.ts) collapses Stripe's 'paused' status
  // into our 'past_due' at write time, exactly like 'unpaid' (see the
  // billing-grace-anchor audit) — the literal string 'paused' must never
  // reach subscriptions.status. Neither resolver needs its own 'paused' arm
  // BECAUSE of that translation, but nothing in this suite had proven the
  // write actually happens before asking both resolvers to agree on the
  // result. Fresh off a real transition, status_changed_at is stamped to
  // now(), so the row lands WELL within the 14-day grace: both resolvers
  // must still read the paid plan, not community.
  it("STATUS_MAP maps a Stripe 'paused' sub to past_due, and both resolvers agree it's within grace", async () => {
    const subId = `sub_paused_${uniq()}`;
    // Live 'active' first so the write below is a genuine TRANSITION (the
    // grace anchor only stamps status_changed_at on a status change).
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'active', stripe_subscription_id = ${subId}
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await syncSubscription(orgId, {
      id: subId,
      status: "paused",
      trial_end: null,
      cancel_at_period_end: false,
      currency: "usd",
      items: {
        data: [
          {
            price: { id: "price_unknown" },
            current_period_end: Math.floor(Date.now() / 1000) + 86_400,
          },
        ],
      },
    } as unknown as Stripe.Subscription);

    const [row] = await sql<{ status: string }[]>`
      select status from subscriptions
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    // The literal string 'paused' must never land in the column.
    expect(row.status).toBe("past_due");

    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(true);
  });

  // Coverage addition, not a regression: both resolvers already agreed a
  // suspended ORG resolves community regardless of its subscription's plan
  // (entitlements.ts:209, org_has_feature's first CASE arm) — this suite
  // never had a case proving it. Passes before AND after V338; it is here
  // so a future change to either arm trips this suite instead of shipping
  // silently.
  it("keeps a SUSPENDED org on community regardless of its subscription's plan", async () => {
    await sql`
      update subscriptions
      set plan_key = 'pro', status = 'active', stripe_subscription_id = 'sub_susp'
      where id = (select subscription_id from organizations o where o.id = ${orgId})`;
    await sql`update organizations set status = 'suspended' where id = ${orgId}`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime")).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime")).toBe(false);
  });

  // v17 #294 — the L rung. Migration V341 derives event_pass_l's WHOLE matrix
  // from event_pass (INSERT...SELECT), overriding only two keys. This proves
  // the override landed and everything else really did copy across, using the
  // SAME probe key (`realtime`) the rest of this file already established.
  it("the L rung (event_pass_l) overrides entrants and divisions, unlike M", async () => {
    const compId = await seedCompetition(orgId, "l-rung");
    await sql`
      insert into competition_passes (competition_id, org_id, pass_key)
      values (${compId}, ${orgId}, 'event_pass_l')`;
    await invalidateOrgEntitlements(orgId);

    // 512 entrants — diverges from M's 128. V393 (entitlements v18 §2) closed
    // L's formerly-unlimited entrants to a stated ceiling; #294's rule is
    // unchanged (L overrides M on exactly these two keys), only the number.
    expect(await getLimit(orgId, "entrants.per_division.max", compId)).toBe(512);
    // 20 divisions — diverges from M's 10.
    expect(await getLimit(orgId, "divisions.per_competition.max", compId)).toBe(20);
    // Everything else is DERIVED from M unchanged — realtime is the existing
    // probe key for this file (community false, pro true, event_pass true).
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime", compId)).toBe(true);
  });

  // Both resolvers must end an L pass exactly like an M pass — neither branches
  // on pass_key, but this pins it directly rather than trusting that by
  // inspection.
  it("both resolvers end an L pass at the same 90 days as M", async () => {
    const compId = await seedCompetition(orgId, "l-ended");
    await sql`
      insert into competition_passes (competition_id, org_id, pass_key)
      values (${compId}, ${orgId}, 'event_pass_l')`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime", compId)).toBe(true);
    expect(await sqlHasFeature(orgId, "realtime", compId)).toBe(true);
    // The numeric override lifts too, while it applies.
    expect(await getLimit(orgId, "entrants.per_division.max", compId)).toBe(512);

    await sql`update competition_passes set purchased_at = now() - interval '91 days' where competition_id = ${compId}`;
    await invalidateOrgEntitlements(orgId);
    expect(await hasFeature(orgId, "realtime", compId)).toBe(false);
    expect(await sqlHasFeature(orgId, "realtime", compId)).toBe(false);
    // Locked: falls all the way through to the org's actual plan (community —
    // no paid subscription seeded), whose entrants cap is its own row.
    expect(await getLimit(orgId, "entrants.per_division.max", compId)).toBe(
      await planFiniteInt(sql, "community", "entrants.per_division.max"),
    );
  });

  // THE ENFORCEMENT for V341's drift guarantee. V341 derives event_pass_l's
  // matrix from event_pass with INSERT...SELECT, but that is a migration-time
  // SNAPSHOT, not a live constraint. Every historic matrix seed (V283, V292,
  // V293, V294, V295, V302, V306, V308, V310, V311, V319) wrote 'event_pass'
  // rows only — so the next feature migration will too, and L will silently
  // not get the twin.
  //
  // The failure mode is silent AND backwards: both resolvers INNER-join
  // plan_entitlements on cp.pass_key (entitlements.ts:315-316; org_has_feature
  // since V338), so a key present for M but MISSING for L makes the pass stop
  // applying for that key — the MORE EXPENSIVE rung falls through to the org's
  // plan and DENIES a feature the cheaper rung grants. No FK, no error, no
  // other failing test. Hence a full-outer-join diff: an orphan on EITHER side
  // is a failure, and the only tolerated divergences are the two documented
  // overrides.
  //
  // Adding a genuinely L-specific entitlement later is fine — it just has to be
  // added to OVERRIDES here, which is the point: the divergence becomes a
  // deliberate, reviewed edit instead of an accident.
  it("keeps the L rung's matrix identical to M's apart from the documented overrides", async () => {
    // V341 (#294): the L rung's two headroom caps. V426 (owner ruling 2026-09-29, Streaming R1 Task 14b):
    // `streaming.credits.monthly` — each pass's ONE-OFF match credits, event_pass 1 · event_pass_l 5.
    const OVERRIDES = ["divisions.per_competition.max", "entrants.per_division.max", "streaming.credits.monthly"];
    // V577 (plan limits, 2026-12-06) adds three keys to the M pass ALONE. The L rung is retired by that programme (its
    // passes are repointed to event_pass; its rows are dropped in the contract migration) and none is on sale, so no L
    // twin is owed. These are the ONLY orphans tolerated, and only on the M side.
    const M_ONLY_SINCE_V577 = ["ai.credits.monthly", "streaming.courts_at_once.max", "streaming.own_channel_free"];

    // `present` markers rather than `m.feature_key is null`: an explicit
    // marker, robust to a null-valued row and to a later `ON`-join rewrite. A
    // real row can hold null in both value columns, so no value column can
    // stand in for "row absent"; the marker can never be null on a row that
    // exists, whatever the join is rewritten to.
    //
    // (This comment used to justify the marker by claiming feature_key is not
    // addressable under FULL OUTER JOIN ... USING. That is FALSE — only the
    // UNQUALIFIED reference is coalesced; qualified `m.feature_key` is still
    // addressable and is null for right-only rows, so it would have worked.
    // The marker is still the better code, and a wrong reason for right code
    // rots into a wrong fix.)
    const diff = await sql<
      { feature_key: string; reason: string; m_value: string; l_value: string }[]
    >`
      select
        feature_key,
        case
          when m.present is null then 'present for event_pass_l but MISSING for event_pass'
          when l.present is null then 'present for event_pass but MISSING for event_pass_l'
          else 'value differs'
        end as reason,
        coalesce(m.bool_value::text, '-') || '/' || coalesce(m.int_value::text, 'unlimited') as m_value,
        coalesce(l.bool_value::text, '-') || '/' || coalesce(l.int_value::text, 'unlimited') as l_value
      from (
        select feature_key, bool_value, int_value, true as present
        from plan_entitlements where plan_key = 'event_pass'
      ) m
      full outer join (
        select feature_key, bool_value, int_value, true as present
        from plan_entitlements where plan_key = 'event_pass_l'
      ) l using (feature_key)
      where m.present is null
         or l.present is null
         or m.bool_value is distinct from l.bool_value
         or m.int_value  is distinct from l.int_value
      order by feature_key`;

    // Orphans first — this is the drift shape that silently denies, and it must
    // never be tolerated on either side. Joined into ONE STRING deliberately:
    // `toEqual([])` on an array serialises to "expected [ Array(1) ] to deeply
    // equal []" in vitest's JSON reporter, hiding the very key the failure is
    // about. Comparing strings puts the offending key straight in the message.
    const orphans = diff
      .filter((r) => r.reason !== "value differs")
      .filter((r) => !(M_ONLY_SINCE_V577.includes(r.feature_key) && r.reason === "present for event_pass but MISSING for event_pass_l"))
      .map((r) => `${r.feature_key}: ${r.reason}`);
    expect(orphans.join(" | ")).toBe("");
    // The tolerance is real, not vacuous: all three M-only keys are in the diff as exactly that orphan shape.
    expect(
      diff.filter((r) => M_ONLY_SINCE_V577.includes(r.feature_key) && r.reason === "present for event_pass but MISSING for event_pass_l").length,
    ).toBe(M_ONLY_SINCE_V577.length);

    // Every remaining divergence must be a documented override — again as a
    // string so an unexpected key is named in the failure.
    expect(
      diff.filter((r) => r.reason === "value differs").map((r) => r.feature_key).join(", "),
    ).toBe(OVERRIDES.join(", "));

    // And the overrides must still hold the values #294 decided, so this test
    // also fails if someone "fixes" the drift by copying M's caps back over L.
    expect(await sql`
      select int_value from plan_entitlements
      where plan_key = 'event_pass_l' and feature_key = 'entrants.per_division.max'`).toEqual([
      { int_value: 512 },
    ]);
    expect(await sql`
      select int_value from plan_entitlements
      where plan_key = 'event_pass_l' and feature_key = 'divisions.per_competition.max'`).toEqual([
      { int_value: 20 },
    ]);
    // …and the L rung's own value V426's owner ruling decided (5): the L rung is not touched by V577, so it does not drift to M's.
    // M's value is its own row (V577 re-cut it); that the two differ is the diff above.
    expect(await sql`
      select plan_key, int_value from plan_entitlements
      where plan_key = 'event_pass_l' and feature_key = 'streaming.credits.monthly'`).toEqual([
      { plan_key: "event_pass_l", int_value: 5 },
    ]);
  });
});
