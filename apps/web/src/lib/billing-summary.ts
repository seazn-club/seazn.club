// The billing page's summary card, as pure functions (plan-billing-redesign PR 6, Task 7; addendum 2026-12-14 section 2.2).
//
// Three questions, answered here and rendered by `components/billing-summary.tsx`:
//   1. `summaryAction`: which ONE control does this state need? The page builds that real control (Resume, Retry, Downgrade, the lime
//      checkout button, or an anchor link) and hands it to the card; nothing here knows how a control looks.
//   2. `nextCharge`: what is the next charge, amount first? Every figure is Stripe's upcoming invoice (`BillingOverview.upcoming`); nothing is
//      computed from a price or a coupon on our side. `amountMinor` is the invoice TOTAL with the account credit NOT netted, so the card
//      never says the card is charged: it says what the next invoice is. It is also the only figure with tax in it: a sentence that sets
//      two figures side by side (the sale's "first payment, then ...") uses `exTaxMinor` and `recurringMinor`, both before tax, and says
//      "plus tax" when `plusTax` (final review I2).
//   3. `summaryModel`: everything the card prints, composed from the two above plus the plan, the card and the organisation numbers.
//
// No Stripe, DB or React imports: every branch is unit-tested (lib/__tests__/billing-summary.test.ts).
import { discountUnspent, type BillingInterval, type DiscountSummary, type UpcomingInvoice } from "@/lib/billing-manage";
import type { PaymentMethodRow } from "@/lib/billing-cards";
import { isDiscountMonths, isDiscountPercent } from "@/lib/discount-products";
import type { OrgFacts } from "@/lib/billing-group-view";
import type { PlanKey } from "@/lib/types";

/**
 * Who is looking. `payer` pays for a paid plan; `community` is a payer whose plan is free; `covered` is anyone who does not pay for this
 * organisation (a guest owner inside someone else's group, or a member): they see the plan and, for a guest owner, who pays, and no
 * control, because every control on the card is the payer's.
 */
export type SummaryViewer = "payer" | "community" | "covered";

export type SummaryActionId =
  | "changePlan"
  | "keepPlan"
  | "retryPayment"
  | "updateCard"
  | "addCard"
  | "downgrade"
  | "restore"
  | "startTrial"
  | "goPro";

export interface SummaryActionInput {
  viewer: SummaryViewer;
  isPaid: boolean;
  planLapsed: boolean;
  status: string;
  hasStripeSubscription: boolean;
  cancelAtPeriodEnd: boolean;
  hasCard: boolean;
  hasOpenInvoice: boolean;
  /** Whether the live Stripe read answered. The payment section (`#payment-methods`) is drawn only then, so an anchor to it is offered only then. */
  hasOverview: boolean;
  trialAvailable: boolean;
}

/**
 * The ONE action a state offers (addendum 2.2, controller ruling R2). The first match wins. Cancel subscription and Switch to yearly stay
 * in Your plan. The card is managed in Payment and invoices (`#payment-methods`); the summary links there only where that is the fix:
 * no card on a live subscription (`addCard`), or a payment that failed with nothing open to retry (`updateCard`).
 */
export function summaryAction(s: SummaryActionInput): SummaryActionId | null {
  if (s.viewer === "covered") return null;
  // Community (a payer whose plan is free): the trial while it is still on offer, Go Pro once it is spent.
  if (s.viewer === "community" || !s.isPaid) return s.trialAvailable ? "startTrial" : "goPro";
  if (s.hasStripeSubscription) {
    if (s.cancelAtPeriodEnd) return "keepPlan";
    if (s.status === "past_due" && s.hasOpenInvoice) return "retryPayment";
    // Past due with nothing open to retry: Your plan hides the interval switch and Cancel while a payment is failing, so "Change plan"
    // would land on nothing. The way out is the card, and its section exists only when the Stripe read answered.
    if (s.status === "past_due") return s.hasOverview ? "updateCard" : null;
    // "Add a card" anchors the payment section, which is drawn only when the Stripe read answered, exactly as "Update card" does.
    if (!s.hasCard) return s.hasOverview ? "addCard" : null;
    return "changePlan";
  }
  // Paid with no live Stripe subscription (a staff comp, or a departed organisation's dead id): there is no card subscription to add a
  // card to, so never "Add a card" (it would anchor to a payment section that is not on the page). A lapsed plan is restored; a live
  // one is downgraded.
  return s.planLapsed ? "restore" : "downgrade";
}

export type NextChargeKind = "charge" | "trial" | "ending" | "none";

