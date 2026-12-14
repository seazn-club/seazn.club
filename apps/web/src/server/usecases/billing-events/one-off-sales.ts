import "server-only";
// Stripe event processing: affiliate (Revshare) reporting for the one-off products (see ./index.ts).
//
// Owner decision (2026-12-14): affiliates are paid on the Event Pass, the Seazn credit packs and the AI credit packs, at the amount
// actually paid. Pro is NOT here: it is reported per invoice (invoices.ts), and a second report from its checkout session would pay
// the affiliate twice for the first month. Registration entry fees (`registration_group`) and entrant-cap packs (`size_pack`) are
// not products an affiliate refers, so they are never reported.
//
// No refund clawback (orchestrator ruling, 2026-12-14): Pro has none either, so a refunded one-off sale behaves like a refunded Pro
// invoice; staff reject the transaction in the Revshare dashboard.
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { passKeyForSession } from "@/lib/billing";
import { reportSale } from "@/lib/revshare";
import { checkoutGroupId } from "./group-resolution";

export type OneOffSaleKind = "event_pass" | "stream_credits" | "credit_pack";

/**
 * Which one-off product a PAID payment-mode session bought, or null when it is not one affiliates are paid on.
 *
 * `payment_status === "paid"` is the gate, and deliberately narrower than the grant limbs' "settled": a 100%-off code completes as
 * `no_payment_required` with nothing collected, and a delayed method completes `unpaid` (its paid outcome arrives on
 * `checkout.session.async_payment_succeeded`, which dispatch routes here only for `stream_credits`).
 *
 * The product is told the way the grant limbs in ./checkout.ts tell it, so the two cannot drift: `kind` for the two packs, and
 * `passKeyForSession` (the one authority for "is this a pass session") for the pass. A `kind` that is not ours is refused before
 * the pass test, so a stray `pass_key` on a size-pack or registration session never makes it a pass.
 */
export function oneOffSaleKind(session: Stripe.Checkout.Session): OneOffSaleKind | null {
  if (session.mode !== "payment" || session.payment_status !== "paid") return null;
  const kind = session.metadata?.kind;
  if (kind === "stream_credits" || kind === "credit_pack") return kind;
  if (kind === "registration_group" || kind === "size_pack") return null;
  return passKeyForSession(session) ? "event_pass" : null;
}

/**
 * What the affiliate is owed on: the amount PAID (`amount_total`, already after any discount) less tax, in the minor unit. Never
 * above `amount_total` (a negative tax figure must not lift it) and never below zero (tax larger than the total reports nothing).
 * A zero comes back as 0 and `reportSale` drops it: it owns the zero-amount rule, so it is not repeated here.
 */
export function oneOffSaleAmountCents(session: Stripe.Checkout.Session): number {
  const total = session.amount_total ?? 0;
  const tax = session.total_details?.amount_tax ?? 0;
  return Math.max(0, Math.min(total, total - tax));
}

/**
 * Report one paid one-off session to Revshare. Called from `handleCheckoutCompleted`, once per product limb, AFTER that limb has
 * fulfilled the purchase: a Pass payment the pass limb refuses or sends back (a duplicate, an already-refunded payment, an unknown
 * competition, a mint-guard price mismatch) is not a sale, so the report is never reached for it, and a grant never waits behind the
 * Revshare call (up to its 5 s timeout). The no-clawback ruling covers only LATER refunds.
 *
 * It NEVER throws: a lookup error or an affiliate outage is logged here, so it cannot fail the webhook or undo the grant before it.
 * `orgId` is the enclosing gate's `session.metadata.org_id`, the same immutable value the limbs grant to.
 *
 * - The code is the PAYING group's frozen `subscriptions.revshare_ref_code`, the same one Pro reports under. The group is the
 *   session's stamped group, else the buying org's current one (`checkoutGroupId`); none of the three one-off builders stamps one.
 * - The transaction id is the Checkout Session id: unique per sale and carried by every delivery of it. A redelivery of one event is
 *   stopped by runEvent's claim, but not always: a claim whose lease is older than ten minutes is re-run, and a limb that throws
 *   leaves the event to be re-run, so this can be met again for one session. The floor is Revshare's dedupe on `transaction_id`.
 * - The customer is the session's, else the group's stored Stripe customer, else the group id: always stable per payer.
 * - `reportSale` owns the master switch, the missing key and the zero amount.
 */
export async function reportOneOffSale(orgId: string, session: Stripe.Checkout.Session): Promise<void> {
  try {
    if (!oneOffSaleKind(session)) return;
    // An unknown currency cannot be reported.
    if (!session.currency) return;
    const groupId = await checkoutGroupId(session, orgId);
    // No group (an org with none) matches no row, so it falls out at the next line with the rest.
    const [group] = await sql<{ id: string; revshare_ref_code: string | null; stripe_customer_id: string | null }[]>`
      select id, revshare_ref_code, stripe_customer_id from subscriptions where id = ${groupId}`;
    if (!group?.revshare_ref_code) return;
    const sessionCustomer = typeof session.customer === "string" ? session.customer : session.customer?.id;
    await reportSale({
      refCode: group.revshare_ref_code,
      transactionId: session.id,
      amountCents: oneOffSaleAmountCents(session),
      currency: session.currency,
      customerId: sessionCustomer || group.stripe_customer_id || group.id,
    });
  } catch (err) {
    log.error({ err, sessionId: session.id }, "revshare: one-off sale report failed");
  }
}
