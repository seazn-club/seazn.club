// Final-review fix (payments hardening): the missed-webhook reconcile path
// (reconcileCheckout) writes the new plan into `subscriptions` but used to leave
// the org's cached entitlement resolver stale until its TTL expired, so a paid
// org could still hit free-tier caps for minutes after returning from checkout.
// reconcileCheckout must invalidate the org's entitlements once the sub syncs,
// mirroring the pass path (recordPassPurchase). Plan-generic: every paid plan the product declares (PLAN_KEYS; PR 5 left one, Pro).
// The price buys a REAL plan: a price on a `plans` row the product does not know lands Community (`knownPlanKey`), so a temporary plan
// key could no longer be told apart from "the sub never synced". The price is answered by `_known-prices.ts` (no write to the global
// `plans` row). The cache change is witnessed, not only the call: a figure the two plans state differently is read from the org's
// resolver before the checkout (so it sits cached as the Community figure) and after (it must read as the paid plan's).
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

// Spy on the invalidation without touching the rest of the resolver — this is
// the exact call the regression guards. (Sibling convention: billing-pass-revoke
// mocks @/lib/email the same way.) The spy DELEGATES to the real call, so the
// cache really is dropped and the resolver read after the checkout is the proof.
// V314: the reconcile path drops the cache for the whole billing GROUP, so the
// call it makes is invalidateEntitlementsForOrgGroup — still keyed by the org.
const entMock = vi.hoisted(() => ({
  invalidate: vi.fn(),
}));
vi.mock("@/lib/entitlements", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/entitlements")>();
  entMock.invalidate.mockImplementation(actual.invalidateEntitlementsForOrgGroup);
  return { ...actual, invalidateEntitlementsForOrgGroup: entMock.invalidate };
});
// The cache is fail-open without a REDIS_URL (every read a miss), which would make the stale-cache witness below vacuous on a machine with
// no Redis. So the three calls the resolver and its invalidation make are answered by a Map with Redis's own semantics: a JSON round
// trip, and a `*` glob for the delete (`ent:<org>:*`), so the key the resolver WRITES and the pattern the invalidation DELETES still
// have to agree.
const cacheFake = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("@/lib/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/cache")>()),
  cacheGet: async (key: string) => {
    const raw = cacheFake.store.get(key);
    return raw === undefined ? null : JSON.parse(raw);
  },
  cacheSet: async (key: string, value: unknown) => {
    cacheFake.store.set(key, JSON.stringify(value));
  },
  cacheDelPattern: async (pattern: string) => {
    const re = new RegExp(`^${pattern.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`);
    for (const key of [...cacheFake.store.keys()]) if (re.test(key)) cacheFake.store.delete(key);
  },
}));
// A price on a REAL plan, without writing one onto the global `plans` row (see _known-prices.ts).
vi.mock("@/lib/db", async (importOriginal) => (await import("./_known-prices")).withKnownPrices(await importOriginal<typeof import("@/lib/db")>()));

