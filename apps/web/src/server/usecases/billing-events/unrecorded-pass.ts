import "server-only";
// Stripe event processing: the money of an Event Pass that went back BEFORE its purchase was recorded (see ./index.ts).
//
// The refund can overtake the purchase event, or that event is parked. Nothing here knows the payment then, and the pass would come to life when
// the purchase is recorded at last. The charge does not say what it was for; its Checkout Session does, so Stripe is asked, and the payment
// remembered (`reversed_payments`).
import type Stripe from "stripe";
import { passKeyForSession, revokePassOf } from "@/lib/billing";
import { sql } from "@/lib/db";
import { getStripe } from "@/lib/stripe";

/**
 * The LAST step of a full refund and of a lost dispute, after every product has had its turn: asked only about a payment none of them knows, so
 * what they wrote for theirs is committed and never depends on this call. When Stripe cannot answer, the event fails and runs again later: an
 * unanswered question would let the purchase bring back a pass that was refunded.
 */
export async function rememberUnrecordedPassReversal(event: Stripe.Event, paid: { intent: string | null; description?: string | null }): Promise<void> {
  if (!paid.intent || !process.env.STRIPE_SECRET_KEY) return;
  if (event.account) return; // a connected account's own charge: passes are sold on the platform account only
  if (isSubscriptionCharge(paid.description)) return;
  if (await paymentIsKnown(paid.intent)) return;
  if (await paymentBoughtAPass(paid.intent)) await revokePassOf(paid.intent);
}

/** What Stripe writes on the charge of a subscription's invoice ("Subscription creation", "Subscription update"): no pass has it, so no question to ask. */
export function isSubscriptionCharge(description: string | null | undefined): boolean {
  return !!description?.startsWith("Subscription ");
}

/**
 * Did this payment buy an Event Pass: does Stripe hold a Checkout Session that carries a pass's `pass_key` and was paid by it? The one test of
 * "this charge is a pass's", for every reader of a charge that does not say what it was for: the reversal above, and a dispute whose charge sits
 * on a billing group's own Stripe customer (disputes.ts), where the customer alone cannot tell a pass from the group's subscription.
 *
 * Stripe is the only authority, so when it cannot answer this throws: the caller's event fails and runs again later. False without a Stripe key
 * (nothing to ask).
 */
export async function paymentBoughtAPass(intent: string): Promise<boolean> {
  if (!process.env.STRIPE_SECRET_KEY) return false;
  const { data } = await getStripe().checkout.sessions.list({ payment_intent: intent, limit: 1 });
  return data.some((session) => passKeyForSession(session) !== null);
}

/** Does a row of any product name this payment: an entry fee, a sponsor's payment, or a credit pack of either kind? A pass that is recorded here has
 *  been taken back by its own handler by now, so its payment is among the remembered ones. */
async function paymentIsKnown(intent: string): Promise<boolean> {
  const [row] = await sql<{ known: boolean }[]>`
    select exists (select 1 from registration_groups where payment_intent_id = ${intent})
        or exists (select 1 from registrations where payment_intent_id = ${intent})
        or exists (select 1 from sponsor_orders where payment_intent_id = ${intent})
        or exists (select 1 from ai_credit_ledger where source = 'pack_purchase' and ref = ${intent})
        or exists (select 1 from org_stream_credits where stripe_payment_intent_id = ${intent})
        or exists (select 1 from reversed_payments where stripe_payment_intent = ${intent}) as known`;
  return row!.known;
}
