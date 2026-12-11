// A dispute on an Event Pass that a billing group's PAYER bought. The pass is charged on the group's own Stripe customer
// (api/billing/pass-checkout), the same customer the group's Pro subscription is charged on, so a dispute whose pass row is not there
// (the purchase is not recorded yet, or the pass was taken back already) used to match the SUBSCRIPTION by customer: a lost `closed`
// then cancelled Pro and its add-ons, and the pass question (`rememberUnrecordedPassReversal`) was never asked, so the purchase, replayed
// later, brought the pass back for money that had gone back. A charge that Stripe says paid a pass's Checkout Session is the pass's,
// whoever's customer it was on.
//
// Driven through the webhook's own entry (`processStripeEvent`), with a Stripe that knows each payment's Checkout Session. Real Postgres
// required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const stripeMock = vi.hoisted(() => {
  // What Stripe knows: the Checkout Session each payment was made in, and the customer each charge was made on.
  const sessions = new Map<string, unknown>();
  const list = vi.fn(async (q: { payment_intent: string }) => {
    if (mock.down) throw new Error("Stripe is down");
    return { data: sessions.has(q.payment_intent) ? [sessions.get(q.payment_intent)] : [] };
  });
  const chargeRetrieve = vi.fn();
  const mock = {
    sessions, list, chargeRetrieve, down: false,
    stripe: {
      // No line items: the rung guard takes its documented "cannot read them" branch and mints (billing-pass-ai-credits.test.ts says why).
      checkout: { sessions: { retrieve: vi.fn(), list, listLineItems: vi.fn(async () => { throw new Error("this suite builds sessions with no line items"); }) } },
      refunds: { create: vi.fn(async () => ({ id: "re_test" })) },
      paymentMethods: { list: vi.fn(async () => ({ data: [] })) },
      paymentIntents: { retrieve: vi.fn(async () => ({ metadata: {} })) },
      charges: { retrieve: chargeRetrieve },
    },
  };
  return mock;
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { seedPassBuyer } from "@/lib/__tests__/_pass-buyer";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { aiRows, closeDb, seaznRows, uniq } from "./_event-pass-credits-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const RUN = `gpd-${randomUUID().slice(0, 8)}`;

/** An organisation that is a group's payer: a Pro subscription with its own Stripe customer, one Stripe-billed add-on, and one competition. */
async function groupPayer() {
  const { orgId, compId } = await seedPassBuyer("Group Payer");
  const customer = `cus_gp_${uniq()}`;
  const item = `si_gp_${uniq()}`;
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    update subscriptions set plan_key = 'pro', status = 'active', stripe_customer_id = ${customer}, stripe_subscription_id = ${`sub_gp_${uniq()}`}
     where id = (select subscription_id from organizations where id = ${orgId}) returning id`;
  await sql`
    insert into org_addons (wallet_id, target_org_id, feature_key, delta_each, qty, status, stripe_item_id)
    values (${groupId}, null, 'orgs.max_owned', 1, 1, 'active', ${item})`;
  return { orgId, compId, customer, groupId, item };
}
type Payer = Awaited<ReturnType<typeof groupPayer>>;

const subscriptionOf = async (groupId: string) =>
  (await sql<{ plan_key: string; status: string; dispute_id: string | null; disputed_at: Date | null }[]>`
    select plan_key, status, dispute_id, disputed_at from subscriptions where id = ${groupId}`)[0]!;
const addonStatus = async (groupId: string) =>
  (await sql<{ status: string }[]>`select status from org_addons where wallet_id = ${groupId}`).map((r) => r.status);
const hasPass = async (compId: string) => (await sql`select 1 from competition_passes where competition_id = ${compId}`).length === 1;
const remembered = async (intent: string) => (await sql`select 1 from reversed_payments where stripe_payment_intent = ${intent}`).length;
const breadcrumbKinds = async (disputeId: string) =>
  (await sql<{ kind: string }[]>`
    select detail->>'kind' as kind from staff_audit_log where action = 'platform_dispute' and detail->>'dispute_id' = ${disputeId} order by created_at`).map((r) => r.kind);

/** The Checkout Session of a pass, as Stripe holds it: paid on the group's customer. */
function passSession(p: Payer) {
  const session = {
    id: `cs_gp_${uniq()}`, metadata: { org_id: p.orgId, competition_id: p.compId, pass_key: "event_pass" },
    payment_status: "paid", payment_intent: `pi_gp_${uniq()}`, customer: p.customer, currency: "gbp",
  };
  stripeMock.sessions.set(session.payment_intent, session);
  return session as unknown as Stripe.Checkout.Session;
}
const purchase = (session: Stripe.Checkout.Session) =>
  ({ id: `evt_${uniq()}`, type: "checkout.session.completed", data: { object: session } }) as unknown as Stripe.Event;
/** A dispute as the webhook sends it: `charge` is an id string, and the customer is read off the charge Stripe retrieves. */
function dispute(phase: "created" | "closed", intent: string, id: string, customer: string, status: Stripe.Dispute["status"] = "needs_response") {
  stripeMock.chargeRetrieve.mockResolvedValue({ customer });
  return {
    id: `evt_${uniq()}`, type: phase === "created" ? "charge.dispute.created" : "charge.dispute.closed",
    data: { object: { id, status, amount: 2900, currency: "gbp", payment_intent: intent, charge: `ch_${uniq()}` } },
  } as unknown as Stripe.Event;
}

let staffId = "";
beforeAll(async () => {
  if (!HAS_DB) return;
  // The staff breadcrumb is written under a superadmin; a database that has none writes none, and a test reading it would read nothing.
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, is_staff, staff_role)
    values (${`staff-${RUN}@test.local`}, 'Dispute Staff', true, true, 'superadmin') returning id`;
  staffId = u!.id;
});
beforeEach(() => {
  stripeMock.list.mockClear();
  stripeMock.chargeRetrieve.mockReset();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_key");
  vi.stubEnv("STAFF_ALERT_EMAIL", `staff-${RUN}@x.test`);
});
afterEach(() => {
  stripeMock.down = false;
  vi.unstubAllEnvs();
});
afterAll(async () => {
  if (!HAS_DB) return;
  // The audit rows the breadcrumbs wrote reference this user: it cannot be deleted, so it stops being staff.
  await sql`update users set is_staff = false, staff_role = null where id = ${staffId}`;
  await sql`delete from email_outbox where kind = 'staff_dispute_alert' and lower(recipient) = ${`staff-${RUN}@x.test`}`;
  await closeDb();
});

