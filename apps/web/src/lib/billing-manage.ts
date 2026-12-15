import type Stripe from "stripe";

/**
 * Pure core of in-app billing management (v3/11) — param builders and display
 * mappers behind the portal-replacement routes. No Stripe/DB imports so every
 * branch is unit-tested; the routes stay thin.
 */

/** Card-only, off-session SetupIntent: every non-card method is redirect-based
 *  and would leave the site; 3DS runs in Stripe.js's in-page modal. */
export function buildSetupIntentParams(customerId: string): Stripe.SetupIntentCreateParams {
  return {
    customer: customerId,
    usage: "off_session",
    payment_method_types: ["card"],
  };
}

export type BillingInterval = "monthly" | "annual";

/** Response of GET /api/billing/interval/preview — everything the confirm
 *  panel shows, plus the pinned prorationDate the apply call must echo. */
export interface IntervalPreview {
  interval: BillingInterval;
  trialing: boolean;
  dueTodayMinor: number;
  creditMinor: number;
  currency: string;
  /** The itemized breakdown behind dueTodayMinor, so the confirm dialog can show
   *  the same lines Stripe will invoice: the new period charged in full, minus
   *  credit for the unused time on the old plan, plus tax. All minor units, all
   *  tax-exclusive except dueTodayMinor (the tax-inclusive total). */
  newPeriodMinor: number;
  /** Credit for the unused remainder of the current period (a positive number). */
  unusedCreditMinor: number;
  /** newPeriodMinor − unusedCreditMinor, before tax. */
  subtotalMinor: number;
  /** Tax on the subtotal (0 when the customer is not taxed). */
  taxMinor: number;
  /** When the next full charge lands (new period end; trial end while trialing). */
  newPeriodEnd: string | null;
  /** The recurring amount at the new interval (SET price point, sub currency). */
  renewalAmountMinor: number | null;
  /** The percent of the subscription's discount that the invoice this preview quotes carries (the amount charged today, or the first charge
   *  after a trial); null when that invoice carries none, and for an amount coupon (there is no percent to say). */
  discountPercent: number | null;
  /** True when that discount covers ONE payment (`discountFirstPaymentOnly`), so the panel may say "first-payment"; meaningful only with a percent. */
  discountFirstPaymentOnly: boolean;
  /** Echo back to POST /api/billing/interval so actual == previewed. */
  prorationDate: number;
}

/** An extra-organisation rider moving with the plan onto the target interval's
 *  rider price (the rider bills on the plan's cycle). */
export interface IntervalRiderItem {
  id: string;
  /** The target interval's rider price (lib/org-addons resolveOrgAddonPriceId). */
  priceId: string;
  /** RESTATED on every swap: a price change resets an item's quantity to 1
   *  unless it is sent, which would cut a 3-place rider to 1. */
  quantity: number;
}

export interface IntervalChangeArgs {
  customerId: string;
  subscriptionId: string;
  /** The PLAN item being repriced. */
  itemId: string;
  /** The target interval's price id (plans.stripe_price_id_monthly/annual). */
  priceId: string;
  /** The PLAN item's current quantity — the organisations on the bill.
   *  RESTATED on the swap: a price change resets an item to Stripe's default
   *  quantity of 1 unless it is sent, which would bill an N-organisation group
   *  for one from the switch on. */
  planQuantity: number;
  /** Every extra-organisation rider, already resolved onto the target
   *  interval's rider price. Sent in the SAME call as the plan item, so a bill
   *  is never left on one cycle with its rider on the other. */
  riderItems?: IntervalRiderItem[];
  /** Trialing subs reprice without prorations — nothing has been paid. */
  trialing: boolean;
  /** Unix seconds; the SAME value must be sent to preview and update so the
   *  actual proration equals the previewed one (Stripe's documented contract). */
  prorationDate: number;
}

/** The items an interval switch sends: the plan item on the target price, then
 *  each rider on the target rider price — every quantity restated. ONE list
 *  for the proration preview, the renewal preview and the update, so what is
 *  quoted is what is applied. */
