import "server-only";
// Stripe event processing: invoice.payment_failed / payment_succeeded / payment_action_required and the renewal true-up (see ./index.ts).
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { invalidateGroupEntitlements } from "@/lib/entitlements";
import { syncGroupQuantity } from "@/server/usecases/billing-groups";
import { getStripe } from "@/lib/stripe";
import { isOrgAddonItem } from "@/lib/org-addons";
import { isPlanLine, isProrationLine, type InvoiceLine } from "@/lib/subscription-items";
import { recordPlacesPaid } from "@/server/usecases/extra-orgs";
import { captureServer } from "@/lib/posthog-server";
import { EVENTS } from "@/lib/analytics-events";
import { reportSale } from "@/lib/revshare";
import { ownerDistinctId, primaryOrgForGroup } from "./group-resolution";
import { queuePaidInvoiceMail, queueRenewalActionRequiredMail, queueRenewalFailedMail, queueRenewalUpcomingMail } from "./lifecycle-mail";

/** In Stripe v22 the subscription ref moved to invoice.parent.subscription_details.subscription */
export function invoiceSubId(invoice: Stripe.Invoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription;
  if (!sub) return null;
  return typeof sub === "string" ? sub : sub.id;
}

export async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  const subId = invoiceSubId(invoice);
  if (!subId) return;
  const [row] = await sql<{ id: string; grace_ends_at: Date }[]>`
    update subscriptions
    set status = 'past_due', updated_at = now(),
        -- Grace anchor: only the FIRST failure starts the 14-day clock;
        -- every dunning retry lands here again and must not re-arm it.
        status_changed_at = case when status is distinct from 'past_due'
                                 then now() else status_changed_at end
    where stripe_subscription_id = ${subId}
    -- When that grace ends, by the resolver's own rule (lib/entitlements.ts and
    -- org_has_feature: past_due collapses to community once
    -- coalesce(status_changed_at, updated_at) <= now() - interval '14 days'),
    -- for the dunning mail to name.
    returning id, coalesce(status_changed_at, updated_at) + interval '14 days' as grace_ends_at`;
  if (row) {
    // past_due starts the 14-day grace the resolver reads, so it is a plan
    // change in all but name — drop the whole group's cached entitlements.
    await invalidateGroupEntitlements(row.id);
    // One event per failed invoice, attributed to the group's primary org
    // (there is one payer and one invoice, however many orgs share it).
    const orgId = await primaryOrgForGroup(row.id);
    if (orgId) {
      await captureServer({
        event: EVENTS.PAYMENT_FAILED,
        distinctId: await ownerDistinctId(orgId),
        orgId,
      });
    }
    // The dunning notice (billing lifecycle mails, 2026-11-15): one per declined renewal invoice.
    await queueRenewalFailedMail(invoice, row.id, row.grace_ends_at);
  }
}

export async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
  const subId = invoiceSubId(invoice);
  if (!subId) return;
  // FIRST, because it is the one step that refuses an invoice whose subscription is not linked yet (BillingGroupNotLinkedError: a new
  // subscription's first invoice can outrun the event that links it, sandbox 2026-12-07). Every step below finds its group by that link
  // and does NOTHING without one, silently: with the refusal last, an event that ran them unlinked could see the link land before the
  // refusal was asked, and finish having skipped the dunning recovery, the seat true-up and the referral report, never to run again.
  // Refused first, the retry runs all of them. The activation mail for a subscription's first payment, or the renewal receipt (billing
  // lifecycle mails, 2026-11-15).
  await queuePaidInvoiceMail(invoice, subId);
  // Not a trialing mirror (its own events move it), and not a CANCELLED one: a retry that succeeds after a cancel NOW inside the retry
  // window must not revive a deleted subscription — a revived 'active' would also block the payer's next checkout (review round 2 m-b).
  const [row] = await sql<{ id: string }[]>`
    update subscriptions set status = 'active', updated_at = now()
    where stripe_subscription_id = ${subId} and status not in ('trialing', 'canceled')
    returning id`;
  // Leaving dunning restores the plan for every org in the group.
  if (row) await invalidateGroupEntitlements(row.id);
  await trueUpQuantityPaid(invoice, subId);
  await reportRevshareSale(invoice, subId);
}

/**
 * Revshare: report each paid subscription charge against the ref_code frozen on
 * the paying GROUP (subscriptions.revshare_ref_code, stamped once at the user's
 * first org). Frozen on the payer rather than looked up from member orgs, so an
 * org attach/detach never changes or drops who is owed the renewals.
 *
 * Scope is the first charge and renewals only (billing_reason subscription_create
 * / subscription_cycle) — a proration or add-on invoice (subscription_update,
 * manual) is deliberately not reported. The amount EXCLUDES tax: automatic tax is
 * on, so amount_paid carries VAT/GST and would overpay commission. The invoice id
 * is the transaction id — unique per charge, and a replayed webhook is ignored by
 * Revshare. Best-effort, and a no-op while the master switch is off — reportSale owns both
 * (one authority; a second copy of the switch here would shadow its tests).
 */