export interface NextChargeInput {
  status: string;
  planLapsed: boolean;
  cancelAtPeriodEnd: boolean;
  periodEndIso: string | null;
  trialEndIso: string | null;
  upcoming: UpcomingInvoice | null;
  /** The percent of the discount the next invoice still carries; null when none is attached or it is spent (see `discountUnspent`). */
  discountPercent: number | null;
  /** How many monthly payments that discount covers (1 to 12, the sale's stored length); null when it is not a once/repeating coupon of that
   *  length. A yearly plan reads it as "your first year" whatever the count (lib/discount-pro-copy.ts). */
  discountMonths: number | null;
}

export interface NextCharge {
  kind: NextChargeKind;
  /** The next invoice's total in minor units, WITH exclusive tax: the true charge. Null when Stripe could not be asked, and for an ending or
   *  absent charge. */
  amountMinor: number | null;
  /** The same total without the exclusive tax: the first-payment figure of a sale sentence, on the basis of `recurringMinor`. */
  exTaxMinor: number | null;
  /** What the plan recurs at (before any discount, before tax, prorations left out); null when Stripe could not vouch for it. */
  recurringMinor: number | null;
  /** The invoice carries exclusive tax, so `exTaxMinor` and `recurringMinor` are "plus tax" figures. */
  plusTax: boolean;
  /** The invoice's own currency: every figure above is in it, whatever the subscription row's currency column says. */
  currency: string | null;
  discountPercent: number | null;
  discountMonths: number | null;
  dateIso: string | null;
}

const NO_FIGURES = {
  amountMinor: null,
  exTaxMinor: null,
  recurringMinor: null,
  plusTax: false,
  currency: null,
  discountPercent: null,
  discountMonths: null,
} as const;

/** The invoice-derived figures of a next charge, shared by the trial and the plain charge. */
function figures(s: NextChargeInput, upcoming: UpcomingInvoice) {
  return {
    amountMinor: upcoming.amountMinor,
    exTaxMinor: upcoming.exTaxMinor,
    recurringMinor: upcoming.recurringMinor,
    plusTax: upcoming.taxMinor > 0,
    currency: upcoming.currency,
    discountPercent: s.discountPercent,
    discountMonths: s.discountMonths,
  };
}

/**
 * What the next charge reads. A lapsed plan, a cancelled or suspended row has none; a subscription set to cancel names the date it ends;
 * a trial names the day it ends and, when Stripe's preview is known, the first payment after it; an active subscription names the next
 * invoice's amount and the period's end. With no upcoming invoice the card falls back to the date alone (never a guessed amount).
 */
export function nextCharge(s: NextChargeInput): NextCharge {
  const none: NextCharge = { kind: "none", ...NO_FIGURES, dateIso: null };
  if (s.planLapsed || s.status === "canceled" || s.status === "suspended") return none;
  if (s.cancelAtPeriodEnd && s.periodEndIso) return { kind: "ending", ...NO_FIGURES, dateIso: s.periodEndIso };
  if (s.status === "trialing") {
    if (!s.trialEndIso) return none;
    if (!s.upcoming) return { kind: "trial", ...NO_FIGURES, dateIso: s.trialEndIso };
    return { kind: "trial", ...figures(s, s.upcoming), dateIso: s.trialEndIso };
  }
  if (!s.periodEndIso) return none;
  if (!s.upcoming) return { kind: "charge", ...NO_FIGURES, dateIso: s.periodEndIso };
  return { kind: "charge", ...figures(s, s.upcoming), dateIso: s.periodEndIso };
}

/** What the viewer pays for the plan: the recurring amount per period (before any discount and before tax, prorations left out), or why it is
 *  nothing. `plusTax` says the invoice adds tax on top of it. */
export type YouPay =
  | { kind: "amount"; amountMinor: number; currency: string; per: "mo" | "yr"; plusTax: boolean }
  | { kind: "nothing" }
  | { kind: "trial"; untilIso: string | null }
  | { kind: "ended"; untilIso: string | null }
  | { kind: "unknown" };

/**
 * What a trial with NO card on file will cost once a card is added, for the one case Stripe cannot say: with no card the subscription cancels
 * at the trial's end (`trial_settings.end_behavior.missing_payment_method = cancel`), so there is no upcoming invoice to preview
 * (`invoice_upcoming_none`) and the next line had no amount. This is structure only; the component prints the plan's catalogue price for the
 * interval (`proPrice`) and the sale sentence over it, so no figure is typed or computed in this module.
 */
export interface AfterTrial {
  interval: BillingInterval;
  currency: string;
  /** The sale the subscription holds, sized as the sale sentence needs it (a stored percent, 1 to 12 payments); null when it holds none. */
  sale: { percent: number; months: number } | null;
}

/** The card fact: the default card, a card known to exist but not readable, or none (with the day a trial needs one by). */
export type SummaryCard =
  | { kind: "card"; brand: string; last4: string; expMonth: number; expYear: number }
  | { kind: "onFile" }
  | { kind: "none"; addBeforeIso: string | null };

