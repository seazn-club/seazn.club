// Subscription-sync correctness (payments-hardening Task 8, P1-5) + the Task 7
// review fold-in. Three guards, all on the webhook/reconcile sync path:
//   1. handleSubscriptionDeleted only downgrades when the deleted event names
//      the CURRENTLY stored subscription — a late-delivered delete for a
//      replaced sub must never kill a resubscribed org.
//   2. syncSubscription with a price id absent from `plans` PRESERVES the org's
//      existing plan (a stripe:sync drift is a staff problem, not a mass
//      downgrade); only a brand-new row with an unknown price lands community.
//      A price that IS in `plans` but names a plan the product does not know
//      (a pass rung, a retired plan, a stray row) lands the group community:
//      such a key is never written onto the subscription (PR 5, E1a).
//   3. Fold-in: a re-buy (synced sub id DIFFERS from stored) clears any stale
//      disputed_at/dispute_id so an old dispute's late loss can't downgrade the
//      fresh sub; a renewal (same id) leaves the flags intact.
// Non-community plans are generic — pro AND enterprise must behave identically.
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { planKeyForPrice, syncSubscription } from "@/lib/billing";
import { orgPlanKey } from "@/lib/entitlements";
import { handleSubscriptionChanged } from "@/server/usecases/billing-events/subscriptions";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { knownPrices } from "./_known-prices";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

// A price on the Pro plan, without writing one onto the global `plans` row (see _known-prices.ts).
vi.mock("@/lib/db", async (importOriginal) => (await import("./_known-prices")).withKnownPrices(await importOriginal<typeof import("@/lib/db")>()));
const tempPlanKeys: string[] = [];

async function seedOrg(
  over: {
    plan?: string;
    subId?: string | null;
    status?: string;
    disputed?: boolean;
    disputeId?: string | null;
  } = {},
): Promise<string> {
  const suffix = uniq();
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`sync-${suffix}@test.local`}, 'Sync Owner', true) returning id`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"Sync Org " + suffix}, ${"sync-org-" + suffix}, ${ownerId}) returning id`;
  await sql`
      with s as (
        insert into subscriptions
          (owner_user_id, plan_key, status, stripe_subscription_id, disputed_at, dispute_id)
        select o.created_by, ${over.plan ?? "community"}, ${over.status ?? "active"},
               ${over.subId ?? null},
               ${over.disputed ? new Date().toISOString() : null},
               ${over.disputeId ?? null}
          from organizations o where o.id = ${orgId}
        returning id
      )
    update organizations o set subscription_id = s.id from s where o.id = ${orgId}`;
  return orgId;
}

/** A temp plan whose monthly price is a unique id: a `plans` row the lookup finds, whose key is no plan the product knows
 *  (`tmp_`, like a pass rung or a retired plan). Torn down in afterAll. */
async function seedPlanWithPrice(): Promise<{ key: string; priceId: string }> {
  const key = `tmp_plan_${uniq()}`;
  const priceId = `price_known_${uniq()}`;
  await sql`insert into plans (key, name, stripe_price_id_monthly)
            values (${key}, ${"Temp " + key}, ${priceId})`;
  tempPlanKeys.push(key);
  return { key, priceId };
}

/** Minimal Stripe.Subscription shape syncSubscription reads. */
function stripeSub(over: {
  id: string;
  status?: Stripe.Subscription.Status;
  priceId?: string;
}): Stripe.Subscription {
  return {
    id: over.id,
    status: over.status ?? "active",
    trial_end: null,
    cancel_at_period_end: false,
    currency: "usd",
    items: {
      data: [
        {
          price: { id: over.priceId ?? "price_unknown" },
          current_period_end: Math.floor(Date.now() / 1000) + 86_400,
        },
      ],
    },
  } as unknown as Stripe.Subscription;
}

/** A customer.subscription.deleted webhook event for one org + sub id. */
function deletedEvent(orgId: string, subId: string): Stripe.Event {
  return {
    type: "customer.subscription.deleted",
    data: { object: { id: subId, metadata: { org_id: orgId } } },
  } as unknown as Stripe.Event;
}

const readSub = async (orgId: string) =>
  (
    await sql<
      {
        plan_key: string;
        status: string;
        disputed_at: Date | null;
        dispute_id: string | null;
      }[]
    >`select plan_key, status, disputed_at, dispute_id
        from subscriptions where id = (select subscription_id from organizations where id = ${orgId})`
  )[0];

