// The activation email, whichever Stripe event arrives first (prod, 2026-12: a paid invoice event arrived 0.3 s BEFORE
// customer.subscription.created, threw BillingGroupNotLinkedError, and kept its 10-minute lease, so a Stripe retry inside that
// window was answered 200 without running; only the hourly sweep was left).
//
// Every case is driven through the real ledger (`runEvent`: the claim, the lease, processed_at) and the real dispatch table, with REAL
// captured Stripe payloads (_billing-lifecycle-fixtures.ts). Only the Stripe client is faked, at its boundary: `subscriptions.retrieve`
// answers the way Stripe does after a checkout (the subscription with its latest invoice expanded), and anything else throws, so a call
// this change did not mean to make is loud.
//
// What the sandbox measured (2026-12-07, a hosted checkout paid through the page's own API): `invoice.payment_succeeded` is created
// one second BEFORE `customer.subscription.created`, and the created payload carries `latest_invoice` as an id string, not an object.
//
// Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const h = vi.hoisted(() => ({
  retrieve: vi.fn(),
  reportSale: vi.fn(async () => undefined),
  syncGroupQuantity: vi.fn(async () => ({ quantity: 0, charged: false, synced: false })),
  deliver: vi.fn(),
}));
vi.mock("@/server/email-outbox/transport", () => ({ deliver: h.deliver }));
vi.mock("@/lib/revshare", () => ({ reportSale: h.reportSale }));
vi.mock("@/server/usecases/billing-groups", async (io) => ({
  ...(await io<typeof import("@/server/usecases/billing-groups")>()),
  syncGroupQuantity: h.syncGroupQuantity,
}));
vi.mock("@/lib/stripe", async (io) => ({
  ...(await io<typeof import("@/lib/stripe")>()),
  getStripe: () => ({
    subscriptions: {
      retrieve: h.retrieve,
      update: () => {
        throw new Error("activation-event-order.test: subscriptions.update not expected");
      },
    },
    customers: {
      update: () => {
        throw new Error("activation-event-order.test: customers.update not expected");
      },
    },
  }),
}));

import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { cleanUpSponsorOrgs } from "./_money-fixtures";
import { stubOutboxEnv } from "./_invite-mail";
import { runEvent } from "../billing-events";
import { capturedEvent, freshInvoiceId, groupMail, nowSeconds, seedBillingGroup } from "./_billing-lifecycle-fixtures";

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
  h.deliver.mockReset().mockImplementation(async () => ({ ok: true, providerId: `re_blm_${randomUUID()}` }));
  h.retrieve.mockReset().mockRejectedValue(new Error("activation-event-order.test: no Stripe read expected"));
  h.reportSale.mockClear();
  h.syncGroupQuantity.mockClear();
});

/**
 * A new paid subscription, as checkout makes it: the group exists and carries a referral code, but stores no Stripe subscription yet
 * (only customer.subscription.created writes it). The two events are REAL captured payloads, stamped as checkout stamps them; the
 * fake Stripe answers a subscription read with that same subscription and its latest invoice, paid.
 */