describe.skipIf(!HAS_DB)("a dispute on a pass that the group's payer bought", () => {
  it("created, lost, then the purchase replayed: Pro and its add-ons are untouched, and the pass never comes back", async () => {
    const p = await groupPayer();
    const session = passSession(p);
    const intent = session.payment_intent as string;
    const did = `dp_${uniq()}`;

    // The purchase is not recorded yet. A created dispute that matches nothing yet is kept for the sweeper's retry, as for any pass.
    await expect(processStripeEvent(dispute("created", intent, did, p.customer))).rejects.toThrow(/matched no registration\/sponsor\/platform charge/);
    expect(await subscriptionOf(p.groupId), "the group's subscription is not the disputed charge").toMatchObject({ plan_key: "pro", status: "active", dispute_id: null, disputed_at: null });

    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: null });
    expect(await addonStatus(p.groupId), "the add-ons are the group's, paid on other charges").toEqual(["active"]);
    expect(await remembered(intent), "the payment is remembered as a pass's that went back").toBe(1);

    await processStripeEvent(purchase(session));
    expect(await hasPass(p.compId), "the money went back, so the replayed purchase brings no pass").toBe(false);
    expect(await aiRows((await sql<{ id: string }[]>`select subscription_id as id from organizations where id = ${p.orgId}`)[0]!.id)).toEqual([]);
    expect(await seaznRows(p.orgId)).toEqual([]);
  });

  it("a redelivered lost dispute, after the revoke, writes no 'subscription' breadcrumb and leaves Pro as it was", async () => {
    const p = await groupPayer();
    const session = passSession(p);
    const intent = session.payment_intent as string;
    const did = `dp_${uniq()}`;
    await processStripeEvent(purchase(session));
    expect(await hasPass(p.compId), "premise: the pass was bought and recorded").toBe(true);

    const lost = dispute("closed", intent, did, p.customer, "lost");
    await processStripeEvent(lost);
    expect(await hasPass(p.compId)).toBe(false);
    expect(await breadcrumbKinds(did), "premise: the first delivery named the pass").toEqual(["event_pass"]);

    await processStripeEvent(lost);
    expect(await breadcrumbKinds(did), "the redelivery names nothing: the charge is still the pass's").toEqual(["event_pass"]);
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active" });
    expect(await addonStatus(p.groupId)).toEqual(["active"]);
  });

  it("while Stripe cannot say what the payment was for the event fails and runs again, and the subscription is not touched meanwhile", async () => {
    const p = await groupPayer();
    const session = passSession(p);
    const intent = session.payment_intent as string;
    const did = `dp_${uniq()}`;
    stripeMock.down = true;
    await expect(processStripeEvent(dispute("closed", intent, did, p.customer, "lost"))).rejects.toThrow("Stripe is down");
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active" });
    expect(await remembered(intent)).toBe(0);

    stripeMock.down = false;
    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(await remembered(intent), "the retry asks again and remembers the payment").toBe(1);
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active" });
  });
});

describe.skipIf(!HAS_DB)("a dispute on a charge of the group's own subscription", () => {
  it("still reaches the subscription: created flags it, lost cancels the plan and the Stripe-billed add-ons", async () => {
    const p = await groupPayer();
    const intent = `pi_sub_${uniq()}`; // an invoice's payment: no Checkout Session of a pass names it
    const did = `dp_${uniq()}`;

    await processStripeEvent(dispute("created", intent, did, p.customer));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });
    expect(stripeMock.list.mock.calls.map(([q]) => q.payment_intent), "premise: the pass question was asked, and answered no").toContain(intent);

    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "community", status: "canceled", dispute_id: did });
    expect(await addonStatus(p.groupId)).toEqual(["canceled"]);
    expect(await remembered(intent), "nothing of a subscription is remembered as a pass").toBe(0);
    expect(await breadcrumbKinds(did)).toEqual(["subscription", "subscription"]);
  });
});