afterAll(async () => {
  if (!HAS_DB) return;
  if (tempPlanKeys.length) {
    // Subscriptions seeded onto the temp plans must go first — plans.key is
    // referenced by subscriptions_plan_key_fkey. Their orgs must let go of the
    // group first, or organizations_subscription_fk (V314) blocks the delete.
    await sql`
      update organizations set subscription_id = null
       where subscription_id in (select id from subscriptions
                                  where plan_key = any(${tempPlanKeys}))`;
    await sql`delete from subscriptions where plan_key = any(${tempPlanKeys})`;
    await sql`delete from plans where key = any(${tempPlanKeys})`;
  }
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("handleSubscriptionDeleted — stale-event guard (P1-5)", () => {
  it("ignores a delete for a replaced sub id — the resubscribed pro org keeps its plan", async () => {
    const orgId = await seedOrg({ plan: "pro", subId: "sub_new_" + uniq() });
    await processStripeEvent(deletedEvent(orgId, "sub_old_" + uniq()));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("pro");
    expect(s.status).toBe("active");
  });

  it("ignores a stale delete for an enterprise org just the same", async () => {
    const orgId = await seedOrg({
      plan: "enterprise",
      subId: "sub_new_" + uniq(),
    });
    await processStripeEvent(deletedEvent(orgId, "sub_old_" + uniq()));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("enterprise");
    expect(s.status).toBe("active");
  });

  it("downgrades when the delete names the CURRENT sub id", async () => {
    const subId = "sub_cur_" + uniq();
    const orgId = await seedOrg({ plan: "pro", subId });
    await processStripeEvent(deletedEvent(orgId, subId));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("community");
    expect(s.status).toBe("canceled");
  });

  it("downgrades when no sub id is stored yet (null current — nothing to protect)", async () => {
    const orgId = await seedOrg({ plan: "pro", subId: null });
    await processStripeEvent(deletedEvent(orgId, "sub_any_" + uniq()));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("community");
    expect(s.status).toBe("canceled");
  });

  it("replay of a matching delete stays community/canceled (idempotent)", async () => {
    const subId = "sub_cur_" + uniq();
    const orgId = await seedOrg({ plan: "pro", subId });
    const ev = deletedEvent(orgId, subId);
    await processStripeEvent(ev);
    await expect(processStripeEvent(ev)).resolves.toBeUndefined();
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("community");
    expect(s.status).toBe("canceled");
  });
});

describe.skipIf(!HAS_DB)("syncSubscription — unknown-price guard (P1-5)", () => {
  it("preserves a pro org's plan when the synced price is not in `plans`", async () => {
    const subId = "sub_" + uniq();
    const orgId = await seedOrg({ plan: "pro", subId });
    await syncSubscription(orgId, stripeSub({ id: subId, priceId: "price_unknown_" + uniq() }));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("pro"); // NOT silently downgraded to community
    expect(s.status).toBe("active"); // status still synced
  });

  it("preserves an enterprise org’s plan on an unknown price too", async () => {
    const subId = "sub_" + uniq();
    const orgId = await seedOrg({ plan: "enterprise", subId });
    await syncSubscription(orgId, stripeSub({ id: subId, priceId: "price_unknown_" + uniq() }));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("enterprise");
  });

  // V314: an org ALWAYS has a group (createOrgForUser mints one, the migration
  // backfilled the rest), so "no row yet" is now "a never-synced community
  // group" — the shape a first checkout syncs onto.
  it("a never-synced community group with an unknown price still lands community", async () => {
    const orgId = await seedOrg({ plan: "community", subId: null });
    await syncSubscription(
      orgId,
      stripeSub({ id: "sub_" + uniq(), priceId: "price_unknown_" + uniq() }),
    );
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("community");
  });

  it("a price on a plan the product knows still maps through to that plan (mapping intact)", async () => {
    const priceId = `price_pro_${uniq()}`;
    knownPrices.rows.set(priceId, "pro");
    const subId = "sub_" + uniq();
    const orgId = await seedOrg({ plan: "community", subId });
    await syncSubscription(orgId, stripeSub({ id: subId, priceId }));
    const s = await readSub(orgId);
    expect(s.plan_key).toBe("pro");
    expect(await orgPlanKey(orgId)).toBe("pro");
  });

  // PR 5 (E1a). The price is found (it has a `plans` row), and the plan it names is not one the product knows. The subscription must
  // never carry that key: the group lands Community whether it was paying before or not, and the webhook throws nothing. The paying
  // org is the case that tells this from "price absent from plans" above, which keeps its plan.
  it("a webhook naming a price on a plan the product does not know lands the group Community and throws nothing", async () => {
    const { priceId } = await seedPlanWithPrice();
    for (const before of ["pro", "community"] as const) {
      const subId = "sub_" + uniq();
      const orgId = await seedOrg({ plan: before, subId });
      await expect(handleSubscriptionChanged(stripeSub({ id: subId, priceId })), `${before}: the webhook handler`).resolves.toBeUndefined();
      const s = await readSub(orgId);
      expect(s.plan_key, `${before}: the key on the row`).toBe("community");
      expect(s.status, `${before}: status is still synced`).toBe("active");
      expect(await orgPlanKey(orgId), `${before}: the resolved plan`).toBe("community");
    }
  });
});

// PR 5 (E1a review M1). A price on a `plans` row whose key is no plan the product knows lands the group Community, and it used to do so
// in silence: the sibling guard logs an absent price, and this one, which downgrades a possibly PAYING org, said nothing. It names the
// price id and the raw key now, once per lookup. The absent-price guard is the other half of the pair: it keeps its own line, returns null
// and keeps the org's plan (the P1-5 tests above), and a known price logs nothing at all.
describe.skipIf(!HAS_DB)("a price on a plan the product does not know is logged loudly (E1a review M1)", () => {
  const loudLines = (spy: { mock: { calls: unknown[][] } }, needle: string) =>
    spy.mock.calls.filter((c) => c.some((a) => String(a).includes(needle)));

  it("the lookup logs the price id AND the raw key once, resolves Community, and the webhook path reaches the same line", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { key, priceId } = await seedPlanWithPrice();
      expect(await planKeyForPrice(priceId), "the plan the price buys").toBe("community");
      const lines = loudLines(spy, priceId);
      expect(lines, "one line, for the price").toHaveLength(1);
      expect(lines[0]!.map(String).join(" "), "it names the raw key the row carries").toContain(key);

      // The production reader: a paying org's webhook for that price lands the group Community, and the line fires for it too.
      spy.mockClear();
      const subId = "sub_" + uniq();
      const orgId = await seedOrg({ plan: "pro", subId });
      await handleSubscriptionChanged(stripeSub({ id: subId, priceId }));
      expect(loudLines(spy, priceId), "the webhook path logs the same line").toHaveLength(1);
      expect((await readSub(orgId)).plan_key).toBe("community");
    } finally {
      spy.mockRestore();
    }
  });

  it("the positive pair: a price on a plan the product knows logs nothing, and an absent price is null with its own line only on the sync path", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const proPrice = `price_pro_${uniq()}`;
      knownPrices.rows.set(proPrice, "pro");
      expect(await planKeyForPrice(proPrice)).toBe("pro");
      const absent = `price_absent_${uniq()}`;
      expect(await planKeyForPrice(absent), "an absent price is null, not Community").toBeNull();
      expect(spy, "neither lookup logs by itself").not.toHaveBeenCalled();

      // The absent price through the sync: the org keeps its plan (P1-5, unchanged) and the line is the sibling's, not this one's.
      const subId = "sub_" + uniq();
      const orgId = await seedOrg({ plan: "pro", subId });
      await syncSubscription(orgId, stripeSub({ id: subId, priceId: absent }));
      expect((await readSub(orgId)).plan_key, "P1-5: the plan is kept").toBe("pro");
      const lines = loudLines(spy, absent);
      expect(lines, "exactly one line for the absent price").toHaveLength(1);
      expect(String(lines[0]![0]), "and it is the unknown-price line").toContain("unknown price");
    } finally {
      spy.mockRestore();
    }
  });
});

describe.skipIf(!HAS_DB)(
  "syncSubscription — dispute flags on re-buy vs renewal (Task 7 fold-in)",
  () => {
    it("a re-buy (synced sub id DIFFERS) clears stale disputed_at + dispute_id", async () => {
      const orgId = await seedOrg({
        plan: "pro",
        subId: "sub_old_" + uniq(),
        disputed: true,
        disputeId: "dp_stale_" + uniq(),
      });
      await syncSubscription(orgId, stripeSub({ id: "sub_new_" + uniq() }));
      const s = await readSub(orgId);
      expect(s.disputed_at).toBeNull();
      expect(s.dispute_id).toBeNull();
      expect(s.plan_key).toBe("pro"); // unknown price kept the plan; only flags cleared
    });

    it("a renewal (same sub id) leaves an in-flight dispute's flags intact", async () => {
      const subId = "sub_same_" + uniq();
      const did = "dp_live_" + uniq();
      const orgId = await seedOrg({
        plan: "pro",
        subId,
        disputed: true,
        disputeId: did,
      });
      await syncSubscription(orgId, stripeSub({ id: subId }));
      const s = await readSub(orgId);
      expect(s.disputed_at).not.toBeNull();
      expect(s.dispute_id).toBe(did);
    });
  },
);
