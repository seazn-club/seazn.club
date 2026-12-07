import "server-only";
// Stripe event processing: what follows a subscription's write to its billing group (see ./index.ts).
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { log } from "@/server/logger";
import { healSubscriptionDefault } from "../billing-cards";
import { queuePaidInvoiceMail } from "./lifecycle-mail";

/**
 * The subscription has just been written to its group (`handleSubscriptionChanged`, after its own writes). `asksForFirstInvoice` is
 * true for the write that is the link (the group stored a different Stripe subscription, or none, before it) and for every
 * `customer.subscription.created` event, whoever wrote the link.
 *
 * Stripe does not order its events. A new paid subscription's first invoice (`invoice.payment_succeeded`) was created a second
 * BEFORE `customer.subscription.created` in the sandbox (2026-12-07), and the link is written by that event or by the return page
 * (reconcile-on-return), so the invoice event can be refused for want of it (BillingGroupNotLinkedError) and retried much later. The
 * link therefore reads the subscription's latest invoice itself, and if it is paid, queues the activation (or the receipt) at once.
 * It does not matter who wrote the link: a `created` event always asks, because the return page may have written it first, and the
 * mail's once-key is the invoice id, so the invoice event, whenever it runs, adds no second one. Seats and the referral report stay
 * with that event alone, which runs them exactly once, after the link, however many times it is delivered.
 *
 * The read is Stripe's, not the payload's: the payload carries the invoice as an id, and an old or replayed event must not decide
 * what was paid. Best-effort: the link is already committed and the invoice event still owns the mail, so a failure here is logged
 * and the event is acknowledged.
 */
export async function settleSubscriptionLink(stripeSub: Stripe.Subscription, asksForFirstInvoice: boolean): Promise<void> {
  if (!asksForFirstInvoice) return;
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

/**
 * A subscription Checkout made carries its own default card, and Stripe charges that before the customer's default, which is the one
 * the billing page writes. Moves it to the customer and clears it (the card charged does not change), so the customer default is the
 * only authority from the first event on.
 *
 * The payload only says whether there is anything to look at; `healSubscriptionDefault` reads the subscription FRESH before it writes,
 * so a replayed or late event cannot put a card back that the person has since replaced. Best-effort: the page reads the card really
 * charged until this has run, and the next event or page visit runs it again.
 */
export async function settleSubscriptionDefaultCard(stripeSub: Stripe.Subscription): Promise<void> {
  if (!stripeSub.default_payment_method) return;
  const customerId = typeof stripeSub.customer === "string" ? stripeSub.customer : stripeSub.customer.id;
  try {
    await healSubscriptionDefault(getStripe(), { customerId, subscriptionId: stripeSub.id });
  } catch (err) {
    log.error({ stripeSubscriptionId: stripeSub.id, err }, "billing: could not move the subscription's own default card to the customer");
  }
}
