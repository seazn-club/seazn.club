// A dispute on a one-off purchase that a billing group's PAYER made. A pass, an AI credit pack and a Seazn (relay) credit pack are charged on
// the group's own Stripe customer (api/billing/pass-checkout, credit-pack-checkout, relay-checkout), the same customer the group's Pro
// subscription is charged on, so a dispute whose purchase row is not there (the purchase is not recorded yet, the pass was taken back already,
// or the product's dispute is not matched by payment at all) used to match the SUBSCRIPTION by customer: a lost `closed` then cancelled Pro
// and its add-ons, and for a pass the question `rememberUnrecordedPassReversal` asks was never reached, so the purchase, replayed later, brought
// the pass back for money that had gone back.
//
// One rule decides it: the subscription arm acts only on a charge that belongs to the subscription. Stripe writes "Subscription ..." on the
// charge of a subscription's invoice; where it does not say, the payment's invoice and that invoice's subscription do (invoicePayments.list,
// `parent.subscription_details.subscription`).
//
// Driven through the webhook's own entry (`processStripeEvent`), with a Stripe that knows each payment's invoice and Checkout Session. Real
// Postgres required; skipped without DATABASE_URL.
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
  // The invoice each payment paid, as invoicePayments.list returns it (expanded). A payment that paid none has no entry.
  const invoices = new Map<string, unknown>();
  const invoiceList = vi.fn(async (q: { payment: { payment_intent: string } }) => {
    if (mock.invoiceDown) throw new Error("Stripe is down (invoices)");
    return { data: invoices.has(q.payment.payment_intent) ? [invoices.get(q.payment.payment_intent)] : [] };
  });
  const chargeRetrieve = vi.fn();
  const mock = {
    sessions, list, invoices, invoiceList, chargeRetrieve, down: false, invoiceDown: false,
    stripe: {
      // No line items: the rung guard takes its documented "cannot read them" branch and mints (billing-pass-ai-credits.test.ts says why).
      checkout: { sessions: { retrieve: vi.fn(), list, listLineItems: vi.fn(async () => { throw new Error("this suite builds sessions with no line items"); }) } },
      refunds: { create: vi.fn(async () => ({ id: "re_test" })) },
      paymentMethods: { list: vi.fn(async () => ({ data: [] })) },
      paymentIntents: { retrieve: vi.fn(async () => ({ metadata: {} })) },
      charges: { retrieve: chargeRetrieve },
      invoicePayments: { list: invoiceList },
    },
  };
  return mock;
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { seedPassBuyer } from "@/lib/__tests__/_pass-buyer";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { packBalance, recordPackPurchase } from "@/lib/credits";
import stripePlans from "@/config/stripe-plans.json";
import { recordPurchase } from "@/server/usecases/stream-credits";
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
  oneOffInvoice(session.payment_intent);
  return session as unknown as Stripe.Checkout.Session;
}
/** The invoice a one-off Checkout payment made (`invoice_creation` is on for the pass and both packs): it belongs to no subscription. */
function oneOffInvoice(intent: string) {
  stripeMock.invoices.set(intent, { payment: { type: "payment_intent", payment_intent: intent }, invoice: { id: `in_${uniq()}`, parent: null } });
}
/** The invoice of one of the group's subscription's billing periods: Stripe v22 names the subscription under `parent.subscription_details`. */
function subscriptionInvoice(intent: string) {
  stripeMock.invoices.set(intent, {
    payment: { type: "payment_intent", payment_intent: intent },
    invoice: { id: `in_${uniq()}`, parent: { type: "subscription_details", subscription_details: { subscription: `sub_${uniq()}` } } },
  });
}
const purchase = (session: Stripe.Checkout.Session) =>
  ({ id: `evt_${uniq()}`, type: "checkout.session.completed", data: { object: session } }) as unknown as Stripe.Event;
