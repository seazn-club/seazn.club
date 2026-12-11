import "server-only";
// Stripe event processing: does a charge on a billing group's customer belong to the group's SUBSCRIPTION (see ./index.ts).
//
// A group's payer buys a pass, an AI credit pack and a Seazn credit pack on the group's own Stripe customer, the customer its subscription
// is charged on too, so the customer alone cannot say what a charge was for. One rule decides it, for every product, present and future: the
// subscription's arm of a dispute acts only on a charge that belongs to the subscription.
import { getStripe } from "@/lib/stripe";
import { invoiceSubId } from "./invoices";

/** What Stripe writes on the charge of a subscription's invoice ("Subscription creation", "Subscription update"): no one-off purchase has it. */
export function isSubscriptionCharge(description: string | null | undefined): boolean {
  return !!description?.startsWith("Subscription ");
}

/**
 * Does this payment belong to a subscription: did it pay an invoice that a subscription billed? Stripe says so on the charge's description
 * ("Subscription ..."), and where it does not, in the payment's invoice (invoicePayments.list is Stripe's own payment -> invoice index, the
 * one `getPassPurchases` reads) and that invoice's subscription. A one-off Checkout payment has an invoice of its own that no subscription
 * billed, or none.
 *
 * Stripe is the only authority, so when it cannot answer this throws: the caller's event fails and runs again later, and a plan is never
 * cancelled on a guess. True without a Stripe key (nothing to ask): the customer decides, as it did before this question was asked.
 */
export async function paymentBelongsToSubscription(intent: string, description: string | null | undefined): Promise<boolean> {
  if (isSubscriptionCharge(description)) return true;
  if (!process.env.STRIPE_SECRET_KEY) return true;
  const { data } = await getStripe().invoicePayments.list({
    payment: { type: "payment_intent", payment_intent: intent },
    limit: 1,
    expand: ["data.invoice"],
  });
  const invoice = data[0]?.invoice;
  if (!invoice) return false; // paid no invoice: not a subscription's
  // The expand is what turns the id into an invoice; an id here means it did not, and "no subscription on it" would be a guess.
  if (typeof invoice === "string") throw new Error(`invoice payment of ${intent} came back without its invoice expanded`);
  return !invoice.deleted && invoiceSubId(invoice) !== null;
}