export function intervalChangeItems(
  a: Pick<IntervalChangeArgs, "itemId" | "priceId" | "planQuantity" | "riderItems">,
): { id: string; price: string; quantity: number }[] {
  return [
    { id: a.itemId, price: a.priceId, quantity: a.planQuantity },
    ...(a.riderItems ?? []).map((r) => ({ id: r.id, price: r.priceId, quantity: r.quantity })),
  ];
}

/** The change lands immediately: `always_invoice` issues the proration invoice
 *  on the spot, so "charged X today" is literally true; a downgrade's negative
 *  total becomes customer credit balance.
 *
 *  NO `billing_cycle_anchor: "now"`. Stripe refuses the pair outright — "You
 *  cannot specify `proration_date` when `billing_cycle_anchor=now`" — on the
 *  preview call as well as the update, which is every in-app plan change we
 *  offer. It was also redundant: an INTERVAL change resets the cycle on its
 *  own (verified in test mode 2026-07-20: an annual sub repriced to monthly
 *  came back with a period of 2026-07-20 → 2026-08-20), and a same-interval
 *  plan change must NOT reset it — Pro → Pro Plus mid-year keeps the July
 *  renewal and bills the difference, which is what the preview shows.
 *
 *  The pinned proration_date is the half worth keeping: it is what makes the
 *  applied proration equal the previewed one. */
function prorationShape(a: IntervalChangeArgs) {
  return a.trialing
    ? ({ proration_behavior: "none" } as const)
    : ({
        proration_behavior: "always_invoice",
        proration_date: a.prorationDate,
      } as const);
}

export function buildIntervalPreviewParams(
  a: IntervalChangeArgs,
): Stripe.InvoiceCreatePreviewParams {
  return {
    customer: a.customerId,
    subscription: a.subscriptionId,
    subscription_details: {
      items: intervalChangeItems(a),
      ...prorationShape(a),
    },
  };
}

export function buildIntervalChangeParams(
  a: IntervalChangeArgs,
): Stripe.SubscriptionUpdateParams & { expand: string[] } {
  return {
    items: intervalChangeItems(a),
    ...prorationShape(a),
    // allow_incomplete keeps the sub updated when the immediate invoice needs
    // SCA; the expanded confirmation_secret drives the in-page confirm.
    ...(a.trialing ? {} : { payment_behavior: "allow_incomplete" as const }),
    expand: ["latest_invoice.confirmation_secret"],
  };
}

/** A preview line, as much of it as the summary reads. Its price is
 *  `pricing.price_details.price` at the pinned API version; a legacy `price`
 *  object is read as a fallback. */
export interface IntervalPreviewLine {
  amount?: number | null;
  period?: { end?: number | null } | null;
  pricing?: { price_details?: { price?: string | { id: string } | null } | null } | null;
  price?: { id?: string } | null;
}

function linePriceId(line: IntervalPreviewLine | null): string | null {
  const p = line?.pricing?.price_details?.price;
  if (typeof p === "string") return p;
  return p?.id ?? line?.price?.id ?? null;
}

export interface IntervalPreviewSummary {
  dueTodayMinor: number;
  creditMinor: number;
  newPeriodMinor: number;
  unusedCreditMinor: number;
  subtotalMinor: number;
  taxMinor: number;
  currency: string;
  newPeriodEnd: string | null;
}

/**
 * Collapse a proration preview invoice into what the confirm dialog shows,
 * including the itemized breakdown behind the total. Stripe returns one positive
 * line for the new period at the new price and one negative line crediting the
 * unused remainder of the current period; summing them by sign reproduces the
 * "new plan − credit for unused time" lines the customer sees on the real
 * invoice. subtotal/total are Stripe's own (tax and discounts already applied),
 * so tax is the difference rather than anything we compute.
 */
