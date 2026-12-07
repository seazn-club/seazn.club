// A subscription that Checkout made carries its own default card, and Stripe charges that before the customer's default (prod, 2026-12:
// the billing page called one card the default and another was charged). The subscription webhook moves that card to the customer and
// clears it, so the customer default is the one authority.
//
// Driven through the real ledger and dispatch (`runEvent`) with REAL captured Stripe payloads (_billing-lifecycle-fixtures.ts), and a
// stateful fake of Stripe (_fake-stripe-cards.ts) that models what the sandbox was measured to do. Every expectation reads the fake's own
// rule for the card charged, never the calls the handler made.
//
// Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { fakeStripeCards } from "./_fake-stripe-cards";

const h = vi.hoisted(() => ({ stripe: null as unknown }));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn(async () => ({ ok: true, providerId: "re_x" })) }));
vi.mock("@/lib/revshare", () => ({ reportSale: vi.fn(async () => undefined) }));
vi.mock("@/lib/stripe", async (io) => ({
  ...(await io<typeof import("@/lib/stripe")>()),
  getStripe: () => h.stripe,
}));

import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { cleanUpSponsorOrgs } from "./_money-fixtures";
import { stubOutboxEnv } from "./_invite-mail";
import { runEvent } from "../billing-events";
import { capturedEvent, nowSeconds, seedBillingGroup } from "./_billing-lifecycle-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
const made = { orgIds: [] as string[], userIds: [] as string[] };

afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from email_outbox where recipient_user_id = any(${made.userIds}::uuid[])`;
  await sql`delete from billing_events where id like 'evt_blm_%'`;
  await cleanUpSponsorOrgs(made.orgIds, made.userIds);
  await sql.end({ timeout: 2 }).catch(() => undefined);
});

beforeEach(() => {
  vi.unstubAllEnvs();
  stubOutboxEnv();
});

/** A billing group whose subscription Checkout made: the card paid with is the subscription's own default, the customer has none. */
async function checkoutSubscription() {
  const g = await seedBillingGroup({ status: "active", prefix: "blm" });
  made.orgIds.push(g.orgId);
  made.userIds.push(g.ownerId);
  const fake = fakeStripeCards({
    customerId: `cus_blm_${randomUUID().slice(0, 8)}`,
    subscriptionId: g.stripeSubId,
    pms: [{ id: "pm_visa", fingerprint: "fp_visa" }, { id: "pm_mc", fingerprint: "fp_mc" }],
    customerDefault: null,
    subscriptionDefault: "pm_visa",
  });
  h.stripe = fake.stripe;
  /** The event as Stripe sends it: the payload carries the default the subscription had when the event was made. */
  const event = (type: "customer.subscription.created" | "customer.subscription.updated", payloadDefault: string | null = "pm_visa") => {
    const e = capturedEvent("subscription.updated.resumed", {
      stripeSubId: g.stripeSubId,
      anchor: (o) => o.created,
      at: nowSeconds(),
      edit: (o) => {
        o.metadata = { org_id: g.orgId, subscription_id: g.groupId };
        o.customer = fake.customerId;
        o.default_payment_method = payloadDefault;
        o.latest_invoice = null;
      },
    });
    return { ...e, type } as unknown as Stripe.Event;
  };
  return { g, fake, event };
}

describe.skipIf(!HAS_DB)("the subscription webhook makes the customer default the one authority", () => {
  it("customer.subscription.created: Checkout's card becomes the customer default and the subscription keeps none, and the same card is charged", async () => {
    const { fake, event } = await checkoutSubscription();
    expect(fake.charged(), "premise").toBe("pm_visa");
    expect(await runEvent(event("customer.subscription.created"))).toBe(true);
    expect(fake.charged()).toBe("pm_visa");
    expect(fake.state.customer.defaultPm).toBe("pm_visa");
    expect(fake.state.sub!.defaultPm).toBeNull();
  });

  it("customer.subscription.updated heals too (a subscription that was already linked, e.g. one made before this change)", async () => {
    const { fake, event } = await checkoutSubscription();
    expect(await runEvent(event("customer.subscription.updated"))).toBe(true);
    expect(fake.state.customer.defaultPm).toBe("pm_visa");
    expect(fake.state.sub!.defaultPm).toBeNull();
  });

  it("a REPLAY of the original event after the person chose another card does not put Checkout's card back (the subscription is read fresh)", async () => {
    const { fake, event } = await checkoutSubscription();
    await runEvent(event("customer.subscription.created"));
    // The person's later choice, as the billing page makes it: the customer default, with nothing left on the subscription.
    fake.state.customer.defaultPm = "pm_mc";
    expect(fake.charged(), "premise: the later choice is charged").toBe("pm_mc");
    // A different delivery of the old state (a new event id, the stale payload still naming pm_visa).
    expect(await runEvent(event("customer.subscription.updated", "pm_visa"))).toBe(true);
    expect(fake.charged(), "the later choice stands").toBe("pm_mc");
    expect(fake.state.customer.defaultPm).toBe("pm_mc");
  });

  it("a payload with no default of its own reads nothing and writes nothing", async () => {
    const { fake, event } = await checkoutSubscription();
    fake.state.sub!.defaultPm = null;
    fake.state.customer.defaultPm = "pm_mc";
    expect(await runEvent(event("customer.subscription.updated", null))).toBe(true);
    expect(fake.writes).toEqual([]);
    expect(fake.reads, "the payload names no default, so Stripe is not asked").toEqual([]);
    expect(fake.charged()).toBe("pm_mc");
  });

  it("a Stripe failure while healing does not fail the event and does not change the card charged", async () => {
    const { fake, event } = await checkoutSubscription();
    fake.failOn.add("subscriptions.update");
    expect(await runEvent(event("customer.subscription.created"))).toBe(true);
    expect(fake.charged()).toBe("pm_visa");
  });
});
