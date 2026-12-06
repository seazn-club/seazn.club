// LIVE probe of a DECLINED yearly attach — NOT a unit test.
//
// The yearly attach raises the plan item with `always_invoice` +
// `error_if_incomplete` (lib/subscription-items `raiseParams`). With that pair
// Stripe creates an invoice for the prorated seat, tries the card, and REJECTS
// the update when the payment fails. What the fixture cannot say, and this
// file asks a real (test-mode) account:
//
//   1. the attach is refused 409 `card_declined` and nothing moves at Stripe:
//      the item keeps its quantity and the subscription stays `active`;
//   2. what becomes of the invoice Stripe made for the refused raise;
//   3. which events Stripe emits for it — above all whether
//      `invoice.payment_failed` fires, because handleInvoicePaymentFailed
//      (billing-events/invoices.ts) moves the bill to past_due on that event,
//      and a refused attach must never start dunning a bill whose subscription
//      is active and whose card simply could not pay for one extra seat.
//
// Set ATTACH_DECLINE_EVIDENCE=<path> to write what Stripe returned (the
// subscription, its invoices and every event for the customer) to a file.
//
// The producer is real too: `attachOrgToGroup`, unmocked, against a group row
// whose `stripe_subscription_id` is a real test-mode subscription.
//
// Skipped unless BILLING_LIVE=1; under BILLING_LIVE=1 it runs or REFUSES —
// a missing key, a live key, a fixture host or a database that is not a
// throwaway one stops the run instead of skipping it (billing-live-gate.ts,
// shared with the other live billing suites here). CI runs this file in
// ci.yml's "Live-Stripe integration tests" step (smoke-db), where only the
// job's own Postgres service (localhost) is accepted. Under BILLING_LIVE=1
// apps/web/vitest.config keeps STRIPE_SECRET_KEY from the repo-root
// .env.local; never pass it on the command line. Stripe objects are cancelled/archived afterwards; the DB rows
// stay in the scratch database, which is meant to be thrown away. Run:
//
//   BILLING_LIVE=1 DATABASE_URL=postgres://…/<name>_test DB_SCHEMA=<yours> \
//     npx vitest run src/server/usecases/__tests__/billing-group-attach-decline.live.test.ts
import { afterAll, describe, expect, it } from "vitest";
import Stripe from "stripe";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { attachOrgToGroup, previewAttachCharge } from "@/server/usecases/billing-groups";
import { billingLiveGate } from "./billing-live-gate";

const LIVE = billingLiveGate("billing-group-attach-decline.live");
const KEY = process.env.STRIPE_SECRET_KEY ?? "";