export function summarizeIntervalPreview(
  invoice: {
    total: number;
    subtotal: number;
    currency: string;
    lines: { data: Array<IntervalPreviewLine | null> };
  },
  /** The prices the switch moves the items onto (`intervalChangeItems`). */
  newPriceIds: readonly string[],
): IntervalPreviewSummary {
  const targets = new Set(newPriceIds);
  let end: number | null = null;
  let newPeriodMinor = 0;
  let unusedCreditMinor = 0;
  for (const line of invoice.lines.data) {
    const a = line?.amount;
    // The new period ends where the NEW price's charge ends: a credit for
    // unused time on the old price runs to the OLD period's end (a year out,
    // on a yearly -> monthly switch: defect D9-2), and an old-price line that
    // is not a credit (a pending proration swept onto this invoice) is not the
    // new period either.
    const e = line?.period?.end;
    if (typeof e === "number" && !(typeof a === "number" && a < 0) && targets.has(linePriceId(line) ?? "") && (end === null || e > end))
      end = e;
    if (typeof a === "number") {
      if (a >= 0) newPeriodMinor += a;
      else unusedCreditMinor += -a;
    }
  }
  return {
    dueTodayMinor: Math.max(invoice.total, 0),
    creditMinor: Math.max(-invoice.total, 0),
    newPeriodMinor,
    unusedCreditMinor,
    subtotalMinor: invoice.subtotal,
    taxMinor: Math.max(invoice.total - invoice.subtotal, 0),
    currency: invoice.currency,
    newPeriodEnd: end === null ? null : new Date(end * 1000).toISOString(),
  };
}

export interface InvoiceRow {
  id: string;
  number: string | null;
  createdIso: string;
  totalMinor: number;
  currency: string;
  status: string;
  /** Stripe-hosted invoice page — a document link, not a portal session. */
  hostedUrl: string | null;
  pdfUrl: string | null;
  /** Open = a renewal (or proration) invoice still needing payment. */
  isOpen: boolean;
}

export function invoiceRows(
  invoices: Array<{
    id?: string | null;
    number?: string | null;
    created: number;
    total: number;
    currency: string;
    status?: string | null;
    hosted_invoice_url?: string | null;
    invoice_pdf?: string | null;
  }>,
): InvoiceRow[] {
  return invoices
    .filter((i) => i.status !== "draft")
    .map((i) => ({
      id: i.id ?? "",
      number: i.number ?? null,
      createdIso: new Date(i.created * 1000).toISOString(),
      totalMinor: i.total,
      currency: i.currency,
      status: i.status ?? "unknown",
      hostedUrl: i.hosted_invoice_url ?? null,
      pdfUrl: i.invoice_pdf ?? null,
      isOpen: i.status === "open",
    }))
    .sort((a, b) => (a.createdIso < b.createdIso ? 1 : -1));
}

// The card rules (one row per physical card, which card is charged, what makes a saved card offerable) live in ./billing-cards.
export { paymentMethodRows, type PaymentMethodRow } from "./billing-cards";

/**
 * Staff card-removal consequence copy (Task 6C) — shown in the confirm
 * dialog BEFORE the click, not after. Only the LAST card carries a real
 * consequence: an active subscription's next invoice has nothing to charge;
 * a trialing subscription (missing_payment_method: "cancel", see
 * buildEmbeddedCheckoutParams) cancels outright at trial end instead of
 * degrading gracefully. Any other card is just detached — the customer still
 * has one on file, so nothing about billing changes.
 */
export function cardRemovalConsequence(cardsRemainingAfter: number, status: string): string {
  if (cardsRemainingAfter > 0) return "This card will be detached from the customer.";
  return status === "trialing"
    ? "This is the last card on file — the subscription will cancel at trial end."
    : "This is the last card on file — the next invoice will fail.";
}