const REVSHARE_BILLING_REASONS = new Set(["subscription_create", "subscription_cycle"]);

async function reportRevshareSale(invoice: Stripe.Invoice, subId: string): Promise<void> {
  if (!invoice.billing_reason || !REVSHARE_BILLING_REASONS.has(invoice.billing_reason)) return;
  const customerId =
    typeof invoice.customer === "string" ? invoice.customer : invoice.customer?.id;
  if (!customerId || !invoice.id) return;
  const [row] = await sql<{ revshare_ref_code: string | null }[]>`
    select revshare_ref_code from subscriptions where stripe_subscription_id = ${subId}`;
  if (!row?.revshare_ref_code) return;
  const paid = invoice.amount_paid ?? 0;
  // Never report more than was paid; fall back to the paid amount when Stripe
  // gives no pre-tax total.
  const exTax = invoice.total_excluding_tax;
  await reportSale({
    refCode: row.revshare_ref_code,
    transactionId: invoice.id,
    amountCents: typeof exTax === "number" ? Math.min(paid, exTax) : paid,
    currency: invoice.currency,
    customerId,
  });
}

/**
 * `invoice.upcoming` (billing lifecycle mails, 2026-11-15): Stripe's notice ahead of a renewal, sent by the dashboard's "upcoming renewal
 * events" lead time. The payload is a PREVIEW invoice — no `id` — so nothing here may key on one. Mail only (the annual renewal notice);
 * nothing is mirrored.
 */
export async function handleInvoiceUpcoming(invoice: Stripe.Invoice): Promise<void> {
  const subId = invoiceSubId(invoice);
  if (!subId) return;
  await queueRenewalUpcomingMail(invoice, subId);
}

/**
 * `invoice.payment_action_required` (billing lifecycle mails, 2026-11-16): the payer's bank wants the payment confirmed (3-D Secure).
 * Mail only (the request to confirm): Stripe sends `invoice.payment_failed` for the same invoice in the same second, and that handler
 * is the one that moves the mirror to past_due.
 */
export async function handleInvoicePaymentActionRequired(invoice: Stripe.Invoice): Promise<void> {
  const subId = invoiceSubId(invoice);
  if (!subId) return;
  await queueRenewalActionRequiredMail(invoice, subId);
}

/**
 * Seats this invoice was actually cut for, read off the PLAN line.
 *
 * The subscription item can have moved on by the time we handle the event —
 * `sweepStuckEvents` replays ten minutes late by design, and a detach in between
 * lowers it — so the invoice line is the only truthful record of what the period
 * was billed at.
 *
 * The plan line, never `lines.data[0]`: a group with an
 * extra-organisation rider carries two subscription lines in no promised order,
 * and line 0 recorded the rider's quantity as the plan's paid seats whenever it
 * came first. `isPlanLine` is `planItem`'s identity applied to a line.
 *
 * null when no single line is the plan's (none, or two that both could be), or
 * when it carries no positive quantity. The caller then keeps the item's own
 * quantity and says so, rather than record a guess or a 0.
 *
 * @internal — exported for tests; the only production caller is trueUpQuantityPaid.
 */
export function invoicedSeats(invoice: Stripe.Invoice): number | null {
  const lines = (invoice.lines?.data ?? []) as InvoiceLine[];
  const plan = lines.filter(isPlanLine);
  if (plan.length !== 1) return null;
  const q = plan[0].quantity;
  return typeof q === "number" && Number.isInteger(q) && q > 0 ? q : null;
}

/**
 * Renewal: the one moment `quantity_paid` may come back DOWN.
 *
 * "A removed org frees a paid slot you can reuse at no charge until the period
 * ends" only keeps its promise if the paid-for count is eventually released, and
 * only a renewal may release it: Stripe has just cut an invoice from the
 * subscription item, so last period's slots are spent and what the item holds is
 * by definition what has now been paid for.
 *
 * Gated on `billing_reason`, not merely on "an invoice was paid". A mid-period
 * PRORATION invoice is also `invoice.payment_succeeded`, and lowering
 * quantity_paid on one would confiscate a slot the customer has this second
 * paid for: attach (3 seats charged), detach (2 orgs, 1 slot still owed to
 * them), any other prorated change → the freed slot silently disappears.
 * `subscription_create` is included because that first invoice IS the count the
 * checkout bought, and nothing else records it.
 */