async function newPaidSubscription(opts: { invoicePaid?: boolean } = {}) {
  const g = await seedBillingGroup({ status: "active", prefix: "blm" });
  made.orgIds.push(g.orgId);
  made.userIds.push(g.ownerId);
  await sql`update subscriptions set stripe_subscription_id = null, revshare_ref_code = ${`ref_${randomUUID().slice(0, 8)}`} where id = ${g.groupId}`;
  const stamped = { org_id: g.orgId, subscription_id: g.groupId };
  const invoice = capturedEvent("invoice.payment_succeeded.new_paid_monthly", {
    stripeSubId: g.stripeSubId,
    anchor: (o) => o.created,
    at: nowSeconds(),
    edit: (o) => {
      freshInvoiceId(o);
      (o.parent as { subscription_details: { metadata: Record<string, string> } }).subscription_details.metadata = stamped;
    },
  });
  const link = capturedEvent("subscription.updated.resumed", {
    stripeSubId: g.stripeSubId,
    anchor: (o) => o.created,
    at: nowSeconds(),
    edit: (o) => {
      o.metadata = stamped;
      o.status = "active";
      o.trial_end = null;
      o.latest_invoice = (invoice.data.object as { id: string }).id;
    },
  });
  const created = { ...link, type: "customer.subscription.created", data: { object: link.data.object } } as unknown as Stripe.Event;
  const invoiceObject = invoice.data.object as unknown as Stripe.Invoice;
  // Unpaid means status only: the amount stays, so the mail's own `amount_paid > 0` check cannot stand in for the status guard.
  const paidInvoice = opts.invoicePaid === false ? { ...invoiceObject, status: "open" } : invoiceObject;
  h.retrieve.mockReset().mockImplementation(async () => ({ ...(link.data.object as unknown as Stripe.Subscription), latest_invoice: paidInvoice }));
  return { g, invoice, created, invoiceObject };
}

const kinds = async (groupId: string) => (await groupMail(groupId)).map((r) => r.kind);
const leaseOf = async (eventId: string) =>
  (await sql<{ processing_started_at: Date | null; processed_at: Date | null }[]>`select processing_started_at, processed_at from billing_events where id = ${eventId}`)[0]!;