export function intervalForPrice(
  priceId: string | null,
  plan: { stripe_price_id_monthly: string | null; stripe_price_id_annual: string | null },
): "monthly" | "annual" | null {
  if (!priceId) return null;
  if (priceId === plan.stripe_price_id_monthly) return "monthly";
  if (priceId === plan.stripe_price_id_annual) return "annual";
  return null;
}

// ---------------------------------------------------------------------------
// Billing details: address, tax IDs, coupons (v3/11 follow-up)
// ---------------------------------------------------------------------------

/** Tax-ID types we offer, matched to the currencies we sell in. */
export const TAX_ID_TYPES = ["eu_vat", "gb_vat", "in_gst", "au_abn", "nz_gst", "us_ein"] as const;
export type TaxIdType = (typeof TAX_ID_TYPES)[number];

export interface BillingAddressInput {
  name?: string;
  address: {
    line1: string;
    line2?: string;
    city: string;
    state?: string;
    postal_code: string;
    country: string;
  };
}

/** customers.update params; empty optional lines are dropped, not sent as ""
 *  (a garbage address can fail invoice finalization under automatic_tax). */
export function buildAddressUpdateParams(input: BillingAddressInput): {
  name?: string;
  address: Record<string, string>;
} {
  const address: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.address)) {
    if (typeof v === "string" && v.trim() !== "") address[k] = v;
  }
  return { ...(input.name ? { name: input.name } : {}), address };
}

export interface TaxIdRow {
  id: string;
  type: string;
  value: string;
  /** Stripe verification: verified | pending | unavailable — "unverified" when absent. */
  status: string;
}

export function taxIdRows(
  taxIds: Array<{
    id: string;
    type: string;
    value: string;
    verification?: { status?: string | null } | null;
  }>,
): TaxIdRow[] {
  return taxIds.map((t) => ({
    id: t.id,
    type: t.type,
    value: t.value,
    status: t.verification?.status ?? "unverified",
  }));
}

export interface DiscountSummary {
  id: string;
  /** Coupon name plus the customer-facing code when one was used. */
  label: string;
  /** e.g. "10% off forever", "£5 off for 3 months". English-only prose: the billing page renders from the fields below, which it can localise. */
  description: string;
  /** The coupon's percentage, or null for an amount coupon. */
  percentOff: number | null;
  /** The coupon's amount in minor units of `currency`, or null for a percentage coupon. */
  amountOffMinor: number | null;
  /** The currency of an amount coupon; null for a percentage coupon. */
  currency: string | null;
  /** How long the coupon applies; null when Stripe did not say. */
  duration: "once" | "repeating" | "forever" | null;
  /** The month count of a `repeating` coupon; null otherwise. */
  months: number | null;
}

/**
 * The next charge on a subscription, read from Stripe's own upcoming invoice: the one source of every "next charge" figure on the
 * billing page. Nothing here is computed from a price or a coupon on our side.
 *
 * Three bases live on one invoice and a sentence must never mix them (final review I1, I2):
 *  - `amountMinor`, the invoice TOTAL: what will be charged, after discounts and WITH exclusive tax. Only "Next charge" prints it.
 *  - `exTaxMinor`, the same total WITHOUT the exclusive tax: the first-payment figure of a sale sentence.
 *  - `recurringMinor`, what the plan recurs at before any discount and before tax: "You pay" and the sale sentence's "then".
 * When `taxMinor` is above 0 every figure that is not the total is "plus tax".
 */
export interface UpcomingInvoice {
  /** What will be charged: the invoice `total`, after discounts and with tax. Minor units. */
  amountMinor: number;
  /** The invoice `subtotal`: before any invoice-level discount and before exclusive tax, and INCLUDING any proration pending on it. Minor units. */
  listMinor: number;
  /** What the plan recurs at per period: the sum of the invoice's own subscription lines, prorations left out, before any discount and before
   *  tax. Null when Stripe's line list cannot vouch for it (absent, capped at its page, or no subscription line in it): the card then says
   *  nothing rather than a guess. Minor units. */
  recurringMinor: number | null;
  /** The invoice total without the exclusive tax Stripe added to it. Equal to `amountMinor` when no tax is added. Minor units. */
  exTaxMinor: number;
  /** The exclusive tax on the invoice (`total_taxes`); 0 when none is added, and for an inclusive tax, which is already inside every figure. */
  taxMinor: number;
  /** The sum of the invoice's `total_discount_amounts`. Minor units; 0 when no discount applies to this invoice. */
  discountMinor: number;
  currency: string;
}

