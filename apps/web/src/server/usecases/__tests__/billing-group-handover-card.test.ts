// A hand-over makes the new payer's card the card that is CHARGED, in the same step, and a failure or a heal afterwards cannot put the
// previous payer's card back.
//
// Review of b7eaca0a1e (I5): `handOverGroup` wrote only the customer's default. A subscription that Checkout created keeps its card as the
// subscription's OWN default, which Stripe charges before the customer's, so the previous payer's card kept being charged until
// `finishHandover` detached it, and for good when that tidy-up threw. A heal (a page view, a webhook) landing in that window promoted the
// previous payer's card over the new one, and `finishHandover` then detached it and left the new payer's card attached with no default.
//
// Stripe is the stateful fake (`_fake-stripe-cards.ts`), which models what the sandbox was measured to do; every expectation reads its own
// rule for "which card is charged" (`charged()`), never the calls made. Real Postgres required; skipped without DATABASE_URL.
// Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { fakeStripeCards } from "./_fake-stripe-cards";

const h = vi.hoisted(() => ({ client: (): unknown => ({}) }));
vi.mock("@/lib/stripe", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => h.client() }));

import { sql } from "@/lib/db";
import { acceptGroupTransfer } from "@/server/usecases/billing-groups";
import { healSubscriptionDefault } from "@/server/usecases/billing-cards";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

/** The groups this file handed over: each left its tidy-up row on the shared ledger, which the stuck-event sweep would pick up later. */
const madeGroups: string[] = [];

