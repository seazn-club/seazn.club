// The price of an Event Pass does not count toward Pro (design 2026-12-06, Q1).
//
// The owner here is one who could have had the old credit: a PAID pass bought yesterday, in the bill's currency, on a group that never
// redeemed one. A Pro subscription then starts through both paths Stripe drives (the webhook and the buyer's return page), monthly and
// yearly, and the customer's Stripe balance is still nothing afterwards. The balance is what Stripe takes off the first invoice before it
// charges the card, so a balance of nothing is a first invoice at the full Pro price. What the checkout itself asks Stripe for (the Pro
// price of the interval, no discount) is the route's test (api/billing/checkout/__tests__/route.test.ts).
//
// A refund of a pass whose credit was redeemed by the app version before this one (a `pass_credit_redemptions` row, the customer still
// holding the credit) does what a refund does since task C3, and nothing more: the pass and its credits go and the owner is told.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const stripeMock = vi.hoisted(() => {
  // What Stripe knows, per customer: the balance and its transactions (a negative amount is a credit to the customer).
  const balances = new Map<string, number>();
  const txns: { customer: string; amount: number; metadata: Record<string, string> }[] = [];
  // The payments Stripe took: the pass's PaymentIntent, succeeded and not refunded.
  const intents = new Map<string, { amount: number; currency: string }>();
  // The Checkout Session the buyer returns from.
  const sessions = new Map<string, unknown>();
  const createBalanceTransaction = vi.fn(async (customer: string, p: { amount: number; metadata?: Record<string, string> }) => {
    balances.set(customer, (balances.get(customer) ?? 0) + p.amount);
    txns.push({ customer, amount: p.amount, metadata: p.metadata ?? {} });
    return { id: `cbtxn_${txns.length}`, amount: p.amount };
  });
  const stripe = {
    customers: {
      retrieve: vi.fn(async (id: string) => ({ id, deleted: false, balance: balances.get(id) ?? 0 })),
      listBalanceTransactions: vi.fn((id: string) => ({
        autoPagingToArray: async () => txns.filter((t) => t.customer === id).map((t, i) => ({ id: `cbtxn_${i}`, ...t })),
      })),
      createBalanceTransaction,
    },
    paymentIntents: {
      retrieve: vi.fn(async (id: string) => {
        const pi = intents.get(id);
        if (!pi) return { id, status: "succeeded", metadata: {}, latest_charge: null };
        return {
          id, status: "succeeded", currency: pi.currency, amount: pi.amount, metadata: {},
          latest_charge: { status: "succeeded", disputed: false, amount_captured: pi.amount, amount_refunded: 0 },
        };
      }),
    },
    subscriptions: { retrieve: vi.fn(async (id: string) => ({ id, latest_invoice: null })) },
    checkout: {
      sessions: {
        retrieve: vi.fn(async (id: string) => sessions.get(id)),
        list: vi.fn(async () => ({ data: [] })),
      },
    },
    paymentMethods: { list: vi.fn(async () => ({ data: [] })) },
    charges: { retrieve: vi.fn(async () => ({ customer: null })) },
  };
  return { balances, txns, intents, sessions, createBalanceTransaction, stripe };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

