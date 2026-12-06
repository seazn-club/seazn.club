import type Stripe from "stripe";
import { isSeatAddonItem } from "@/lib/seat-addons";
import { isOrgAddonItem } from "@/lib/org-addons";
import { HttpError } from "@/lib/errors";

/**
 * The PLAN item on a group's Stripe subscription.
 *
 * `items.data[0]` used to be an acceptable shorthand for this and is not any
 * more (#329). A group with an extra-organisation rider carries two items,
 * Stripe does not promise which comes first, and the two report DIFFERENT
 * `current_period_end` values — measured at 2027-07-27 (annual plan) against
 * 2026-08-27 (monthly rider) on one live test-mode subscription. Persisting
 * the wrong one dates an annual group eleven months early.
 *
 * Identified by ELIMINATION, because that is the direction that stays correct
 * as add-on families are added: every add-on family carries a metadata marker
 * (`target_org_id` + `members.max` for seats, `feature_key` for org riders) and
 * the plan item carries neither. A new add-on family that forgets to teach its
 * predicate here shows up as a plan item — loudly wrong at the first period
 * end — rather than as a silently mis-picked one.
 *
 * Returns null rather than falling back to `data[0]`. A subscription with no
 * identifiable plan item is a state we do not understand, and guessing there
 * is how the wrong period end got written in the first place — callers decide
 * whether that is a 500 or a skip, visibly.
 */
export function planItem(sub: Stripe.Subscription): Stripe.SubscriptionItem | null {
  for (const item of sub.items?.data ?? []) {
    if (isSeatAddonItem(item)) continue;
    if (isOrgAddonItem(item)) continue;
    return item;
  }
  return null;
}

/** How often a bill renews, in Stripe's own words (`price.recurring.interval`).
 *  Only the two cycles anything here is sold on. */
export type BillingCadence = "month" | "year";

/**
 * The cadence an item bills on — for the PLAN item, the group's billing cycle.
 *
 * The extra-organisation rider bills on the same cycle as the plan it rides,
 * so this is what picks the rider's price. Read off the
 * item's own price, which Stripe sends on every subscription item; the database
 * does not record a group's interval.
 *
 * Throws a 500 for anything that is not one month or one year — a daily,
 * weekly or every-three-months price, a one-time price, or an item whose price
 * never arrived. No rider is sold on such a bill, and guessing a cadence for it
 * would put the wrong price on a paying customer.
 */
export function itemCadence(item: Stripe.SubscriptionItem): BillingCadence {
  const recurring = item.price?.recurring;
  const interval = recurring?.interval;
  if ((interval === "month" || interval === "year") && (recurring?.interval_count ?? 1) === 1) {
    return interval;
  }
  throw new HttpError(500, "Plan item has no month/year interval.");
}

/** The Stripe parameters a RAISE sends: the update that bills more (a plan
 *  item's quantity going up, a rider moving onto a dearer price). */
export type RaiseParams =
  | { proration_behavior: "always_invoice"; payment_behavior: "error_if_incomplete" }
  | { proration_behavior: "create_prorations" };

/**
 * How a raise is billed on a bill of this cadence.
 *
 *  - YEARLY: `always_invoice` invoices the prorated rest of the year and
 *    charges it at once, instead of leaving it for a renewal up to twelve
 *    months away. `error_if_incomplete` makes Stripe REJECT the update when
 *    that payment cannot be collected (a decline, or a card that needs 3-D
 *    Secure), so nothing is applied and the caller can refuse and undo
 *    (`isPaymentDecline`).
 *  - MONTHLY: `create_prorations` books the raise onto the next invoice, at
 *    most a month away. Nothing is charged at the click, so there is no
 *    payment to fail.
 *
 * A lowering is never a raise: it stays `proration_behavior: "none"` at every
 * call site.
 */
export function raiseParams(cadence: BillingCadence): RaiseParams {
  return cadence === "year"
    ? { proration_behavior: "always_invoice", payment_behavior: "error_if_incomplete" }
    : { proration_behavior: "create_prorations" };
}

/** The `code` a refused-and-undone yearly raise carries to the client, which
 *  shows its own translated sentence for it (`billing.cardDeclined`). */
export const CARD_DECLINED = "card_declined";

/** The refusal a declined raise becomes. 409, not 402: the request was fine
 *  and nothing about the plan is gated — the payer's card is what failed. */
export function cardDeclinedError(): HttpError {
  return new HttpError(
    409,
    "Your card was declined. Update your payment method and try again.",
    CARD_DECLINED,
  );
}

