import "server-only";
// Stripe event processing: what follows a subscription's write to its billing group (see ./index.ts).
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { log } from "@/server/logger";
import { queuePaidInvoiceMail } from "./lifecycle-mail";

/**
 * The subscription has just been written to its group (`handleSubscriptionChanged`, after its own writes). `linkedNow` is whether
 * THIS write is the link: the group stored a different Stripe subscription (or none) before it.
 *
 * Stripe does not order its events. A new paid subscription's first invoice (`invoice.payment_succeeded`) was created a second
 * BEFORE `customer.subscription.created` in the sandbox (2026-12-07), and that event is the only one that writes the link, so the
 * invoice event can be refused for want of it (BillingGroupNotLinkedError) and retried much later. The link therefore reads the
 * subscription's latest invoice itself, and if it is paid, queues the activation (or the receipt) at once. The mail's once-key is
 * the invoice id, so the invoice event, whenever it runs, adds no second one; and seats and the referral report stay with that event
 * alone, which runs them exactly once, after the link, however many times it is delivered.
 *
 * The read is Stripe's, not the payload's: the payload carries the invoice as an id, and an old or replayed event must not decide
 * what was paid. Best-effort: the link is already committed and the invoice event still owns the mail, so a failure here is logged
 * and the event is acknowledged.
 */
export async function settleSubscriptionLink(stripeSub: Stripe.Subscription, linkedNow: boolean): Promise<void> {
  if (!linkedNow) return;
  let fresh: Stripe.Subscription;
  try {
    fresh = await getStripe().subscriptions.retrieve(stripeSub.id, { expand: ["latest_invoice"] });
  } catch (err) {
    log.error({ stripeSubscriptionId: stripeSub.id, err }, "billing: could not read the new subscription's latest invoice — the invoice event sends the mail");
    return;
  }
  const invoice = fresh.latest_invoice;
  if (typeof invoice !== "object" || invoice === null || invoice.status !== "paid") return;
  try {
    await queuePaidInvoiceMail(invoice, fresh.id);
  } catch (err) {
    log.error({ stripeSubscriptionId: stripeSub.id, invoiceId: invoice.id, err }, "billing: could not queue the activation mail from the link — the invoice event sends it");
  }
}
