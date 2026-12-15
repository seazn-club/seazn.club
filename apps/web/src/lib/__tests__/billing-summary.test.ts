// The billing page's summary card: which ONE action a state offers, what the next charge reads, and the model the card renders from
// (plan-billing-redesign PR 6, Task 7; addendum 2026-12-14 section 2.2, whose list of six states is the expected value of every case below).
//
// Happy path only (owner 12-14): one case per state in the addendum's list, plus the covered viewer, then the next-charge figures built from
// fixtures shaped like Task 1's measured Stripe preview (the same literals as lib/__tests__/billing-manage.test.ts: a 35 percent sale on a
// 128.99 list invoice reads 83.84, with 45.15 off). Another sport: N/A, a billing summary has no sport input.
import { describe, expect, it } from "vitest";
import { discountSummary, upcomingFrom } from "@/lib/billing-manage";
import { nextCharge, summaryAction, summaryModel, type SummaryActionId } from "@/lib/billing-summary";

// An upcoming invoice's lines as Stripe returns them: a subscription item's own line, and a proration riding on the same invoice.
const subLine = (amount: number) => ({ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: false } } });
const prorationLine = (amount: number) => ({ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: true } } });
const linesOf = (...data: ReturnType<typeof subLine>[]) => ({ data, has_more: false });

const base = {
  viewer: "payer" as const,
  isPaid: true,
  planLapsed: false,
  status: "active",
  hasStripeSubscription: true,
  cancelAtPeriodEnd: false,
  hasCard: true,
  hasOpenInvoice: false,
  hasOverview: true,
  trialAvailable: false,
};

describe("summaryAction: one action per state (addendum 2.2)", () => {
  // The six states of the addendum's list, each with the ONE control it names, and the viewer who is not billed.
  const STATES: [string, Parameters<typeof summaryAction>[0], SummaryActionId | null][] = [
    ["active: Change plan", { ...base }, "changePlan"],
    ["cancelled: Keep Pro", { ...base, cancelAtPeriodEnd: true }, "keepPlan"],
    ["failed payment: Retry payment", { ...base, status: "past_due", hasOpenInvoice: true }, "retryPayment"],
    ["no card: Add a card", { ...base, status: "trialing", hasCard: false }, "addCard"],
    ["Pro with no card subscription: Downgrade", { ...base, hasStripeSubscription: false }, "downgrade"],
    // A staff comp has no Stripe customer and no card (has_payment_method false): Downgrade, never a dead Add-a-card anchor.
    ["a comp with NO card: Downgrade", { ...base, hasStripeSubscription: false, hasCard: false }, "downgrade"],
    // A lapsed plan WITH a card is told to restore (its note says "Subscribe to restore it"), not to downgrade a plan it no longer has.
    ["lapsed, no live subscription, a card on file: Subscribe to restore", { ...base, hasStripeSubscription: false, planLapsed: true, status: "canceled" }, "restore"],
    // Past due with nothing open to retry: fix the card (the payment section), but only when that section is on the page.
    ["past due, no open invoice: Update card", { ...base, status: "past_due" }, "updateCard"],
    ["past due, no open invoice, no Stripe read: no action", { ...base, status: "past_due", hasOverview: false }, null],
    // "Add a card" anchors #payment-methods, which is drawn only when the Stripe read answered: no read, no anchor.
    ["no card and no Stripe read: no action (the payment section is not drawn)", { ...base, status: "trialing", hasCard: false, hasOverview: false }, null],
    ["Community: Start free trial", { ...base, isPaid: false, viewer: "community", trialAvailable: true, hasStripeSubscription: false, hasCard: false }, "startTrial"],
    ["a covered guest owner: none", { ...base, viewer: "covered" }, null],
  ];

  it("returns the addendum's action for each state, and every case returns exactly one id", () => {
    expect(STATES.length, "anti-vacuity: the cases ran").toBe(12);
    for (const [name, input, expected] of STATES) {
      const got = summaryAction(input);
      expect(got, name).toBe(expected);
      expect(Array.isArray(got), `${name}: one action, never a list`).toBe(false);
    }
  });

  it("a Community payer whose trial is spent is offered Go Pro, and a lapsed Pro with no card is offered the way back", () => {
    expect(summaryAction({ ...base, isPaid: false, viewer: "community", trialAvailable: false, hasStripeSubscription: false, hasCard: false })).toBe("goPro");
    expect(summaryAction({ ...base, hasStripeSubscription: false, hasCard: false, planLapsed: true, status: "canceled" })).toBe("restore");
  });
});

