// The billing page's summary card: which ONE action a state offers, what the next charge reads, and the model the card renders from
// (plan-billing-redesign PR 6, Task 7; addendum 2026-12-14 section 2.2, whose list of six states is the expected value of every case below).
//
// Happy path only (owner 12-14): one case per state in the addendum's list, plus the covered viewer, then the next-charge figures built from
// fixtures shaped like Task 1's measured Stripe preview (the same literals as lib/__tests__/billing-manage.test.ts: a 35 percent sale on a
// 128.99 list invoice reads 83.84, with 45.15 off). Another sport: N/A, a billing summary has no sport input.
import { describe, expect, it } from "vitest";
import { discountSummary, upcomingFrom } from "@/lib/billing-manage";
import { nextCharge, summaryAction, summaryModel, type SummaryActionId } from "@/lib/billing-summary";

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

describe("nextCharge: amount first, built from Stripe's own upcoming invoice", () => {
  const unspent = upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }] });
  const plain = upcomingFrom({ total: 2248, subtotal: 2248, currency: "usd", total_discount_amounts: [] });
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
    expect(nextCharge(input)).toEqual({ kind: "charge", amountMinor: 2248, listMinor: 2248, discountPercent: null, discountMonths: null, dateIso: "2026-12-28T10:00:00.000Z" });
  });

  it("a trial: the end date, then the discounted first payment and the list price that follows", () => {
    expect(
      nextCharge({ ...input, status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", upcoming: unspent, discountPercent: 35, discountMonths: 1 }),
    ).toEqual({ kind: "trial", amountMinor: 8384, listMinor: 12899, discountPercent: 35, discountMonths: 1, dateIso: "2026-12-28T10:00:00.000Z" });
  });

  it("a trial with no upcoming invoice falls back to the date alone", () => {
    expect(nextCharge({ ...input, status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", upcoming: null, discountPercent: 35 })).toEqual({
      kind: "trial",
      amountMinor: null,
      listMinor: null,
      discountPercent: null,
      discountMonths: null,
      dateIso: "2026-12-28T10:00:00.000Z",
    });
  });

  it("a subscription set to cancel names its last day, with no amount", () => {
    expect(nextCharge({ ...input, cancelAtPeriodEnd: true, upcoming: null })).toEqual({
      kind: "ending",
      amountMinor: null,
      listMinor: null,
      discountPercent: null,
      discountMonths: null,
      dateIso: "2026-12-28T10:00:00.000Z",
    });
  });

  it("an active subscription whose upcoming invoice could not be read falls back to the renewal date alone", () => {
    expect(nextCharge({ ...input, upcoming: null })).toEqual({ kind: "charge", amountMinor: null, listMinor: null, discountPercent: null, discountMonths: null, dateIso: "2026-12-28T10:00:00.000Z" });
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
    interval: "monthly" as const,
    cards: [{ id: "pm_1", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, isDefault: true, copyIds: ["pm_1"] }],
    cardsUnavailable: false,
    mirrorHasCard: true,
    hasOpenInvoice: false,
    hasOverview: true,
    upcoming: upcomingFrom({ total: 2248, subtotal: 2248, currency: "usd", total_discount_amounts: [] }),
    discount: null,
    creditMinor: 0,
    currency: "usd",
    orgs: null,
    coveredBy: null,
  };

  it("an active monthly payer: what they pay, the next charge, the card, and the one action", () => {
    const m = summaryModel(model);
    expect(m.youPay).toEqual({ kind: "amount", amountMinor: 2248, currency: "usd", per: "mo" });
    expect(m.next).toEqual({ kind: "charge", amountMinor: 2248, listMinor: 2248, discountPercent: null, discountMonths: null, dateIso: "2026-12-28T10:00:00.000Z" });
    expect(m.card).toEqual({ kind: "card", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 });
    expect(m.action).toBe("changePlan");
    expect(m.orgs, "hidden until the group listing's helper fills it").toBeNull();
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
      upcoming: upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }] }),
    });
    expect(m.youPay.kind).toBe("trial");
    // A "once" coupon covers one payment: the sale's length reaches the card as 1 month (the monthly sentence; a yearly plan reads "first year").
    expect(m.next).toMatchObject({ kind: "trial", amountMinor: 8384, listMinor: 12899, discountPercent: 35, discountMonths: 1 });
    expect(m.card).toEqual({ kind: "none", addBeforeIso: "2026-12-28T10:00:00.000Z" });
    expect(m.action).toBe("addCard");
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