/** A dispute as the webhook sends it: `charge` is an id string, and the customer is read off the charge Stripe retrieves. */
function dispute(phase: "created" | "closed", intent: string, id: string, customer: string, status: Stripe.Dispute["status"] = "needs_response", description: string | null = null) {
  stripeMock.chargeRetrieve.mockResolvedValue({ customer, description });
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
  stripeMock.invoiceList.mockClear();
  stripeMock.chargeRetrieve.mockReset();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_key");
  vi.stubEnv("STAFF_ALERT_EMAIL", `staff-${RUN}@x.test`);
});
afterEach(() => {
  stripeMock.down = false;
  stripeMock.invoiceDown = false;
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
    expect(stripeMock.invoiceList, "the one question a created dispute asks: is this charge the subscription's").toHaveBeenCalledTimes(1);
    expect(stripeMock.list, "the pass question is the dispatcher's, and only a lost dispute reaches it").toHaveBeenCalledTimes(0);
    expect(await subscriptionOf(p.groupId), "the group's subscription is not the disputed charge").toMatchObject({ plan_key: "pro", status: "active", dispute_id: null, disputed_at: null });

    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(stripeMock.invoiceList, "one more delivery, one more question, never two for the same delivery").toHaveBeenCalledTimes(2);
    expect(stripeMock.list, "the pass question is asked once, by the dispatcher, for the payment nothing knows").toHaveBeenCalledTimes(1);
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
  it("Stripe's own description of a subscription charge is proof enough: created flags, lost cancels, and Stripe is asked nothing", async () => {
    const p = await groupPayer();
    const intent = `pi_sub_${uniq()}`;
    const did = `dp_${uniq()}`;

    await processStripeEvent(dispute("created", intent, did, p.customer, "needs_response", "Subscription update"));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });
    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost", "Subscription update"));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "community", status: "canceled", dispute_id: did });
    expect(await addonStatus(p.groupId)).toEqual(["canceled"]);
    expect(await breadcrumbKinds(did)).toEqual(["subscription", "subscription"]);
    expect(stripeMock.invoiceList.mock.calls.length + stripeMock.list.mock.calls.length, "no question when the charge says what it is").toBe(0);
  });

  it("a charge that does not say what it is: its invoice names the subscription, so created flags it and lost cancels the plan and the add-ons", async () => {
    const p = await groupPayer();
    const intent = `pi_sub_${uniq()}`;
    const did = `dp_${uniq()}`;
    subscriptionInvoice(intent);

    await processStripeEvent(dispute("created", intent, did, p.customer));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });

    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "community", status: "canceled", dispute_id: did });
    expect(await addonStatus(p.groupId)).toEqual(["canceled"]);
    expect(await remembered(intent), "nothing of a subscription is remembered as a pass").toBe(0);
    expect(await breadcrumbKinds(did)).toEqual(["subscription", "subscription"]);
    expect(stripeMock.invoiceList, "one question per delivery").toHaveBeenCalledTimes(2);
    expect(stripeMock.list, "a matched dispute never reaches the pass question").toHaveBeenCalledTimes(0);
  });

  it("while Stripe cannot say whose invoice paid it, the event fails and runs again, and Pro is not cancelled on a guess", async () => {
    const p = await groupPayer();
    const intent = `pi_sub_${uniq()}`;
    const did = `dp_${uniq()}`;
    subscriptionInvoice(intent);

    await processStripeEvent(dispute("created", intent, did, p.customer));
    stripeMock.invoiceDown = true;
    await expect(processStripeEvent(dispute("closed", intent, did, p.customer, "lost"))).rejects.toThrow("Stripe is down (invoices)");
    expect(await subscriptionOf(p.groupId), "an unanswered question changes nothing").toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });
    expect(await addonStatus(p.groupId)).toEqual(["active"]);

    stripeMock.invoiceDown = false;
    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(await subscriptionOf(p.groupId), "the retry asks again, and the answer is the subscription's").toMatchObject({ plan_key: "community", status: "canceled" });
  });

  it("an invoice that comes back as an id, not expanded, is no answer: the event fails and the flagged plan is left as it was", async () => {
    const p = await groupPayer();
    const intent = `pi_sub_${uniq()}`;
    const did = `dp_${uniq()}`;
    subscriptionInvoice(intent);
    await processStripeEvent(dispute("created", intent, did, p.customer));
    expect(await subscriptionOf(p.groupId), "premise: the created dispute flagged the plan").toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });

    // The same payment, now answered with an invoice id: reading "no subscription on it" off an id would ignore a real Pro charge.
    stripeMock.invoices.set(intent, { payment: { type: "payment_intent", payment_intent: intent }, invoice: "in_not_expanded" });
    await expect(processStripeEvent(dispute("closed", intent, did, p.customer, "lost"))).rejects.toThrow(/without its invoice expanded/);
    expect(await subscriptionOf(p.groupId), "nothing was decided").toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });
    expect(await addonStatus(p.groupId)).toEqual(["active"]);
  });

  it("without a Stripe key nothing can be asked, so the customer decides, as it did: an expanded charge on the group's customer reaches the subscription", async () => {
    const p = await groupPayer();
    const intent = `pi_sub_${uniq()}`;
    const did = `dp_${uniq()}`;
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    const expanded = {
      id: `evt_${uniq()}`, type: "charge.dispute.created",
      data: { object: { id: did, status: "needs_response", amount: 2900, currency: "gbp", payment_intent: intent, charge: { id: `ch_${uniq()}`, customer: p.customer, description: null } } },
    } as unknown as Stripe.Event;
    await processStripeEvent(expanded);
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: did });
    expect(stripeMock.invoiceList.mock.calls.length + stripeMock.list.mock.calls.length, "keyless: no question").toBe(0);
  });
});

/** The group's customer pays for a credit pack too (api/billing/credit-pack-checkout, relay-checkout): a one-off Checkout payment with its own
 *  invoice, which is not the subscription's. Its dispute must never reach the subscription, however the pack's own row stands. */