async function trueUpQuantityPaid(invoice: Stripe.Invoice, subId: string): Promise<void> {
  const reason = invoice.billing_reason;
  if (reason !== "subscription_cycle" && reason !== "subscription_create") return;
  const [row] = await sql<{ id: string }[]>`
    select id from subscriptions where stripe_subscription_id = ${subId}`;
  if (!row) return;
  // The whole true-up, including the quantity_paid write, is syncGroupQuantity's
  // job under its lock. This must NOT set quantity_paid = count(*) itself: doing
  // that and then failing the Stripe call left the item wrong while the ledger
  // said it agreed, which is exactly the predicate reconcileGroupQuantities
  // selects on — so the drift became permanently invisible and every later
  // renewal re-billed the wrong seat count and re-armed the equality.
  //
  // `renewal: true` is what allows quantity_paid to come DOWN here: the cycle
  // invoice has just been cut from the item, so last period's paid-for slots are
  // spent. Best-effort — a webhook must still ACK — and a failure now leaves the
  // two disagreeing, which is what keeps the sweep able to see it.
  const invoiced = invoicedSeats(invoice);
  // No single plan line: syncGroupQuantity falls back to what the item held
  // before it touched it. Logged, because the paid mark then rests on the item
  // rather than on the invoice.
  if (invoiced === null)
    log.warn(
      { subscriptionId: row.id, invoiceId: invoice.id },
      "billing: renewal invoice has no single plan line — keeping the item's quantity",
    );
  try {
    await syncGroupQuantity(row.id, { renewal: true, invoicedQuantity: invoiced ?? undefined });
  } catch (err) {
    log.error({ subscriptionId: row.id, err }, "billing: renewal quantity sync failed for group");
  }
  if (reason === "subscription_cycle") await recordRenewalPlacesPaid(invoice, row.id, subId);
}

/**
 * Renewal: the extra-organisation places' paid mark starts again for the new period.
 *
 * `subscriptions.extra_org_places_paid` is how many rider places a period has been charged for, stamped with that period
 * (`extra_org_places_paid_period_start`); a staff raise up to it is free, and a mark from another period counts as 0
 * (`placesPaidThisPeriod`). The cycle invoice billed the new period for the rider places it was cut with, and its LINES are the record
 * of that, not the subscription: a lowering made between the invoice's cut and this webhook must not shrink what the period paid for,
 * and a raise made in that window (already recorded against the new period) must not be lowered by it (`recordPlacesPaid` keeps the
 * greater within one period, and never writes an older period over a newer one).
 *
 * A rider line is a non-proration subscription-item line whose price reads as the rider (its lookup key), or, when a line cannot say
 * (a drift replacement leaves the price keyless; a payload with no price), whose item is a rider on the subscription now: the
 * subscription is read only then, and only to name the items. No rider line records 0 places for the period.
 *
 * Best-effort, like the true-up above: a webhook must still ACK. A failure leaves the mark on the old period, which counts as 0, so a
 * raise in the new period is charged rather than given free; logged.
 */
async function recordRenewalPlacesPaid(invoice: Stripe.Invoice, groupId: string, stripeSubId: string): Promise<void> {
  try {
    const lines = ((invoice.lines?.data ?? []) as InvoiceLine[]).filter(
      (l) => l.parent?.type === "subscription_item_details" && !isProrationLine(l),
    );
    let riderItems = new Set<string>();
    if (lines.some((l) => !l.price?.lookup_key)) {
      const live = await getStripe().subscriptions.retrieve(stripeSubId);
      riderItems = new Set(live.items.data.filter((it) => isOrgAddonItem(it)).map((it) => it.id));
    }
    const riders = lines.filter(
      (l) =>
        isOrgAddonItem({ price: l.price ?? undefined, metadata: {} } as Stripe.SubscriptionItem) ||
        riderItems.has(l.parent?.subscription_item_details?.subscription_item ?? ""),
    );
    const periodStart = (riders[0] ?? lines.find((l) => isPlanLine(l)))?.period?.start ?? null;
    // Stripe sends every subscription-item line with its period; without one there is no period to record against, and the old mark
    // (another period's) counts as 0, so nothing is given free.
    if (periodStart === null) {
      log.error({ subscriptionId: groupId, invoiceId: invoice.id }, "billing: renewal invoice names no period — extra places paid not recorded");
      return;
    }
    const places = riders.reduce((n, l) => n + (l.quantity ?? 0), 0);
    await recordPlacesPaid(sql, { subscriptionId: groupId, places, periodStart });
  } catch (err) {
    log.error({ subscriptionId: groupId, err }, "billing: renewal could not record the extra organisation places paid for");
  }
}