afterAll(async () => {
  if (HAS_DB && madeGroups.length) await sql`delete from billing_events where type = 'internal.group_handover_tidy' and subscription_id = any(${madeGroups})`;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function makeUser(name: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`handover-${uniq()}@test.local`}, ${name}, true) returning id`;
  return id;
}

/** A live group the previous payer owns, an org in it the heir belongs to, and a pending offer to the heir. */
async function seedOffer(args: { customer: string; subscription: string | null }) {
  const payer = await makeUser("Previous Payer");
  const heir = await makeUser("New Payer");
  const setupIntentId = "seti_" + uniq();
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions
      (owner_user_id, plan_key, status, quantity_paid, stripe_subscription_id, stripe_customer_id, current_period_end, status_changed_at)
    values (${payer}, 'pro', 'active', 1, ${args.subscription}, ${args.customer}, now() + interval '20 days', now())
    returning id`;
  const s = uniq();
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`Handover Org ${s}`}, ${`handover-${s}`}, ${payer}, ${groupId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${heir}, 'owner')`;
  await sql`
    insert into billing_group_transfers (subscription_id, from_user_id, to_user_id, setup_intent_id, status, expires_at)
    values (${groupId}, ${payer}, ${heir}, ${setupIntentId}, 'pending', now() + interval '1 hour')`;
  madeGroups.push(groupId);
  return { heir, setupIntentId };
}

/** The previous payer's card is the SUBSCRIPTION's own default (what Checkout leaves) and the customer's; the heir's card was just confirmed. */
function checkoutGroup(customer: string, subscription: string | null) {
  const f = fakeStripeCards({
    customerId: customer,
    customer: { name: "Previous Payer", email: "previous@example.com" },
    subscriptionId: subscription,
    pms: [
      { id: "pm_previous", fingerprint: "fp_previous", allow_redisplay: "limited" },
      { id: "pm_new", fingerprint: "fp_new", allow_redisplay: "always" },
    ],
    customerDefault: "pm_previous",
    subscriptionDefault: subscription ? "pm_previous" : null,
  });
  h.client = () => ({
    ...f.stripe,
    setupIntents: { retrieve: async () => ({ id: "seti_x", status: "succeeded", payment_method: "pm_new", customer }) },
  });
  return f;
}

beforeEach(() => {
  h.client = () => ({});
});

describe.skipIf(!HAS_DB)("hand-over: the new payer's card is the card charged", () => {
  it("makes the new card the one CHARGED even when the previous payer's card is the subscription's own default, and detaches the old card", async () => {
    const customer = "cus_" + uniq();
    const subscription = "sub_" + uniq();
    const f = checkoutGroup(customer, subscription);
    const { heir, setupIntentId } = await seedOffer({ customer, subscription });
    expect(f.charged(), "premise: the previous payer's card is charged before").toBe("pm_previous");
    await acceptGroupTransfer({ actorUserId: heir, setupIntentId });
    expect(f.charged()).toBe("pm_new");
    expect(f.state.sub!.defaultPm, "the subscription has no own default left to outrank the customer's").toBeNull();
    expect(f.state.pms.get("pm_previous")!.attached, "the departing payer's card is detached").toBe(false);
  });

  it("if the tidy-up afterwards fails, the hand-over still stands and the new payer's card is STILL the one charged (the tidy-up is retried: billing-group-handover-tidy.test.ts)", async () => {
    const customer = "cus_" + uniq();
    const subscription = "sub_" + uniq();
    const f = checkoutGroup(customer, subscription);
    const { heir, setupIntentId } = await seedOffer({ customer, subscription });
    f.failOn.add("paymentMethods.detach");
    await expect(acceptGroupTransfer({ actorUserId: heir, setupIntentId })).resolves.toMatchObject({ owner_user_id: heir });
    expect(f.state.pms.get("pm_previous")!.attached, "premise: the tidy-up really failed, so the old card is still attached").toBe(true);
    expect(f.charged()).toBe("pm_new");
  });

  it("a heal that lands between the hand-over and the tidy-up leaves the new card charged and attached with a default", async () => {
    const customer = "cus_" + uniq();
    const subscription = "sub_" + uniq();
    const f = checkoutGroup(customer, subscription);
    const { heir, setupIntentId } = await seedOffer({ customer, subscription });
    // finishHandover's first Stripe write is the invoice contact (name and email): a page view or a webhook heals right before it.
    let healed = 0;
    const update = f.stripe.customers.update.bind(f.stripe.customers);
    f.stripe.customers.update = (async (id: string, params: { name?: string }) => {
      if (params.name !== undefined && healed === 0) {
        healed++;
        await healSubscriptionDefault(f.stripe, { customerId: customer, subscriptionId: subscription });
      }
      return update(id, params as never);
    }) as typeof f.stripe.customers.update;
    await acceptGroupTransfer({ actorUserId: heir, setupIntentId });
    expect(healed, "anti-vacuity: the heal did run between the two steps").toBe(1);
    expect(f.charged(), "the new card is charged").toBe("pm_new");
    expect(f.state.pms.get("pm_new")!.attached, "and still attached").toBe(true);
    expect(f.state.customer.defaultPm).toBe("pm_new");
  });

  it("a group with no Stripe subscription (nothing to outrank the customer's default) takes the customer default only", async () => {
    const customer = "cus_" + uniq();
    const f = checkoutGroup(customer, null);
    const { heir, setupIntentId } = await seedOffer({ customer, subscription: null });
    await acceptGroupTransfer({ actorUserId: heir, setupIntentId });
    expect(f.charged()).toBe("pm_new");
    expect(f.writes.filter((w) => w.startsWith("subscriptions.update")), "no subscription to write").toEqual([]);
  });

  it("a subscription that already has no own default is not written (a second hand-over to the same card changes nothing more)", async () => {
    const customer = "cus_" + uniq();
    const subscription = "sub_" + uniq();
    const f = checkoutGroup(customer, subscription);
    f.state.sub!.defaultPm = null;
    const { heir, setupIntentId } = await seedOffer({ customer, subscription });
    await acceptGroupTransfer({ actorUserId: heir, setupIntentId });
    expect(f.charged()).toBe("pm_new");
    expect(f.writes.filter((w) => w.startsWith("subscriptions.update"))).toEqual([]);
  });
});