describe.skipIf(!HAS_DB)("a dispute on a credit pack that the group's payer bought", () => {
  // What a pack of the catalogue grants: read from the catalogue file, never from a number the code under test produced.
  const AI_PACK_CREDITS = (stripePlans.packs ?? []).find((pk) => pk.key === "credits_10")?.credits ?? 0;
  type Kind = { name: string; metadata: Record<string, string>; record: (p: Payer, intent: string) => Promise<void> | void; matchedByIntent: boolean; groupWalletLoses?: number };
  const KINDS: Kind[] = [
    { name: "an AI credit pack, recorded", metadata: { kind: "credit_pack", pack_key: "credits_10" }, matchedByIntent: true, groupWalletLoses: AI_PACK_CREDITS,
      record: async (p, intent) => { await recordPackPurchase(p.groupId, AI_PACK_CREDITS, intent); } },
    { name: "an AI credit pack, not recorded yet", metadata: { kind: "credit_pack", pack_key: "small" }, matchedByIntent: false, record: () => undefined },
    { name: "a relay (Seazn) credit pack, not recorded yet", metadata: { kind: "stream_credits", pack: "5" }, matchedByIntent: false, record: () => undefined },
    { name: "a relay (Seazn) credit pack, recorded", metadata: { kind: "stream_credits", pack: "5" }, matchedByIntent: true,
      record: async (p, intent) => {
        const cs = `cs_${uniq()}`;
        await recordPurchase({ orgId: p.orgId, delta: 5, stripeEventId: cs, link: { checkoutSessionId: cs, paymentIntentId: intent, pack: "seazn_stream_pack_5", amountMinor: 600, currency: "gbp" } });
      } },
  ];

  it.each(KINDS)("$name: created and lost leave Pro, its add-ons and its flags alone", async (kind) => {
    const p = await groupPayer();
    const intent = `pi_pack_${uniq()}`;
    const did = `dp_${uniq()}`;
    stripeMock.sessions.set(intent, { id: `cs_${uniq()}`, metadata: { org_id: p.orgId, ...kind.metadata }, payment_status: "paid", payment_intent: intent, customer: p.customer });
    oneOffInvoice(intent);
    await kind.record(p, intent);

    const created = processStripeEvent(dispute("created", intent, did, p.customer));
    if (kind.matchedByIntent) await created;
    else await expect(created, "an unmatched created is kept for the sweeper, never turned into the subscription's").rejects.toThrow(/matched no registration\/sponsor\/platform charge/);
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: null, disputed_at: null });

    const walletBefore = await packBalance(p.groupId);
    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    // What the group's wallet loses is the pack's own credits and nothing else: the recorded AI pack's, none for any other product.
    expect(walletBefore - (await packBalance(p.groupId)), "what the group's AI wallet loses").toBe(kind.groupWalletLoses ?? 0);
    expect(await subscriptionOf(p.groupId), "a lost dispute on a pack never cancels the plan").toMatchObject({ plan_key: "pro", status: "active", dispute_id: null });
    expect(await addonStatus(p.groupId), "nor the add-ons the group pays for monthly").toEqual(["active"]);
    expect(await breadcrumbKinds(did), "nothing says the subscription was disputed").not.toContain("subscription");
    expect(await hasPass(p.compId), "and no pass appears or goes").toBe(false);
  });

  it("the same pack, with the invoice question unanswered, fails the event and leaves Pro as it was", async () => {
    const p = await groupPayer();
    const intent = `pi_pack_${uniq()}`;
    stripeMock.sessions.set(intent, { id: `cs_${uniq()}`, metadata: { org_id: p.orgId, kind: "credit_pack", pack_key: "small" }, payment_status: "paid", payment_intent: intent });
    oneOffInvoice(intent);
    stripeMock.invoiceDown = true;
    await expect(processStripeEvent(dispute("closed", intent, `dp_${uniq()}`, p.customer, "lost"))).rejects.toThrow("Stripe is down (invoices)");
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active" });
  });

  it("a payment that paid no invoice at all is not the subscription's either", async () => {
    const p = await groupPayer();
    const intent = `pi_nothing_${uniq()}`; // Stripe holds no invoice payment for it
    const did = `dp_${uniq()}`;
    // The created first: a lost dispute only cancels the plan that a created one flagged (its dispute_id), so a lost alone proves nothing.
    await expect(processStripeEvent(dispute("created", intent, did, p.customer))).rejects.toThrow(/matched no registration\/sponsor\/platform charge/);
    expect(stripeMock.invoiceList, "premise: the question was asked").toHaveBeenCalledTimes(1);
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: null, disputed_at: null });
    await processStripeEvent(dispute("closed", intent, did, p.customer, "lost"));
    expect(await subscriptionOf(p.groupId)).toMatchObject({ plan_key: "pro", status: "active", dispute_id: null });
    expect(await addonStatus(p.groupId)).toEqual(["active"]);
  });
});