// checkout.sessions.retrieve is the only Stripe call reconcileCheckout makes;
// stub it so no network is hit (sibling convention: billing-pass-duplicate).
const stripeMock = vi.hoisted(() => {
  const retrieve = vi.fn();
  return { retrieve, stripe: { checkout: { sessions: { retrieve } } } };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { reconcileCheckout } from "@/lib/billing";
import { getLimit } from "@/lib/entitlements";
import { PLAN_KEYS, type PlanKey } from "@/lib/types";

import { setOrgPlan } from "./_billing-group";
import { knownPrices } from "./_known-prices";
const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
/** The plan a fresh org starts on, the plan least able to do anything: the one a checkout moves it OFF. */
const BEFORE: PlanKey = "community";
/** Every plan a checkout can land an org on: the declared plans but Community. */
const PAID = PLAN_KEYS.filter((key) => key !== BEFORE);

/** A fresh org + a community subscription row (the pre-checkout state) and a
 *  price id that buys `planKey`, a plan the product knows. */
async function seedOrgAwaitingReconcile(planKey: PlanKey = PAID[0]!): Promise<{
  orgId: string;
  planKey: PlanKey;
  priceId: string;
}> {
  const suffix = uniq();
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug)
    values (${"Reconcile Org " + suffix}, ${"reconcile-org-" + suffix}) returning id`;
  await setOrgPlan(orgId, BEFORE);
  const priceId = `price_reconcile_${suffix}`;
  knownPrices.rows.set(priceId, planKey);
  return { orgId, planKey, priceId };
}

/** The features whose int figure the two plans state DIFFERENTLY, each with both figures, read from the table: the witness that the
 *  resolver serves the new plan, never a value typed here. */
async function figuresThatDiffer(planKey: PlanKey): Promise<{ feature: string; before: number; after: number }[]> {
  const rows = await sql<{ feature: string; before: number; after: number }[]>`
    select c.feature_key as feature, c.int_value as before, p.int_value as after
      from plan_entitlements c join plan_entitlements p on p.feature_key = c.feature_key
     where c.plan_key = ${BEFORE} and p.plan_key = ${planKey}
       and c.int_value is not null and p.int_value is not null and c.int_value <> p.int_value
     order by c.feature_key`;
  expect(rows.length, `anti-vacuity: ${BEFORE} and ${planKey} state at least one figure differently`).toBeGreaterThan(0);
  return rows;
}

/** A completed subscription checkout session as reconcileCheckout retrieves it
 *  (subscription + price expanded). Its customer id is unique per session: V314's partial unique index on `stripe_customer_id`
 *  refuses a second group on the same customer, which made `reconcileCheckout` swallow the error and answer false on every re-run
 *  against one database (and made the "no subscription" case answer false for that reason instead of its own). */
function subscriptionSession(orgId: string, priceId: string): Stripe.Checkout.Session {
  return {
    metadata: { org_id: orgId },
    customer: "cus_reconcile_" + uniq(),
    subscription: {
      id: "sub_reconcile_" + uniq(),
      status: "active",
      trial_end: null,
      cancel_at_period_end: false,
      currency: "usd",
      items: {
        data: [
          {
            price: { id: priceId },
            current_period_end: Math.floor(Date.now() / 1000) + 86_400,
          },
        ],
      },
    },
  } as unknown as Stripe.Checkout.Session;
}

beforeEach(() => {
  entMock.invalidate.mockClear();
  stripeMock.retrieve.mockReset();
});

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("reconcileCheckout → entitlement invalidation", () => {
  it("invalidates the org's cached entitlements after the sub syncs, for every paid plan: the resolver serves the new plan's figures, not the cached Community ones", async () => {
    expect(PAID.length, "anti-vacuity: at least one paid plan is declared").toBeGreaterThan(0);
    let checked = 0;
    for (const paid of PAID) {
      const { orgId, planKey, priceId } = await seedOrgAwaitingReconcile(paid);
      const figures = await figuresThatDiffer(planKey);
      // The org is on Community and its figures are CACHED as Community's (the stale state the reconcile used to leave).
      for (const f of figures) expect(await getLimit(orgId, f.feature), `${f.feature} before the checkout, ${BEFORE}`).toBe(f.before);
      const cached = [...cacheFake.store.keys()].filter((key) => key.startsWith(`ent:${orgId}:`));
      expect(cached.length, "anti-vacuity: the resolver cached the org's figures").toBeGreaterThanOrEqual(figures.length);
      entMock.invalidate.mockClear();
      stripeMock.retrieve.mockResolvedValue(subscriptionSession(orgId, priceId));

      expect(await reconcileCheckout(orgId, "cs_reconcile")).toBe(true);

      // The plan landed AND the stale cache was dropped — these last two are what fail without the invalidation call added on the reconcile path.
      const [s] = await sql<{ plan_key: string }[]>`
        select plan_key from subscriptions where id = (select subscription_id from organizations where id = ${orgId})`;
      expect(s.plan_key).toBe(planKey);
      expect(entMock.invalidate).toHaveBeenCalledTimes(1);
      expect(entMock.invalidate).toHaveBeenCalledWith(orgId);
      for (const f of figures) {
        expect(f.after, `${f.feature}: the plans differ`).not.toBe(f.before);
        expect(await getLimit(orgId, f.feature), `${f.feature} after the checkout, ${planKey}`).toBe(f.after);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: figures re-read after a checkout").toBeGreaterThan(0);
    console.log(`reconcile invalidation: paid plans ${PAID.length}, figures re-read after the checkout ${checked}`);
  });

  it("does NOT invalidate when the session carries no subscription (no plan change)", async () => {
    const { orgId } = await seedOrgAwaitingReconcile();
    stripeMock.retrieve.mockResolvedValue({
      metadata: { org_id: orgId },
      customer: "cus_reconcile_" + uniq(),
      subscription: null,
    } as unknown as Stripe.Checkout.Session);

    expect(await reconcileCheckout(orgId, "cs_nosub")).toBe(false);
    expect(entMock.invalidate).not.toHaveBeenCalled();
  });
});
