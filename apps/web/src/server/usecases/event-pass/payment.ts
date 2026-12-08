import "server-only";
// The payment behind a pass, and whether its money went back (`reversed_payments`). A purchase event can be delivered, or replayed by staff, long
// after the refund, and the buyer's return page can be opened again at any time: both ask here before they write a pass.
import type { Tx } from "@/lib/db";

/** One payment's purchase and its reversal, one after the other. Without it a purchase that looks before the reversal commits and a reversal that
 *  looks before the purchase commits each find nothing, and the refunded pass lives. */
async function lockPayment(tx: Tx, paymentIntent: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"pass-payment:" + paymentIntent}))`;
}

/** Has this payment been given back in full? Holds the payment until the caller's transaction ends, so the answer is still true when it commits. */
export async function paymentReversed(tx: Tx, paymentIntent: string): Promise<boolean> {
  await lockPayment(tx, paymentIntent);
  return (await tx`select 1 from reversed_payments where stripe_payment_intent = ${paymentIntent}`).length > 0;
}

/** Remember that this payment was given back in full. For good: a refund is not undone, and a new purchase is a new payment. */
export async function rememberReversal(tx: Tx, paymentIntent: string): Promise<void> {
  await lockPayment(tx, paymentIntent);
  await tx`insert into reversed_payments (stripe_payment_intent) values (${paymentIntent}) on conflict do nothing`;
}