/** Stripe's codes for a payment it could not collect. Each is in the SDK's own
 *  error-code list (node_modules/stripe/esm/resources/*.d.ts);
 *  `invoice_payment_intent_requires_action` is the one an invoice payment that
 *  needs 3-D Secure carries (billing-manage.ts retryOpenInvoice reads the same
 *  code). */
const DECLINE_CODES: ReadonlySet<string> = new Set([
  "card_declined",
  "authentication_required",
  "insufficient_funds",
  "expired_card",
  "invoice_payment_intent_requires_action",
]);

type StripeErrorFields = {
  type: string;
  code?: unknown;
  decline_code?: unknown;
  payment_intent?: { status?: unknown } | null;
};

/** A Stripe SDK error, read by shape (its `type` is the class name, e.g.
 *  `StripeCardError`) so this module needs no Stripe runtime import. */
function stripeErrorFields(err: unknown): StripeErrorFields | null {
  if (typeof err !== "object" || err === null) return null;
  const type = (err as { type?: unknown }).type;
  return typeof type === "string" && type.startsWith("Stripe") ? (err as StripeErrorFields) : null;
}

/**
 * Did Stripe refuse a raise because the PAYMENT could not be collected?
 *
 * Under `error_if_incomplete` (see `raiseParams`) a payment Stripe cannot
 * collect rejects the whole update. That is a decline to show the payer, not a
 * Stripe outage: a card error (HTTP 402, the SDK's `StripeCardError`), a
 * decline code on any Stripe error, or a payment intent left needing action or
 * a new payment method (3-D Secure, Review Focus 3). Anything else — a Stripe
 * 5xx, a missing resource, an error that is not Stripe's at all — is false.
 */
export function isPaymentDecline(err: unknown): boolean {
  const e = stripeErrorFields(err);
  if (!e) return false;
  if (e.type === "StripeCardError") return true;
  if (typeof e.code === "string" && DECLINE_CODES.has(e.code)) return true;
  if (isAuthenticationRequired(err)) return true;
  return e.payment_intent?.status === "requires_payment_method";
}

/** The `code` a raise refused because the payer's BANK asked to confirm the
 *  payment (3-D Secure) carries to the client, which shows its own translated
 *  sentence for it (`billing.authenticationRequired`). */
export const AUTHENTICATION_REQUIRED = "authentication_required";

/** Stripe's codes for a payment the bank wants the payer to confirm.
 *  `subscription_payment_intent_requires_action` is what the sandbox answered a
 *  yearly raise (`error_if_incomplete`) on `pm_card_authenticationRequired`,
 *  2026-11-23 — a 402 card error, although the code is not in the SDK's declared
 *  list; the other two are. */
const AUTHENTICATION_CODES: ReadonlySet<string> = new Set([
  "authentication_required",
  "invoice_payment_intent_requires_action",
  "subscription_payment_intent_requires_action",
]);

/**
 * Was a raise refused because the payer's bank asked to CONFIRM the payment
 * (3-D Secure), rather than declining it? Every such refusal is also a
 * `isPaymentDecline` (refused and undone the same way: nothing was charged);
 * this tells the payer what happened instead of "your card was declined"
 * (defect D9-3). A code that says so, a decline whose `decline_code` says so, or
 * a payment intent left waiting for the payer's action.
 */
export function isAuthenticationRequired(err: unknown): boolean {
  const e = stripeErrorFields(err);
  if (!e) return false;
  if (typeof e.code === "string" && AUTHENTICATION_CODES.has(e.code)) return true;
  if (e.decline_code === AUTHENTICATION_REQUIRED) return true;
  return e.payment_intent?.status === "requires_action";
}

/** The refusal a raise the bank wants confirmed becomes: 409, like a decline,
 *  with its own code. `organisation`: an attach (the payer's sentence, ruling
 *  D9-3); `places`: a staff change of the extra organisation places. No 3-D
 *  Secure confirmation is offered here: the raise was refused and undone. */
export function authenticationRequiredError(refused: "organisation" | "places"): HttpError {
  return new HttpError(
    409,
    refused === "organisation"
      ? "Your bank asked to confirm this payment. Nothing was charged and the organisation was not added. Confirm payments are possible from this device, or use another card, then try again."
      : "The payer's bank asked to confirm this payment. Nothing was charged and the places were not changed. Ask the payer to confirm payments are possible from their device, or to use another card, then try again.",
    AUTHENTICATION_REQUIRED,
  );
}

/** Any Stripe SDK error, whatever its class. */
export function isStripeError(err: unknown): boolean {
  return stripeErrorFields(err) !== null;
}