/** A line of an upcoming invoice, as far as `upcomingFrom` reads it: its amount before discounts, and where it came from. */
interface UpcomingLine {
  amount: number;
  parent?: { type?: string; subscription_item_details?: { proration?: boolean } | null } | null;
}

/** A line is recurring when it is a subscription item's own and not a proration (a one-off invoice item is neither). */
function isRecurringLine(l: UpcomingLine): boolean {
  return l.parent?.type === "subscription_item_details" && l.parent.subscription_item_details?.proration === false;
}

/** The fields of a Stripe invoice (an upcoming-invoice preview) that `upcomingFrom` reads. */
export function upcomingFrom(invoice: {
  total: number;
  subtotal: number;
  currency: string;
  total_discount_amounts?: Array<{ amount: number }> | null;
  total_taxes?: Array<{ amount: number; tax_behavior?: string }> | null;
  lines?: { data: UpcomingLine[]; has_more?: boolean } | null;
}): UpcomingInvoice {
  const recurring = invoice.lines && !invoice.lines.has_more ? invoice.lines.data.filter(isRecurringLine) : [];
  const taxMinor = (invoice.total_taxes ?? []).reduce((sum, x) => (x.tax_behavior === "exclusive" ? sum + x.amount : sum), 0);
  return {
    amountMinor: invoice.total,
    listMinor: invoice.subtotal,
    recurringMinor: recurring.length > 0 ? recurring.reduce((sum, l) => sum + l.amount, 0) : null,
    exTaxMinor: invoice.total - taxMinor,
    taxMinor,
    discountMinor: (invoice.total_discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0),
    currency: invoice.currency,
  };
}

/**
 * Whether the subscription's discount is still to come: a discount is attached AND the next invoice still carries it. A discount
 * already spent on an earlier invoice no longer reduces the next one, and an unknown next invoice (Stripe could not be asked)
 * announces nothing. This is the one predicate the summary and "Your plan" both read.
 */
export function discountUnspent(discount: DiscountSummary | null, upcoming: UpcomingInvoice | null): boolean {
  return discount !== null && upcoming !== null && upcoming.discountMinor > 0;
}

/**
 * Whether a discount covers ONE payment: `once`, or a `repeating` coupon of a single month. The one wording rule: the billing page's discount
 * line and the interval switch's confirm panel both say "first payment" for exactly these, and a longer or open-ended coupon is named by its
 * percent alone.
 */
export function discountFirstPaymentOnly(discount: DiscountSummary): boolean {
  return discount.duration === "once" || (discount.duration === "repeating" && discount.months === 1);
}

/**
 * The percent the confirm panel of an interval switch says is inside its figure: the subscription's discount, when the preview invoice
 * Stripe returned really carries it. The same predicate as the billing page's discount line (`discountUnspent`), asked of the previewed
 * invoice instead of the upcoming one, so the two can never disagree about whether a discount is still to come.
 */
export function previewDiscountPercent(
  discount: DiscountSummary | null,
  invoice: Parameters<typeof upcomingFrom>[0],
): number | null {
  return discountUnspent(discount, upcomingFrom(invoice)) ? (discount?.percentOff ?? null) : null;
}

/** What the confirm panel reads of a previewed invoice: the percent inside its figure, and whether that discount is the first payment's alone. */
export function previewDiscountFields(
  discount: DiscountSummary | null,
  invoice: Parameters<typeof upcomingFrom>[0],
): { discountPercent: number | null; discountFirstPaymentOnly: boolean } {
  const discountPercent = previewDiscountPercent(discount, invoice);
  return { discountPercent, discountFirstPaymentOnly: discount !== null && discountPercent !== null && discountFirstPaymentOnly(discount) };
}