// No Redis in a test run: the entitlement invalidation after a sync is a no-op (billing-events-concurrency.test.ts does the same).
vi.mock("@/lib/cache", () => ({
  cacheEnabled: () => false,
  cacheGet: async () => null,
  cacheSet: async () => {},
  cacheDel: async () => {},
  cacheDelPattern: async () => {},
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

import { sql } from "@/lib/db";
import { reconcileCheckout, recordPassPurchase } from "@/lib/billing";
import { passPrice } from "@/lib/currency";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { seedPassBuyer } from "@/lib/__tests__/_pass-buyer";
import { closeDb, held, uniq, walletIdFor } from "./_event-pass-credits-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const CURRENCY = "gbp";

/** An organisation that bought a pass yesterday and pays in pounds, with a Stripe customer: everything the old credit asked for. */
async function passBuyer(): Promise<{ orgId: string; compId: string; groupId: string; customer: string; intent: string; passMinor: number }> {
  const { orgId, compId } = await seedPassBuyer("Pro After Pass");
  const intent = `pi_pro_after_pass_${uniq()}`;
  const res = await recordPassPurchase({ orgId, competitionId: compId, passKey: "event_pass", paymentIntent: intent });
  if (!res.recorded) throw new Error("premise: the pass was not recorded");
  await sql`update competition_passes set purchased_at = now() - interval '1 day' where competition_id = ${compId}`;
  const passMinor = passPrice(CURRENCY, "event_pass");
  stripeMock.intents.set(intent, { amount: passMinor, currency: CURRENCY });
  const customer = `cus_pro_after_pass_${uniq()}`;
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    update subscriptions set stripe_customer_id = ${customer}, currency = ${CURRENCY}
     where id = (select subscription_id from organizations where id = ${orgId}) returning id`;
  return { orgId, compId, groupId, customer, intent, passMinor };
}

/** The Pro subscription the checkout made, on the buyer's customer, as Stripe sends it. */
function proSubscription(b: { orgId: string; groupId: string; customer: string }, interval: "month" | "year"): Stripe.Subscription {
  return {
    id: `sub_pro_after_pass_${uniq()}`,
    object: "subscription",
    status: "trialing",
    customer: b.customer,
    currency: CURRENCY,
    metadata: { org_id: b.orgId, subscription_id: b.groupId },
    trial_end: Math.floor(Date.now() / 1000) + 14 * 86_400,
    cancel_at_period_end: false,
    default_payment_method: null,
    items: {
      data: [{
        id: `si_${uniq()}`,
        quantity: 1,
        price: { id: `price_pro_${interval}_${uniq()}`, recurring: { interval } },
        current_period_end: Math.floor(Date.now() / 1000) + 14 * 86_400,
        metadata: {},
      }],
    },
  } as unknown as Stripe.Subscription;
}

const created = (sub: Stripe.Subscription) =>
  ({ id: `evt_${uniq()}`, type: "customer.subscription.created", data: { object: sub } }) as unknown as Stripe.Event;

beforeEach(() => {
  stripeMock.createBalanceTransaction.mockClear();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_key");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (HAS_DB) await closeDb();
});

describe.skipIf(!HAS_DB)("a Pro checkout after an Event Pass purchase", () => {
  for (const interval of ["month", "year"] as const) {
    it(`charges the full Pro price, ${interval}ly: the subscription starts and the customer's Stripe balance is still nothing`, async () => {
      const b = await passBuyer();
      const sub = proSubscription(b, interval);
      const sessionId = `cs_pro_after_pass_${uniq()}`;
      stripeMock.sessions.set(sessionId, { id: sessionId, metadata: { org_id: b.orgId }, customer: b.customer, subscription: sub });

      await processStripeEvent(created(sub));
      expect(await reconcileCheckout(b.orgId, sessionId), "the buyer's return page reconciles").toBe(true);
      // A later event of the same subscription (a seat change, a renewal) is no different.
      await processStripeEvent({ ...created(sub), id: `evt_${uniq()}`, type: "customer.subscription.updated" } as Stripe.Event);

      const [group] = await sql<{ stripe_subscription_id: string | null; status: string | null }[]>`
        select stripe_subscription_id, status from subscriptions where id = ${b.groupId}`;
      expect(group, "premise: the subscription reached the bill").toEqual({ stripe_subscription_id: sub.id, status: "trialing" });
      expect(b.passMinor, "premise: the pass cost money").toBeGreaterThan(0);
      expect(stripeMock.balances.get(b.customer) ?? 0, "the first invoice is the full Pro price").toBe(0);
      expect(stripeMock.txns.filter((t) => t.customer === b.customer)).toEqual([]);
    });
  }
});

describe.skipIf(!HAS_DB)("a refund of a pass whose credit toward Pro was redeemed before this version", () => {
  it("takes the pass and its credits and tells the owner; the customer's balance is left as it is", async () => {
    const b = await passBuyer();
    const wallet = await walletIdFor(b.orgId);
    const [{ id: ownerId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`pro-after-pass-owner-${uniq()}@test.local`}, 'Pass Owner', true) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${b.orgId}, ${ownerId}, 'owner')`;
    // What the app version before this one left: the credit on the customer's balance, and its record.
    stripeMock.balances.set(b.customer, -b.passMinor);
    stripeMock.txns.push({ customer: b.customer, amount: -b.passMinor, metadata: { pass_payment_intent: b.intent, org_id: b.orgId } });
    await sql`
      insert into pass_credit_redemptions (subscription_id, org_id, competition_id, payment_intent, amount_minor, currency)
      values (${b.groupId}, ${b.orgId}, ${b.compId}, ${b.intent}, ${b.passMinor}, ${CURRENCY})`;
    const chargeId = `ch_${uniq()}`;
    const refund = {
      id: `evt_${uniq()}`, type: "charge.refunded",
      data: { object: { id: chargeId, refunded: true, amount_refunded: b.passMinor, payment_intent: b.intent, metadata: {} } },
    } as unknown as Stripe.Event;
    expect(await held("ai", wallet), "premise: the pass came with credits").toEqual(expect.objectContaining({ [`pass:${b.compId}`]: expect.any(Number) }));

    await expect(processStripeEvent(refund)).resolves.toBeUndefined();

    expect(await sql`select 1 from competition_passes where competition_id = ${b.compId}`).toHaveLength(0);
    expect(await held("ai", wallet)).toEqual({});
    expect(await held("seazn", b.orgId)).toEqual({});
    const mail = await sql<{ kind: string; recipient: string }[]>`
      select kind, recipient from email_outbox where ref_type = 'charge' and ref_id = ${chargeId}`;
    expect(mail.map((m) => m.kind)).toEqual(["pass_revoked"]);
    expect(stripeMock.balances.get(b.customer)).toBe(-b.passMinor);
  });
});