// What a next charge carries when Stripe was not asked, or has nothing to say: no figure, no tax, no currency.
const NONE = { amountMinor: null, exTaxMinor: null, recurringMinor: null, plusTax: false, currency: null, discountPercent: null, discountMonths: null };

describe("nextCharge: amount first, built from Stripe's own upcoming invoice", () => {
  const unspent = upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }], lines: linesOf(subLine(12899)) });
  const plain = upcomingFrom({ total: 2248, subtotal: 2248, currency: "usd", total_discount_amounts: [], lines: linesOf(subLine(2248)) });
  const input = {
    status: "active",
    planLapsed: false,
    cancelAtPeriodEnd: false,
    periodEndIso: "2026-12-28T10:00:00.000Z",
    trialEndIso: null,
    upcoming: plain,
    discountPercent: null,
    discountMonths: null,
  };

  it("an active subscription: the invoice total and the period's end", () => {
    expect(nextCharge(input)).toEqual({
      kind: "charge",
      amountMinor: 2248,
      exTaxMinor: 2248,
      recurringMinor: 2248,
      plusTax: false,
      currency: "usd",
      discountPercent: null,
      discountMonths: null,
      dateIso: "2026-12-28T10:00:00.000Z",
    });
  });

  // m1 (final review): the invoice's figures are in the INVOICE's currency, whatever the subscription row's currency column says.
  it("names the invoice's own currency, so a row with another currency cannot put the wrong symbol on the figure", () => {
    const gbp = upcomingFrom({ total: 1499, subtotal: 1499, currency: "gbp", lines: linesOf(subLine(1499)) });
    expect(nextCharge({ ...input, upcoming: gbp }).currency).toBe("gbp");
  });

  // I2 (final review): a UK payer's invoice adds VAT to the total. The first payment and the recurring figure of a sentence are both
  // before tax, and the model says so; the total stays the true charge.
  it("a taxed invoice: the total keeps its tax, the sale figures do not, and the model says 'plus tax'", () => {
    const taxed = upcomingFrom({
      total: 1169 + 234,
      subtotal: 1499,
      currency: "gbp",
      total_discount_amounts: [{ amount: 525 }],
      total_taxes: [{ amount: 234, tax_behavior: "exclusive" }],
      lines: linesOf(subLine(1499)),
    });
    expect(
      nextCharge({ ...input, status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", upcoming: taxed, discountPercent: 35, discountMonths: 1 }),
    ).toMatchObject({ kind: "trial", amountMinor: 1403, exTaxMinor: 1169, recurringMinor: 1499, plusTax: true });
  });

  it("a trial: the end date, then the discounted first payment and the list price that follows", () => {
    expect(
      nextCharge({ ...input, status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", upcoming: unspent, discountPercent: 35, discountMonths: 1 }),
    ).toEqual({
      kind: "trial",
      amountMinor: 8384,
      exTaxMinor: 8384,
      recurringMinor: 12899,
      plusTax: false,
      currency: "usd",
      discountPercent: 35,
      discountMonths: 1,
      dateIso: "2026-12-28T10:00:00.000Z",
    });
  });

  it("a trial with no upcoming invoice falls back to the date alone", () => {
    expect(nextCharge({ ...input, status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", upcoming: null, discountPercent: 35 })).toEqual({
      kind: "trial",
      ...NONE,
      dateIso: "2026-12-28T10:00:00.000Z",
    });
  });

  it("a subscription set to cancel names its last day, with no amount", () => {
    expect(nextCharge({ ...input, cancelAtPeriodEnd: true, upcoming: null })).toEqual({
      kind: "ending",
      ...NONE,
      dateIso: "2026-12-28T10:00:00.000Z",
    });
  });

  it("an active subscription whose upcoming invoice could not be read falls back to the renewal date alone", () => {
    expect(nextCharge({ ...input, upcoming: null })).toEqual({ kind: "charge", ...NONE, dateIso: "2026-12-28T10:00:00.000Z" });
  });

  it("a lapsed plan has no next charge", () => {
    expect(nextCharge({ ...input, planLapsed: true }).kind).toBe("none");
  });
});

describe("summaryModel: the facts the card prints", () => {
  const discount = discountSummary([
    { id: "di_5", source: { type: "coupon", coupon: { id: "co_5", name: "Pro sale", percent_off: 35, duration: "once" } }, promotion_code: null },
  ]);
  const model = {
    viewer: "payer" as const,
    rowPlanKey: "pro" as const,
    displayPlanKey: "pro" as const,
    isPaid: true,
    planLapsed: false,
    status: "active",
    hasStripeSubscription: true,
    cancelAtPeriodEnd: false,
    trialAvailable: false,
    trialDaysLeft: null,
    periodEndIso: "2026-12-28T10:00:00.000Z",
    trialEndIso: null,
    compedUntilIso: null,
    interval: "monthly" as const,
    cards: [{ id: "pm_1", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, isDefault: true, copyIds: ["pm_1"] }],
    cardsUnavailable: false,
    mirrorHasCard: true,
    hasOpenInvoice: false,
    hasOverview: true,
    upcoming: upcomingFrom({ total: 2248, subtotal: 2248, currency: "usd", total_discount_amounts: [], lines: linesOf(subLine(2248)) }),
    discount: null,
    creditMinor: 0,
    currency: "usd",
    orgs: null,
    coveredBy: null,
  };

  it("an active monthly payer: what they pay, the next charge, the card, and the one action", () => {
    const m = summaryModel(model);
    expect(m.youPay).toEqual({ kind: "amount", amountMinor: 2248, currency: "usd", per: "mo", plusTax: false });
    expect(m.next).toMatchObject({ kind: "charge", amountMinor: 2248, recurringMinor: 2248, plusTax: false, discountPercent: null, dateIso: "2026-12-28T10:00:00.000Z" });
    expect(m.card).toEqual({ kind: "card", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
    expect(m.action).toBe("changePlan");
    expect(m.orgs, "hidden until the group listing's helper fills it").toBeNull();
  });

  // I1 (final review): a monthly payer at 14.99 adds a second organisation on day 15. The next invoice carries 7.50 of proration, so its
  // subtotal reads 37.48; the plan recurs at 29.98, and that is what "You pay" must say.
  it("You pay is what the plan recurs at, never the invoice subtotal with a pending proration in it", () => {
    const upcoming = upcomingFrom({
      total: 3748,
      subtotal: 3748,
      currency: "usd",
      lines: { data: [prorationLine(750), subLine(1499), subLine(1499)], has_more: false },
    });
    const m = summaryModel({ ...model, upcoming });
    expect(upcoming.amountMinor, "the premise: the invoice total, proration and all, is the larger figure").toBe(3748);
    expect(m.youPay).toEqual({ kind: "amount", amountMinor: 2998, currency: "usd", per: "mo", plusTax: false });
    expect(m.next.amountMinor, "Next charge stays the true invoice total").toBe(3748);
  });

  it("You pay is unknown, not the subtotal, when Stripe's lines cannot vouch for the recurring amount", () => {
    const capped = upcomingFrom({ total: 3748, subtotal: 3748, currency: "usd", lines: { data: [subLine(1499)], has_more: true } });
    expect(summaryModel({ ...model, upcoming: capped }).youPay).toEqual({ kind: "unknown" });
  });

  // I2 (final review): VAT is on the invoice total only. "You pay" is before tax and says so.
  it("a taxed payer: You pay is the list figure, flagged plus tax, beside a Next charge that carries the tax", () => {
    const upcoming = upcomingFrom({
      total: 1799,
      subtotal: 1499,
      currency: "gbp",
      total_taxes: [{ amount: 300, tax_behavior: "exclusive" }],
      lines: linesOf(subLine(1499)),
    });
    const m = summaryModel({ ...model, upcoming });
    expect(m.youPay).toEqual({ kind: "amount", amountMinor: 1499, currency: "gbp", per: "mo", plusTax: true });
    expect(m.next).toMatchObject({ amountMinor: 1799, plusTax: true, currency: "gbp" });
  });

  it("a trial with no card and an unspent discount: nothing today, the discount percent in the next line, and Add a card", () => {
    const m = summaryModel({
      ...model,
      status: "trialing",
      trialEndIso: "2026-12-28T10:00:00.000Z",
      trialDaysLeft: 14,
      cards: [],
      mirrorHasCard: false,
      discount,
      upcoming: upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }], lines: linesOf(subLine(12899)) }),
    });
    expect(m.youPay.kind).toBe("trial");
    // A "once" coupon covers one payment: the sale's length reaches the card as 1 month (the monthly sentence; a yearly plan reads "first year").
    expect(m.next).toMatchObject({ kind: "trial", amountMinor: 8384, recurringMinor: 12899, discountPercent: 35, discountMonths: 1 });
    expect(m.card).toEqual({ kind: "none", addBeforeIso: "2026-12-28T10:00:00.000Z" });
    expect(m.action).toBe("addCard");
  });

  // Naive walk N2: a trial with NO card on file never states what it costs afterwards, because Stripe has no upcoming invoice to preview for it
  // (the subscription cancels at the trial's end, `invoice_upcoming_none`, proven on the sandbox 2026-12-15). The model then carries the plan's
  // list price for the interval (the component prints it from the catalogue, never from this module), and the sale the subscription holds.
  describe("a no-card trial (no Stripe preview): the price it will cost if a card is added", () => {
    const noCardTrial = {
      ...model,
      status: "trialing",
      trialEndIso: "2026-12-28T10:00:00.000Z",
      trialDaysLeft: 14,
      cards: [],
      mirrorHasCard: false,
      upcoming: null,
      orgs: { onBill: 1, max: 5, placesLeft: 4, unlimited: false, needMoreLine: "none" as const },
    };

    it("carries the interval and currency, no sale, and still no invented amount on the next line", () => {
      const m = summaryModel(noCardTrial);
      expect(m.afterTrial).toEqual({ interval: "monthly", currency: "usd", sale: null });
      expect(m.next).toMatchObject({ kind: "trial", amountMinor: null, dateIso: "2026-12-28T10:00:00.000Z" });
      expect(m.card).toEqual({ kind: "none", addBeforeIso: "2026-12-28T10:00:00.000Z" });
    });

    it("carries the sale the subscription holds (percent and length), as the card-on-file trial sentence does", () => {
      const sale = summaryModel({ ...noCardTrial, discount });
      expect(sale.afterTrial).toEqual({ interval: "monthly", currency: "usd", sale: { percent: 35, months: 1 } });
    });

    it("says nothing where a figure would be a guess: a card is on file, a bigger bill, an unreadable bill, or a sale it cannot size", () => {
      expect(summaryModel({ ...noCardTrial, mirrorHasCard: true }).afterTrial, "a card on file: Stripe's own preview speaks").toBeNull();
      expect(summaryModel({ ...noCardTrial, orgs: { ...noCardTrial.orgs, onBill: 2 } }).afterTrial, "two organisations are billed more than one").toBeNull();
      expect(summaryModel({ ...noCardTrial, orgs: null }).afterTrial, "an unreadable bill").toBeNull();
      expect(summaryModel({ ...noCardTrial, interval: null }).afterTrial, "an interval Stripe did not name").toBeNull();
      const forever = discountSummary([
        { id: "di_f", source: { type: "coupon", coupon: { id: "co_f", name: "Forever", percent_off: 20, duration: "forever" } }, promotion_code: null },
      ]);
      expect(summaryModel({ ...noCardTrial, discount: forever }).afterTrial, "a sale with no stored length").toBeNull();
      // A promo code outside the stored 5-90 percent range would make the sale sentence throw on a page render: no figure, no throw.
      const free = discountSummary([
        { id: "di_h", source: { type: "coupon", coupon: { id: "co_h", name: "Free", percent_off: 100, duration: "once" } }, promotion_code: null },
      ]);
      expect(summaryModel({ ...noCardTrial, discount: free }).afterTrial, "a percent the sale sentences do not take").toBeNull();
      expect(summaryModel({ ...noCardTrial, status: "active", trialEndIso: null }).afterTrial, "not a trial").toBeNull();
    });
  });

  it("a spent discount is not announced in the next line", () => {
    const spent = upcomingFrom({ total: 12899, subtotal: 12899, currency: "usd", total_discount_amounts: [] });
    expect(summaryModel({ ...model, discount, upcoming: spent }).next.discountPercent).toBeNull();
  });

  it("a staff comp (no live subscription, no card): nothing to pay, NO next charge, the no-card-subscription state, and Downgrade", () => {
    const m = summaryModel({ ...model, hasStripeSubscription: false, cards: [], mirrorHasCard: false, upcoming: null, interval: null });
    expect(m.youPay.kind).toBe("nothing");
    expect(m.next.kind, "a comp never prints a renewal it does not have").toBe("none");
    expect(m.noSubscription).toBe(true);
    expect(m.action).toBe("downgrade");
  });

  // Naive walk N6: an organisation taken off a bill with "keep its plan until the period ends" is on its own row with no Stripe subscription and
  // a comp end date. The card read "Next charge None · No card subscription behind this plan": true of the card, silent on the one thing the
  // payer needs, the day the plan stops. That date is the next line, in the cancel-at-period-end shape ("Pro until {date}, then Community").
  it("a ride-out (no live subscription, a comp that ends): the next line is the end date, not None", () => {
    const m = summaryModel({ ...model, hasStripeSubscription: false, cards: [], mirrorHasCard: false, upcoming: null, interval: null, periodEndIso: null, compedUntilIso: "2026-12-29T10:00:00.000Z" });
    expect(m.next).toMatchObject({ kind: "ending", amountMinor: null, dateIso: "2026-12-29T10:00:00.000Z" });
    expect(m.youPay.kind, "still nothing to pay").toBe("nothing");
    expect(m.action).toBe("downgrade");
    // The positive pair: with a LIVE card subscription the comp date is not what the card is about, and the renewal stays the renewal.
    const live = summaryModel({ ...model, compedUntilIso: "2026-12-29T10:00:00.000Z" });
    expect(live.next).toMatchObject({ kind: "charge", dateIso: "2026-12-28T10:00:00.000Z" });
  });

  it("past due prints the failed-payment sentence whether or not an invoice is open to retry", () => {
    expect(summaryModel({ ...model, status: "past_due", hasOpenInvoice: true }).paymentFailed).toBe(true);
    expect(summaryModel({ ...model, status: "past_due", hasOpenInvoice: false }).paymentFailed).toBe(true);
    expect(summaryModel({ ...model }).paymentFailed, "and not while active").toBe(false);
  });

  it("a covered guest owner: who pays, no card, no money, no action", () => {
    const m = summaryModel({ ...model, viewer: "covered", coveredBy: { payerName: "Priya Nair" }, cards: [], upcoming: null, interval: null });
    expect(m.covered).toEqual({ payerName: "Priya Nair" });
    expect(m.youPay.kind).toBe("nothing");
    expect(m.card).toBeNull();
    expect(m.action).toBeNull();
  });

  it("Community: nothing to pay, the card fact says none on file, and the action is Start free trial", () => {
    const m = summaryModel({
      ...model,
      viewer: "community",
      rowPlanKey: "community",
      displayPlanKey: "community",
      isPaid: false,
      hasStripeSubscription: false,
      trialAvailable: true,
      cards: [],
      mirrorHasCard: false,
      upcoming: null,
      interval: null,
      periodEndIso: null,
    });
    expect(m.youPay.kind).toBe("nothing");
    expect(m.next.kind).toBe("none");
    expect(m.card).toEqual({ kind: "none", addBeforeIso: null });
    expect(m.action).toBe("startTrial");
  });
});