export interface SummaryInput {
  viewer: SummaryViewer;
  /** The plan the subscription row names (the lapsed notes name it). */
  rowPlanKey: PlanKey;
  /** The plan the card names: the resolver's when the plan has lapsed, the row's otherwise. */
  displayPlanKey: PlanKey;
  isPaid: boolean;
  planLapsed: boolean;
  status: string;
  hasStripeSubscription: boolean;
  cancelAtPeriodEnd: boolean;
  trialAvailable: boolean;
  /** Whole days to the trial's end, or null when there is none. Read by the page against the clock, so this module stays pure. */
  trialDaysLeft: number | null;
  periodEndIso: string | null;
  trialEndIso: string | null;
  /** `subscriptions.comped_until`: when a plan with NO card subscription behind it stops (an organisation taken off a bill with "keep its plan
   *  until the period ends", or a staff comp with an end date); null for none. Read only while there is no live subscription. */
  compedUntilIso: string | null;
  interval: BillingInterval | null;
  /** The saved cards, default first (empty when none or unreadable: `cardsUnavailable` tells those apart). */
  cards: PaymentMethodRow[];
  cardsUnavailable: boolean;
  /** `subscriptions.has_payment_method`: the mirror, which still knows when the live read of the cards failed. */
  mirrorHasCard: boolean;
  hasOpenInvoice: boolean;
  /** Whether `getBillingOverview` answered (the payment section is on the page). */
  hasOverview: boolean;
  upcoming: UpcomingInvoice | null;
  discount: DiscountSummary | null;
  creditMinor: number;
  currency: string;
  /** Null until the "Who's on this bill" section's helper fills it; the card hides the fact while it is null. */
  orgs: OrgFacts | null;
  /** Set only for a guest owner: the payer's display name (null when it is unknown). Nobody else is told who pays. */
  coveredBy: { payerName: string | null } | null;
}

export interface SummaryModel {
  viewer: SummaryViewer;
  planKey: PlanKey;
  /** The status chip: `lapsed` when the plan has lapsed, the subscription's status otherwise. */
  statusKey: string;
  /** How the plan is billed; `free` for Community; null when Stripe did not say. */
  cadence: BillingInterval | "free" | null;
  trialDaysLeft: number | null;
  /** Set while the plan has lapsed: which note to print and whether the viewer is the one who can resubscribe. */
  lapsed: { kind: "trial" | "expired"; plan: PlanKey; dateIso: string | null; forPayer: boolean } | null;
  youPay: YouPay;
  next: NextCharge;
  /** Null for a viewer who is not billed: they are not shown a card. */
  card: SummaryCard | null;
  orgs: OrgFacts | null;
  creditMinor: number;
  currency: string;
  action: SummaryActionId | null;
  covered: { payerName: string | null } | null;
  /** True while the subscription is past due: the card prints the failed-payment sentence, whichever action it carries. */
  paymentFailed: boolean;
  /** A paid plan with no card subscription behind it (a staff comp): the card says so instead of showing a next charge. */
  noSubscription: boolean;
  /** Set only for a trial with no card and no Stripe preview, and only where a figure would not be a guess (see `afterTrialFact`). */
  afterTrial: AfterTrial | null;
}

function cardFact(i: SummaryInput, hasCard: boolean): SummaryCard {
  const first = i.cards[0];
  if (first) return { kind: "card", brand: first.brand, last4: first.last4, expMonth: first.expMonth, expYear: first.expYear };
  // The list is empty both when there is no card and when it could not be read; the mirror still knows which.
  if (hasCard) return { kind: "onFile" };
  return { kind: "none", addBeforeIso: i.status === "trialing" && !i.planLapsed ? i.trialEndIso : null };
}

function youPayFact(i: SummaryInput): YouPay {
  if (i.viewer !== "payer" || !i.isPaid || i.planLapsed || !i.hasStripeSubscription) return { kind: "nothing" };
  if (i.status === "trialing") return { kind: "trial", untilIso: i.trialEndIso };
  if (i.cancelAtPeriodEnd) return { kind: "ended", untilIso: i.periodEndIso };
  // The recurring figure is what the plan's own lines recur at, per its interval: not the invoice subtotal, which also carries any proration
  // pending on it (a second organisation added mid-month would read 37.48 for a 29.98 plan). Unknown when Stripe's lines cannot vouch for it.
  if (!i.upcoming || !i.interval || i.upcoming.recurringMinor === null) return { kind: "unknown" };
  return {
    kind: "amount",
    amountMinor: i.upcoming.recurringMinor,
    currency: i.upcoming.currency,
    per: i.interval === "annual" ? "yr" : "mo",
    plusTax: i.upcoming.taxMinor > 0,
  };
}