const DISCOUNT_SYMBOL: Record<string, string> = { usd: "$", eur: "€", gbp: "£", inr: "₹" };

interface CouponShape {
  id: string;
  name?: string | null;
  percent_off?: number | null;
  amount_off?: number | null;
  currency?: string | null;
  duration?: string | null;
  duration_in_months?: number | null;
}

/** First expanded discount on a subscription, humanized; null when none.
 *  Reads both API shapes: classic `discount.coupon` and 2026-06-24.dahlia's
 *  `discount.source.coupon` (expand: "discounts.source.coupon"). */
export function discountSummary(
  discounts:
    | Array<
        | string
        | {
            id: string;
            coupon?: CouponShape | null;
            source?: { type?: string; coupon?: string | CouponShape | null } | null;
            promotion_code?: string | { id: string; code?: string } | null;
          }
      >
    | undefined
    | null,
): DiscountSummary | null {
  const d = discounts?.find((x): x is Exclude<typeof x, string> => typeof x !== "string");
  if (!d) return null;
  const sourceCoupon = typeof d.source?.coupon === "object" ? d.source.coupon : null;
  const c = d.coupon ?? sourceCoupon;
  if (!c) return null;

  const code = typeof d.promotion_code === "object" ? d.promotion_code?.code : undefined;
  const label = `${c.name ?? c.id}${code ? ` (${code})` : ""}`;

  let off = "";
  if (typeof c.percent_off === "number") off = `${c.percent_off}% off`;
  else if (typeof c.amount_off === "number") {
    const cur = c.currency ?? "usd";
    const symbol = DISCOUNT_SYMBOL[cur] ?? `${cur.toUpperCase()} `;
    off = `${symbol}${c.amount_off / 100} off`;
  }
  const duration =
    c.duration === "forever"
      ? "forever"
      : c.duration === "once"
        ? "once"
        : c.duration === "repeating" && c.duration_in_months
          ? `for ${c.duration_in_months} month${c.duration_in_months === 1 ? "" : "s"}`
          : "";
  return {
    id: d.id,
    label,
    description: [off, duration].filter(Boolean).join(" "),
    percentOff: typeof c.percent_off === "number" ? c.percent_off : null,
    amountOffMinor: typeof c.amount_off === "number" ? c.amount_off : null,
    currency: c.currency ?? null,
    duration: c.duration === "once" || c.duration === "repeating" || c.duration === "forever" ? c.duration : null,
    months: typeof c.duration_in_months === "number" ? c.duration_in_months : null,
  };
}

/** subscriptions.update params applying a validated promotion code. */
export function buildApplyPromoParams(promotionCodeId: string): {
  discounts: Array<{ promotion_code: string }>;
} {
  return { discounts: [{ promotion_code: promotionCodeId }] };
}

/**
 * Lazy renewal self-heal (webhook-optional, same philosophy as
 * reconcileCheckout): pull the sub live when the mirror looks stale — the
 * period end passed without a webhook, or we're sitting in past_due and the
 * payment may have completed off-site.
 */
export function needsRenewalResync(
  sub: {
    status: string;
    current_period_end: string | Date | null;
    stripe_subscription_id: string | null;
  } | null,
): boolean {
  if (!sub?.stripe_subscription_id) return false;
  if (sub.status === "past_due") return true;
  // `incomplete` grants nothing (#206), so a first payment that DID confirm but
  // whose `active` webhook was missed would otherwise strand the org on
  // community. Re-sync any incomplete row so the billing page self-heals it.
  if (sub.status === "incomplete") return true;
  if (sub.status !== "active" && sub.status !== "trialing") return false;
  if (!sub.current_period_end) return false;
  return new Date(sub.current_period_end).getTime() < Date.now();
}