const cleanup: Array<{ what: string; run: () => Promise<unknown> }> = [];
afterAll(async () => {
  for (const c of cleanup.reverse()) {
    await c.run().catch((err) => console.warn(`cleanup failed: ${c.what}`, err));
  }
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const uniq = () => randomUUID().slice(0, 8);

/** Every event Stripe emitted since `since` that concerns `customerId`, by
 *  polling the Events API until it stops growing. Events are listed whether or
 *  not a webhook endpoint exists, so no endpoint is needed to see them. */
async function eventsFor(
  stripe: Stripe,
  customerId: string,
  since: number,
): Promise<Stripe.Event[]> {
  const mine = (e: Stripe.Event) => {
    const o = e.data.object as { customer?: unknown; id?: unknown };
    return o.customer === customerId || o.id === customerId;
  };
  let seen: Stripe.Event[] = [];
  let stable = 0;
  for (let i = 0; i < 20 && stable < 3; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    // Every page since `since`, not the first 100: the account's event list is shared, and another live suite running beside
    // this one (billing-groups.live, in the same CI step) pushes this customer's events off a single page.
    const now: Stripe.Event[] = [];
    for await (const e of stripe.events.list({ created: { gte: since }, limit: 100 })) if (mine(e)) now.push(e);
    stable = now.length === seen.length ? stable + 1 : 0;
    seen = now;
  }
  return seen.sort((a, b) => a.created - b.created);
}

/**
 * A live yearly Pro group of one org, paid for its first year with a good
 * card, on a real test-mode subscription; and a joiner on a Community bill of
 * its own. `card` then becomes the customer's default for the raise.
 */
async function liveYearlyGroup(stripe: Stripe, card: "pm_card_visa" | "pm_card_chargeCustomerFail") {
  // A yearly, graduated price: the attach refuses a per-unit price before
  // Stripe (assertPriceBillsQuantity), so the probe uses the shape it bills.
  const product = await stripe.products.create({ name: `attach-probe-${uniq()}` });
  cleanup.push({ what: `product ${product.id}`, run: () => stripe.products.update(product.id, { active: false }) });
  const price = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    recurring: { interval: "year" },
    billing_scheme: "tiered",
    tiers_mode: "graduated",
    tiers: [
      { up_to: 1, unit_amount: 12000 },
      { up_to: "inf", unit_amount: 6000 },
    ],
  });
  cleanup.push({ what: `price ${price.id}`, run: () => stripe.prices.update(price.id, { active: false }) });

  const customer = await stripe.customers.create({
    email: `attach-probe-${uniq()}@example.com`,
    payment_method: "pm_card_visa",
    invoice_settings: { default_payment_method: "pm_card_visa" },
  });
  cleanup.push({ what: `customer ${customer.id}`, run: () => stripe.customers.del(customer.id) });
  const sub = await stripe.subscriptions.create({ customer: customer.id, items: [{ price: price.id }] });
  cleanup.push({ what: `subscription ${sub.id}`, run: () => stripe.subscriptions.cancel(sub.id) });
  expect(sub.status).toBe("active");
  if (card !== "pm_card_visa") {
    const pm = await stripe.paymentMethods.attach(card, { customer: customer.id });
    await stripe.customers.update(customer.id, { invoice_settings: { default_payment_method: pm.id } });
  }

  const [{ id: payer }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`attach-probe-${uniq()}@test.local`}, 'Probe', true) returning id`;
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions
      (owner_user_id, plan_key, status, quantity_paid, stripe_subscription_id,
       stripe_customer_id, current_period_end, status_changed_at)
    values (${payer}, 'pro', 'active', 1, ${sub.id}, ${customer.id}, now() + interval '360 days', now())
    returning id`;
  const s1 = uniq();
  const [{ id: memberOrg }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`Probe ${s1}`}, ${`probe-${s1}`}, ${payer}, ${groupId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${memberOrg}, ${payer}, 'owner')`;
  const [{ id: joinerGroup }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid)
    values (${payer}, 'community', 'active', 1) returning id`;
  const s2 = uniq();
  const [{ id: joiner }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`Joiner ${s2}`}, ${`joiner-${s2}`}, ${payer}, ${joinerGroup}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${joiner}, ${payer}, 'owner')`;
  return { sub, customer, payer, groupId, joiner, joinerGroup };
}

describe.skipIf(!LIVE)("a yearly attach (live Stripe, test mode)", () => {
  it("charges the card exactly the previewed figure, at the previewed moment", async () => {
    const stripe = new Stripe(KEY);
    const { sub, payer, groupId, joiner } = await liveYearlyGroup(stripe, "pm_card_visa");

    const preview = await previewAttachCharge(groupId);
    expect(preview?.timing).toBe("now");
    // The payer reads the price before clicking.
    await new Promise((r) => setTimeout(r, 3000));
    const res = await attachOrgToGroup({
      actorUserId: payer,
      orgId: joiner,
      subscriptionId: groupId,
      prorationDate: preview!.proration_date,
    });

    expect(res).toMatchObject({ charged: true, timing: "now", quantity: 2 });
    const raise = (await stripe.invoices.list({ subscription: sub.id, limit: 10 })).data.filter(
      (i) => i.billing_reason === "subscription_update",
    );
    expect(raise).toHaveLength(1);
    expect(raise[0]!.status).toBe("paid");
    expect(raise[0]!.total).toBe(preview!.amount_minor);
    expect(raise[0]!.amount_paid).toBe(preview!.amount_minor);
    expect((await stripe.subscriptions.retrieve(sub.id)).items.data[0]!.quantity).toBe(2);
  }, 120_000);

  it("declined: is refused, applies nothing at Stripe, and never moves the bill to past_due", async () => {
    const stripe = new Stripe(KEY);
    const { sub, customer, payer, groupId, joiner, joinerGroup } = await liveYearlyGroup(
      stripe,
      "pm_card_chargeCustomerFail",
    );

    const since = Math.floor(Date.now() / 1000) - 5;
    const refused = await attachOrgToGroup({ actorUserId: payer, orgId: joiner, subscriptionId: groupId }).then(
      () => null,
      (e: unknown) => e,
    );

    // 1. Refused as a decline, and nothing applied at Stripe.
    expect(refused).toBeInstanceOf(HttpError);
    expect((refused as HttpError).status).toBe(409);
    expect((refused as HttpError).code).toBe("card_declined");
    const after = await stripe.subscriptions.retrieve(sub.id);
    expect(after.status).toBe("active");
    expect(after.items.data[0]!.quantity).toBe(1);
    const [{ subscription_id: joinerNow }] = await sql<{ subscription_id: string }[]>`
      select subscription_id from organizations where id = ${joiner}`;
    expect(joinerNow).toBe(joinerGroup);

    // 2 + 3. What Stripe made of it, recorded for the report.
    const invoices = await stripe.invoices.list({ subscription: sub.id, limit: 10 });
    const events = await eventsFor(stripe, customer.id, since);
    const evidencePath = process.env.ATTACH_DECLINE_EVIDENCE;
    if (evidencePath) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(
        evidencePath,
        JSON.stringify(
          {
            subscription: { status: after.status, quantity: after.items.data[0]!.quantity },
            invoices: invoices.data.map((i) => ({
              id: i.id,
              billing_reason: i.billing_reason,
              status: i.status,
              total: i.total,
              amount_due: i.amount_due,
              attempt_count: i.attempt_count,
            })),
            events: events.map((e) => ({
              type: e.type,
              object: (e.data.object as { object?: string }).object ?? null,
              id: (e.data.object as { id?: string }).id ?? null,
              billing_reason: (e.data.object as { billing_reason?: string }).billing_reason ?? null,
              status: (e.data.object as { status?: string }).status ?? null,
            })),
          },
          null,
          2,
        ),
      );
    }
    // Observed 2026-11-23 (test mode, API version of this SDK): Stripe TRIED
    // the card — a payment intent was created and failed, and a charge failed —
    // and then rolled the whole update back, invoice included. No invoice for
    // the raise survives (the list holds only the subscription's first one), and
    // no `invoice.*` event was emitted for it, so `invoice.payment_failed`
    // never fires and handleInvoicePaymentFailed never sees a refused attach.
    // The payment-intent failure that IS emitted reaches only the sponsor-order
    // handler (dispatch.ts `payment_intent.payment_failed`), which ignores an
    // intent without sponsor metadata.
    expect(events.some((e) => e.type === "charge.failed"), "the card was tried").toBe(true);
    expect(invoices.data.filter((i) => i.billing_reason === "subscription_update")).toHaveLength(0);
    expect(events.filter((e) => e.type === "invoice.payment_failed")).toHaveLength(0);
    expect(
      events.filter(
        (e) =>
          e.type.startsWith("invoice.") &&
          (e.data.object as { billing_reason?: string }).billing_reason === "subscription_update",
      ),
    ).toHaveLength(0);
    // And so the bill was never moved off active.
    const [{ status }] = await sql<{ status: string }[]>`select status from subscriptions where id = ${groupId}`;
    expect(status).toBe("active");
  }, 180_000);
});