/**
 * Did Stripe ANSWER this request with a refusal — a 4xx: a decline, an invalid
 * request, an idempotency-key mismatch? Then it applied nothing.
 *
 * False for everything whose result is not known: no answer at all (the
 * connection dropped or timed out), a 5xx (whose result Stripe documents as
 * indeterminate), or a throw that is not Stripe's.
 *
 * And false for a 409 or a 429. stripe-node re-sends a POST once after a
 * dropped connection, with the same idempotency key; if the first send is
 * still running at Stripe, the re-send is answered 409 (or 429 on a lock
 * timeout or a rate limit). That answer is about the RE-SEND, and says nothing
 * about whether the first send applied — so it is not a refusal.
 */
export function isStripeRefusal(err: unknown): boolean {
  const e = stripeErrorFields(err);
  if (!e || e.type === "StripeConnectionError") return false;
  const status = (err as { statusCode?: unknown }).statusCode;
  if (status === 409 || status === 429) return false;
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * An invoice line as a webhook delivers it. The event body follows the webhook
 * endpoint's API version, not the SDK's types: the captured payloads
 * (server/usecases/__tests__/fixtures/stripe-billing-lifecycle-events.json)
 * carry the legacy `price` object, with its `lookup_key`, and a top-level
 * `proration` beside the typed `pricing` and `parent` blocks. Both extras are
 * optional here, so a payload without them still reads.
 */
export type InvoiceLine = Stripe.InvoiceLineItem & {
  price?: { id?: string; lookup_key?: string | null } | null;
  proration?: boolean;
};

/**
 * Is this invoice line a proration? At the pinned API version (lib/stripe.ts,
 * 2026-06-24.dahlia) the flag is on the line's PARENT,
 * `parent.subscription_item_details.proration`; the line itself has no
 * `proration` field (measured against the sandbox 2026-11-23, defect D9-1). A
 * top-level flag is still read as a fallback, for a webhook payload delivered at
 * an older endpoint version (see `InvoiceLine`).
 */
export function isProrationLine(line: InvoiceLine): boolean {
  return line.parent?.subscription_item_details?.proration === true || line.proration === true;
}

/**
 * The proration lines ONE subscription change adds to the next invoice, read off
 * a preview of that change: every proration line, less any already pending from
 * an earlier change. A preview lists every proration pending on the subscription
 * beside the change's own (measured 2026-11-23: after a raise to 2, a preview of
 * a raise to 3 lists the four lines of both), so summing every proration line
 * prices a second change in a period as two. A pending line is known by the
 * invoice item it names (`pendingItemIds`: the customer's pending invoice items).
 */
export function changeProrationLines(lines: readonly InvoiceLine[], pendingItemIds: ReadonlySet<string>): InvoiceLine[] {
  return lines.filter((l) => {
    if (!isProrationLine(l)) return false;
    const invoiceItem = l.parent?.subscription_item_details?.invoice_item;
    return !(invoiceItem && pendingItemIds.has(invoiceItem));
  });
}

/** The sum of {@link changeProrationLines}, in minor units. */
export function changeProrationMinor(lines: readonly InvoiceLine[], pendingItemIds: ReadonlySet<string>): number {
  return changeProrationLines(lines, pendingItemIds).reduce((sum, l) => sum + (l.amount ?? 0), 0);
}

/**
 * Is this invoice line the PLAN item's line for the period? The same identity
 * as `planItem`, by elimination, applied to a line.
 *
 * Not the plan line when it is:
 *  - a proration: last period's adjustment (`create_prorations` books an
 *    attach onto the next invoice, which is the renewal), carrying the
 *    quantity of the change, not the seats this period bills;
 *  - a one-off invoice item, which no subscription item made;
 *  - an add-on, by its price's lookup key. A line carries the SUBSCRIPTION's
 *    metadata, not its item's, so the item-metadata fallback `planItem` has
 *    cannot apply here; only the price can say "rider".
 *
 * A line with no add-on marker at all reads as the plan, as in `planItem`, so
 * `invoicedSeats` refuses to choose when two lines both qualify.
 */
export function isPlanLine(line: InvoiceLine): boolean {
  if (isProrationLine(line)) return false;
  if (line.parent?.type === "invoice_item_details") return false;
  const asItem = { price: line.price ?? undefined, metadata: {} } as Stripe.SubscriptionItem;
  if (isSeatAddonItem(asItem)) return false;
  if (isOrgAddonItem(asItem)) return false;
  return true;
}