/**
 * The after-trial price of a no-card trial, or null wherever stating one would be a guess rather than a fact:
 *  - Stripe's own preview exists (`next` carries an amount) or a card is on file: the next line speaks from the invoice;
 *  - the plan is not the one the catalogue price describes (Pro), or Stripe did not name the interval;
 *  - the bill holds more than one organisation, or its size is unknown: a bigger bill is priced in tiers, and the catalogue price is for one;
 *  - the subscription holds a sale this cannot size (an amount coupon, a forever one, a percent or length the sale sentences do not take).
 * An absent figure leaves "Trial ends {date}" as it was; a wrong one would be worse.
 */
function afterTrialFact(i: SummaryInput, hasCard: boolean, next: NextCharge): AfterTrial | null {
  if (next.kind !== "trial" || next.amountMinor !== null || hasCard) return null;
  if (i.displayPlanKey !== "pro" || i.interval === null) return null;
  if (!i.orgs || i.orgs.onBill > 1) return null;
  if (!i.discount) return { interval: i.interval, currency: i.currency, sale: null };
  const months = i.discount.duration === "once" ? 1 : i.discount.duration === "repeating" ? i.discount.months : null;
  const percent = i.discount.percentOff;
  if (percent === null || !isDiscountPercent(percent) || months === null || !isDiscountMonths(months)) return null;
  return { interval: i.interval, currency: i.currency, sale: { percent, months } };
}

/** Everything the summary card prints, from the facts the page already read. */
export function summaryModel(i: SummaryInput): SummaryModel {
  const hasCard = i.cardsUnavailable || i.cards.length === 0 ? i.mirrorHasCard : true;
  const action = summaryAction({
    viewer: i.viewer,
    isPaid: i.isPaid,
    planLapsed: i.planLapsed,
    status: i.status,
    hasStripeSubscription: i.hasStripeSubscription,
    cancelAtPeriodEnd: i.cancelAtPeriodEnd,
    hasCard,
    hasOpenInvoice: i.hasOpenInvoice,
    hasOverview: i.hasOverview,
    trialAvailable: i.trialAvailable,
  });
  const billed = i.viewer !== "covered";
  // Community has no next charge, whatever its row's period columns say, and neither has a plan with no live Stripe subscription behind it
  // (a staff comp keeps a period end but never renews: it must not print "Renews {date}" beside "You pay Nothing").
  const unspent = discountUnspent(i.discount, i.upcoming);
  const months = i.discount?.duration === "once" ? 1 : i.discount?.duration === "repeating" ? i.discount.months : null;
  const next = billed && i.isPaid && i.hasStripeSubscription
    ? nextCharge({
        status: i.status,
        planLapsed: i.planLapsed,
        cancelAtPeriodEnd: i.cancelAtPeriodEnd,
        periodEndIso: i.periodEndIso,
        trialEndIso: i.trialEndIso,
        upcoming: i.upcoming,
        discountPercent: unspent ? (i.discount?.percentOff ?? null) : null,
        discountMonths: unspent && months !== null && isDiscountMonths(months) ? months : null,
      })
    : billed && i.isPaid && !i.planLapsed && i.compedUntilIso
      // A paid plan with no card subscription but a comp that ends (a ride-out): it never renews, and the one thing the payer needs is the day
      // it stops, said as a cancelled subscription says it ("Pro until {date}, then Community"). A comp with no end date has no such day.
      ? ({ kind: "ending", ...NO_FIGURES, dateIso: i.compedUntilIso } as NextCharge)
      : ({ kind: "none", ...NO_FIGURES, dateIso: null } as NextCharge);
  return {
    viewer: i.viewer,
    planKey: i.displayPlanKey,
    statusKey: i.planLapsed ? "lapsed" : i.status,
    cadence: !i.isPaid || i.planLapsed ? "free" : i.interval,
    trialDaysLeft: !i.planLapsed && i.status === "trialing" ? i.trialDaysLeft : null,
    lapsed: i.planLapsed
      ? {
          kind: i.status === "trialing" && i.trialEndIso ? "trial" : "expired",
          plan: i.rowPlanKey,
          dateIso: i.trialEndIso,
          forPayer: i.viewer !== "covered",
        }
      : null,
    youPay: youPayFact(i),
    next,
    card: billed ? cardFact(i, hasCard) : null,
    orgs: i.orgs,
    creditMinor: billed ? i.creditMinor : 0,
    currency: i.currency,
    action,
    covered: i.coveredBy,
    paymentFailed: billed && i.status === "past_due",
    noSubscription: billed && i.isPaid && !i.planLapsed && !i.hasStripeSubscription,
    afterTrial: afterTrialFact(i, hasCard, next),
  };
}