describe.skipIf(!HAS_DB)("the activation email, in either event order", () => {
  it("invoice FIRST: the refused event gives its lease back, `created` queues the one activation at once, and the retry runs seats and the referral once", async () => {
    const { g, invoice, created } = await newPaidSubscription();

    await expect(runEvent(invoice)).rejects.toThrow(/not linked/);
    expect(await kinds(g.groupId), "nothing is mailed before the link").toEqual([]);
    const lease = await leaseOf(invoice.id);
    expect(lease.processed_at, "left unprocessed, so it is retried").toBeNull();
    expect(lease.processing_started_at, "the lease is released: a Stripe retry inside the 10 minutes must run").toBeNull();

    // The link lands seconds later. The activation is queued by it: nobody waits for the retry or the hourly sweep.
    expect(await runEvent(created)).toBe(true);
    expect(await kinds(g.groupId), "queued by the link event itself").toEqual(["plan_activated"]);
    expect(h.reportSale, "the invoice event has not run yet: no referral report").not.toHaveBeenCalled();

    // The retry, immediately (no 10-minute wait): it must run, and must not send a second email.
    expect(await runEvent(invoice)).toBe(true);
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
    expect(h.reportSale, "referral sale reported exactly once").toHaveBeenCalledTimes(1);
    expect(h.syncGroupQuantity, "seats trued up exactly once").toHaveBeenCalledTimes(1);
    // And a redelivery of either does nothing more.
    expect(await runEvent(invoice)).toBe(false);
    expect(await runEvent(created)).toBe(false);
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
  });

  it("created FIRST: one activation, from the link; the invoice event then adds nothing to the mail and runs seats and the referral once", async () => {
    const { g, invoice, created } = await newPaidSubscription();
    expect(await runEvent(created)).toBe(true);
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
    expect(await runEvent(invoice)).toBe(true);
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
    expect(h.reportSale).toHaveBeenCalledTimes(1);
    expect(h.syncGroupQuantity).toHaveBeenCalledTimes(1);
  });

  it("both at once, in many interleavings: always exactly one activation, one referral report and one seat true-up", async () => {
    // Many, not a few: the bad interleaving (the invoice event passes its seat and referral steps BEFORE the link lands and its mail step
    // AFTER it) is a window of a few milliseconds, and six runs hit it about one run in four.
    const ROUNDS = 40;
    let refused = 0;
    let ran = 0;
    for (let i = 0; i < ROUNDS; i++) {
      h.reportSale.mockClear();
      h.syncGroupQuantity.mockClear();
      const { g, invoice, created } = await newPaidSubscription();
      const settled = await Promise.allSettled(i % 2 === 0 ? [runEvent(invoice), runEvent(created)] : [runEvent(created), runEvent(invoice)]);
      const invoiceResult = settled[i % 2 === 0 ? 0 : 1]!;
      if (invoiceResult.status === "rejected") {
        refused++;
        // Stripe's retry (or the sweeper) of the refused invoice: claimable at once.
        expect(await runEvent(invoice)).toBe(true);
      } else if (invoiceResult.value) {
        ran++;
      }
      expect(await kinds(g.groupId), `interleaving ${i}`).toEqual(["plan_activated"]);
      expect(h.reportSale, `interleaving ${i}: referral once`).toHaveBeenCalledTimes(1);
      expect(h.syncGroupQuantity, `interleaving ${i}: seats once`).toHaveBeenCalledTimes(1);
      expect((await leaseOf(invoice.id)).processed_at, `interleaving ${i}: the invoice ends processed`).not.toBeNull();
    }
    // Anti-vacuity: every interleaving was checked, whichever way it fell.
    expect(refused + ran).toBe(ROUNDS);
  }, 120_000);

  it("a paid invoice that is not paid yet (still open) is not mailed by the link: the invoice event owns it", async () => {
    const { g, invoice, created } = await newPaidSubscription({ invoicePaid: false });
    expect(await runEvent(created)).toBe(true);
    expect(await kinds(g.groupId), "nothing paid, nothing mailed").toEqual([]);
    expect(await runEvent(invoice)).toBe(true);
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
  });

  it("a later update of a subscription the group already stores reads nothing from Stripe and mails nothing", async () => {
    const { g, created } = await newPaidSubscription();
    expect(await runEvent(created)).toBe(true);
    h.retrieve.mockClear();
    const update = { ...created, id: `evt_blm_${randomUUID().replace(/-/g, "").slice(0, 20)}`, type: "customer.subscription.updated" } as Stripe.Event;
    expect(await runEvent(update)).toBe(true);
    expect(h.retrieve, "not the link: no read").not.toHaveBeenCalled();
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
  });

  it("a Stripe read that fails after the link is written is not the event's failure: the group stays linked, the event is processed, and the invoice event still sends the one mail", async () => {
    const { g, invoice, created } = await newPaidSubscription();
    h.retrieve.mockReset().mockRejectedValue(new Error("stripe down"));
    expect(await runEvent(created)).toBe(true);
    const [row] = await sql<{ stripe_subscription_id: string | null }[]>`select stripe_subscription_id from subscriptions where id = ${g.groupId}`;
    expect(row!.stripe_subscription_id, "premise: the link was written").toBe(g.stripeSubId);
    expect((await leaseOf(created.id)).processed_at).not.toBeNull();
    expect(await kinds(g.groupId)).toEqual([]);
    expect(await runEvent(invoice)).toBe(true);
    expect(await kinds(g.groupId)).toEqual(["plan_activated"]);
  });

  it("only the refusal that WAITS for a link gives its lease back: any other failure keeps it (the claim is what stops a duplicate delivery running a half-done handler)", async () => {
    const { g, invoice } = await newPaidSubscription();
    // A different failure inside the same handler: the group is linked, and the referral report (the step before the mail) fails.
    await sql`update subscriptions set stripe_subscription_id = ${g.stripeSubId} where id = ${g.groupId}`;
    const boom = new Error("some other failure");
    h.reportSale.mockRejectedValueOnce(boom);
    await expect(runEvent(invoice)).rejects.toThrow("some other failure");
    const lease = await leaseOf(invoice.id);
    expect(lease.processed_at).toBeNull();
    expect(lease.processing_started_at, "an ordinary failure keeps its lease").not.toBeNull();
    expect(await runEvent(invoice), "inside the lease a duplicate delivery is answered without running").toBe(false);
  });
});
