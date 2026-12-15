// <BillingSummary>: the card at the top of Plan & Billing (plan-billing-redesign PR 6, Task 7).
//
// Rendered through react-dom/server (vitest runs `environment: "node"`, no DOM). The model comes from the REAL `summaryModel` fed with
// fixtures shaped like Task 1's measured Stripe preview (a 35 percent sale on a 128.99 annual list invoice reads 83.84, 45.15 off), so the
// producer and this consumer meet. Sentences are expected from the dictionary the component reads; the figures are the literals above.
// Happy path only (owner 12-14). Another sport: N/A, a billing summary has no sport input.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingSummary } from "@/components/billing-summary";
import { discountSummary, upcomingFrom } from "@/lib/billing-manage";
import { summaryModel, type SummaryInput } from "@/lib/billing-summary";
import { formatMinor, proPrice } from "@/lib/currency";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
const dictOf = (l: keyof typeof UI): Dict => ({ ...(enUi as unknown as Dict), ...UI[l] }) as Dict;
const EN = dictOf("en");

/** The markup as a reader gets it: React splits text into spans, and the sentences are what a person reads. */
const plain = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const CARD = { id: "pm_1", brand: "visa", last4: "4242", expMonth: 8, expYear: 2028, isDefault: true, copyIds: ["pm_1"] };
// An upcoming invoice's lines as Stripe returns them: one subscription line at the list price.
const lines = (amount: number) => ({ data: [{ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: false } } }], has_more: false });
const PLAIN = upcomingFrom({ total: 2248, subtotal: 2248, currency: "usd", total_discount_amounts: [], lines: lines(2248) });
const SALE = upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }], lines: lines(12899) });
// The same measured rule on the monthly list invoice (14.99: 35 percent is 5.25 off, so 9.74).
const SALE_MONTHLY = upcomingFrom({ total: 974, subtotal: 1499, currency: "usd", total_discount_amounts: [{ amount: 525 }], lines: lines(1499) });
// A UK payer on the same monthly sale: VAT at 20 percent on 9.74 is 1.95, so the invoice total is 11.69 while the sale's own figures are before tax.
const SALE_MONTHLY_TAXED = upcomingFrom({
  total: 1169,
  subtotal: 1499,
  currency: "gbp",
  total_discount_amounts: [{ amount: 525 }],
  total_taxes: [{ amount: 195, tax_behavior: "exclusive" }],
  lines: lines(1499),
});
const coupon = (duration: "once" | "repeating", months?: number) =>
  discountSummary([
    { id: "di_x", source: { type: "coupon", coupon: { id: "co_x", name: "Pro sale", percent_off: 35, duration, duration_in_months: months } }, promotion_code: null },
  ]);
const SALE_COUPON = discountSummary([
  { id: "di_5", source: { type: "coupon", coupon: { id: "co_5", name: "Pro sale", percent_off: 35, duration: "once" } }, promotion_code: null },
]);

const ACTIVE: SummaryInput = {
  viewer: "payer",
  rowPlanKey: "pro",
  displayPlanKey: "pro",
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
  interval: "monthly",
  cards: [CARD],
  cardsUnavailable: false,
  mirrorHasCard: true,
  hasOpenInvoice: false,
  hasOverview: true,
  upcoming: PLAIN,
  discount: null,
  creditMinor: 0,
  currency: "usd",
  orgs: { onBill: 2, max: 5, placesLeft: 3, unlimited: false, needMoreLine: "none" },
  coveredBy: null,
};

const render = (over: Partial<SummaryInput>, action: React.ReactNode | null = null, locale: keyof typeof UI = "en") =>
  renderToStaticMarkup(<BillingSummary model={summaryModel({ ...ACTIVE, ...over })} dict={dictOf(locale)} locale={locale} action={action} />);

describe("<BillingSummary>: the four facts and the one action", () => {
  it("an active monthly payer: plan, what they pay, the next payment with its amount, the card, and the organisations", () => {
    const html = render({}, <button>Change plan</button>);
    const text = plain(html);
    expect(html).toContain('data-testid="billing-summary"');
    expect(html, "the tour's anchor moved here").toContain('data-tour="billing-plan"');
    expect(html).toContain('<span class="text-xl font-bold text-slate-800">Pro</span>');
    expect(text).toContain("You pay $22.48/mo");
    expect(text, "amount first, then the date").toContain("Next charge $22.48 on Dec 28, 2026");
    expect(text).toContain("Card Visa ending 4242 Expires 08/28");
    expect(text).toContain(t(EN, "billing.summary.orgsOf", { count: 2, max: 5 }));
    for (const id of ["billing-summary-pay", "billing-summary-next", "billing-summary-card", "billing-summary-orgs", "billing-summary-cta"]) {
      expect(html, id).toContain(`data-testid="${id}"`);
    }
    expect(html.match(/<button/g)?.length, "exactly one control in the card").toBe(1);
  });

  it("never says the card is charged: the invoice total is not netted against the credit", () => {
    const text = plain(render({ creditMinor: 1000 }));
    expect(text).not.toMatch(/charged to/i);
    expect(text).toContain(t(EN, "billing.credit", { amount: "$10" }));
  });

  it("a trial with no card: the end date, the discounted first payment, the list price after it, and when to add a card", () => {
    const text = plain(
      render({
        status: "trialing",
        trialEndIso: "2026-12-28T10:00:00.000Z",
        trialDaysLeft: 14,
        interval: "annual",
        cards: [],
        mirrorHasCard: false,
        discount: SALE_COUPON,
        upcoming: SALE,
        orgs: null,
      }),
    );
    // A YEARLY plan reads "first year" (addendum section 5), through Task 3's helper, over Stripe's upcoming-invoice figures.
    expect(text).toContain("Trial ends Dec 28, 2026 · then $83.84 for your first year, then $128.99/yr");
    expect(text).toContain("Includes 35% off");
    expect(text).not.toContain("first payment");
    expect(text).toContain("Nothing today Free until Dec 28, 2026");
    expect(text).toContain("None on file Add one before Dec 28, 2026");
    expect(text).toContain("14 days remaining in trial");
    expect(text, "the organisation fact stays hidden while the model has none").not.toContain("organisations");
  });

  it("the trial sentence reads the sale's length: a yearly plan names its first year, a monthly one its first month or first N payments", () => {
    const trial = { status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", trialDaysLeft: 14, cards: [], mirrorHasCard: false, orgs: null };
    const cases: [string, Partial<SummaryInput>, string][] = [
      ["yearly", { ...trial, interval: "annual", discount: coupon("once"), upcoming: SALE }, "then $83.84 for your first year, then $128.99/yr"],
      ["monthly, one payment", { ...trial, interval: "monthly", discount: coupon("once"), upcoming: SALE_MONTHLY }, "then $9.74 for your first month, then $14.99/mo"],
      [
        "monthly, three payments",
        { ...trial, interval: "monthly", discount: coupon("repeating", 3), upcoming: SALE_MONTHLY },
        "then $9.74 for your first 3 monthly payments, then $14.99/mo",
      ],
    ];
    expect(cases.length, "anti-vacuity: the cases ran").toBe(3);
    for (const [name, over, sentence] of cases) expect(plain(render(over)), name).toContain(`Trial ends Dec 28, 2026 · ${sentence}`);
  });

  // I2 (final review): the first payment and the "then" figure of one sentence are on one basis, before tax, and the sentence says so once. The
  // invoice total (with the VAT) is for Next charge alone, where it is what will be charged.
  it("a taxed trial: the sale sentence's two figures are both before tax and say plus tax; You pay says it too", () => {
    const trial = { status: "trialing" as const, trialEndIso: "2026-12-28T10:00:00.000Z", trialDaysLeft: 14, interval: "monthly" as const, discount: coupon("once"), orgs: null };
    const text = plain(render({ ...trial, upcoming: SALE_MONTHLY_TAXED, currency: "gbp" }));
    expect(text).toContain(`Trial ends Dec 28, 2026 · then £9.74 for your first month, then £14.99/mo ${t(EN, "billing.summary.plusTax")}`);
    expect(text, "the invoice total with its VAT is not a figure of the sentence").not.toContain("£11.69");
    const active = plain(render({ upcoming: SALE_MONTHLY_TAXED, currency: "gbp" }));
    expect(active).toContain(`You pay £14.99/mo ${t(EN, "billing.summary.plusTax")}`);
    expect(active, "Next charge is the true total, VAT included").toContain("Next charge £11.69 on Dec 28, 2026");
  });

  // Final re-review: Stripe's line list can be absent or capped, and then the list price is unknown. The invoice total is DISCOUNTED, so it must
  // never stand in for the "then" figure: the sentence says when the trial ends and prints no amount.
  it("a sale trial whose list price Stripe cannot vouch for prints no 'then' figure, and never the discounted total as one", () => {
    const capped = upcomingFrom({
      total: 8384,
      subtotal: 12899,
      currency: "usd",
      total_discount_amounts: [{ amount: 4515 }],
      lines: { data: lines(12899).data, has_more: true },
    });
    expect(capped.recurringMinor, "premise: the capped list leaves the list price unknown").toBeNull();
    expect(capped.amountMinor, "premise: the invoice total is the discounted figure").toBe(8384);
    const text = plain(
      render({ status: "trialing", trialEndIso: "2026-12-28T10:00:00.000Z", trialDaysLeft: 14, interval: "annual", cards: [], mirrorHasCard: false, discount: SALE_COUPON, upcoming: capped, orgs: null }),
    );
    expect(text).toContain(`Next charge ${t(EN, "billing.summary.trialEnds", { date: "Dec 28, 2026" })}`);
    expect(text, "no 'then' figure at all").not.toContain("then $");
    expect(text, "the discounted total is not printed as a price").not.toContain("$83.84");
    expect(text, "the discount note stays: it is true of the invoice").toContain("Includes 35% off");
  });

  it("an untaxed invoice says no plus tax anywhere", () => {
    expect(plain(render({}))).not.toContain(t(EN, "billing.summary.plusTax"));
  });

  // m1 (final review): the figures are the invoice's, so the symbol is the invoice's currency even when the subscription row says another.
  it("Next charge prints in the invoice's currency, not the row's", () => {
    const gbp = upcomingFrom({ total: 1499, subtotal: 1499, currency: "gbp", lines: lines(1499) });
    const text = plain(render({ upcoming: gbp, currency: "usd" }));
    expect(text).toContain("Next charge £14.99 on Dec 28, 2026");
    expect(text).toContain("You pay £14.99/mo");
  });

  it("a cancelling plan says what ends and when, not a charge", () => {
    const text = plain(render({ cancelAtPeriodEnd: true, upcoming: null, interval: "annual", periodEndIso: "2027-12-07T10:00:00.000Z" }));
    expect(text).toContain("Pro until Dec 7, 2027 — then Community");
    expect(text).toContain("You pay Nothing more Paid through Dec 7, 2027");
  });

  it("a past-due plan prints the failed-payment sentence inside the card", () => {
    const html = render({ status: "past_due", hasOpenInvoice: true }, <button>Retry payment</button>);
    expect(html).toContain('role="alert"');
    expect(plain(html)).toContain(t(EN, "billing.paymentFailed"));
  });

  it("a past-due plan with nothing open to retry still says the payment failed, and offers Update card", () => {
    const html = render({ status: "past_due", hasOpenInvoice: false }, <a href="#payment-methods">Update card</a>);
    expect(html).toContain('role="alert"');
    expect(plain(html)).toContain(t(EN, "billing.paymentFailed"));
  });

  it("a staff comp has no next charge: nothing to pay, None, and the no-card-subscription sentence (never a renewal date)", () => {
    const text = plain(render({ hasStripeSubscription: false, cards: [], mirrorHasCard: false, upcoming: null, interval: null }, <button>Downgrade to Community</button>));
    expect(text).toContain("You pay Nothing");
    expect(text).toContain(`Next charge None ${t(EN, "billing.summary.noSubscription")}`);
    expect(text).not.toContain("Renews");
  });

  // Naive walk N6: an organisation removed from a bill with its plan kept to the period end has no card subscription but a comp that ends.
  it("a ride-out says when the plan stops: 'Pro until {date} — then Community', not None and not a missing card subscription", () => {
    const text = plain(
      render({ hasStripeSubscription: false, cards: [], mirrorHasCard: false, upcoming: null, interval: null, periodEndIso: null, compedUntilIso: "2026-12-29T10:00:00.000Z" }, <button>Downgrade to Community</button>),
    );
    expect(text).toContain(`Next charge ${t(EN, "billing.proUntil", { plan: "Pro", date: "Dec 29, 2026" })}`);
    expect(text).toContain("Next charge Pro until Dec 29, 2026 — then Community");
    expect(text).not.toContain(t(EN, "billing.summary.noSubscription"));
    expect(text).not.toContain("Next charge None");
    expect(text).toContain("You pay Nothing");
  });

  // Naive walk N2: a trial with no card said "Trial ends {date}" and never what it costs afterwards.
  describe("a trial with no card: the price after it", () => {
    const NO_CARD_TRIAL: Partial<SummaryInput> = {
      status: "trialing",
      trialEndIso: "2026-12-28T10:00:00.000Z",
      trialDaysLeft: 14,
      periodEndIso: "2026-12-28T10:00:00.000Z",
      cards: [],
      mirrorHasCard: false,
      upcoming: null,
      orgs: { onBill: 1, max: 5, placesLeft: 4, unlimited: false, needMoreLine: "none" },
    };

    it("names the plan's list price for its interval, and that it needs a card", () => {
      const text = plain(render(NO_CARD_TRIAL, <a href="#payment-methods">Add a card</a>));
      // The figure is the catalogue's own (stripe-plans.json, through proPrice), formatted the way the page formats every price.
      const list = formatMinor(proPrice("monthly", "usd"), "usd", "en");
      expect(proPrice("monthly", "usd"), "the premise: a real price").toBeGreaterThan(0);
      expect(text).toContain(`Next charge Trial ends Dec 28, 2026 · then ${list}/mo if you add a card`);
      expect(text, "the amber add-a-card line is still there").toContain("None on file Add one before Dec 28, 2026");
    });

    it("on a yearly plan it is the yearly price", () => {
      const text = plain(render({ ...NO_CARD_TRIAL, interval: "annual" }));
      expect(text).toContain(`then ${formatMinor(proPrice("annual", "usd"), "usd", "en")}/yr if you add a card`);
    });

    it("with a sale on the subscription it says the first payment and the return to the list price", () => {
      const text = plain(render({ ...NO_CARD_TRIAL, discount: coupon("once") }));
      // 35 percent off the 14.99 monthly list is 5.25 off: 9.74 (the same measured rule as SALE_MONTHLY above).
      expect(text).toContain("Trial ends Dec 28, 2026 · then $9.74 for your first month, then $14.99/mo if you add a card");
    });

    it("with a card on file the sentence is Stripe's own and does not say 'if you add a card'", () => {
      const text = plain(render({ ...NO_CARD_TRIAL, cards: [CARD], mirrorHasCard: true, upcoming: PLAIN }));
      expect(text).toContain("Trial ends Dec 28, 2026 · then $22.48/mo");
      expect(text).not.toContain("if you add a card");
    });
  });

  it("with no action the CTA wrapper is not rendered", () => {
    expect(render({}, null)).not.toContain("billing-summary-cta");
  });
});

describe("<BillingSummary>: Community and the covered viewer", () => {
  it("Community shows nothing to pay and no next payment, with the action the page hands in", () => {
    const html = render(
      { viewer: "community", rowPlanKey: "community", displayPlanKey: "community", isPaid: false, hasStripeSubscription: false, trialAvailable: true, cards: [], mirrorHasCard: false, upcoming: null, interval: null, periodEndIso: null, orgs: null },
      <button>Start free trial</button>,
    );
    const text = plain(html);
    expect(html).toContain('<span class="text-xl font-bold text-slate-800">Community</span>');
    expect(text).toContain("You pay Nothing Community is free");
    expect(html, "no next-payment fact on a free plan").not.toContain("billing-summary-next");
    expect(plain(html.slice(html.indexOf("billing-summary-cta")))).toContain("Start free trial");
  });

  it("a covered guest owner sees who pays, no card, no money and no control; a 43-character name truncates on a min-w-0 chain", () => {
    const payerName = "Priya Nair-Subramanian of the Riverside Club";
    expect(payerName.length).toBeGreaterThanOrEqual(43);
    const html = render({ viewer: "covered", coveredBy: { payerName }, cards: [], upcoming: null, interval: null, orgs: null });
    const text = plain(html);
    expect(text).toContain(t(EN, "billing.billedBy.named", { payer: payerName }));
    expect(text).toContain(`Paid by ${payerName}`);
    for (const absent of ["billing-summary-card", "billing-summary-next", "billing-summary-cta", "<button"]) {
      expect(html, absent).not.toContain(absent);
    }
    // The whole chain from the grid to the truncating span carries min-w-0 (a missing link put 106px of sideways scroll on the page at 320).
    expect(html).toMatch(/<dl class="[^"]*\bmin-w-0\b[^"]*">/);
    expect(html).toContain('<div data-testid="billing-summary-paid-by" class="min-w-0">');
    expect(html).toMatch(/<dd class="min-w-0 [^"]*"><b class="block min-w-0 [^"]*"><span class="block min-w-0 truncate">/);
  });
});

describe("<BillingSummary>: a covered member", () => {
  // m9 (final review): a plain member of a covered organisation read "You pay: Nothing", which says "this organisation pays nothing". They are
  // told the organisation is billed by someone else instead (the guest owner's note, unnamed: nobody but the guest owner is told who pays).
  it("is told the organisation is billed by someone else, with no 'You pay' fact and no name", () => {
    const html = render({ viewer: "covered", coveredBy: { payerName: null }, cards: [], upcoming: null, interval: null, orgs: null });
    const text = plain(html);
    expect(text).toContain(t(EN, "billing.billedBy.unnamed"));
    expect(html).not.toContain("billing-summary-pay");
    expect(text).not.toContain("You pay");
    expect(html, "no empty fact grid").not.toContain("<dl");
  });

  // Final re-review: a Community bill has no payer, so "someone else pays for it" is false there. The sentence says nobody pays, with or without a
  // name, and the payer-centred note ("the card and the invoices sit with whoever pays") is left off.
  it("on a Community bill the sentence says nobody pays, named or not, while a paid bill keeps saying someone else does", () => {
    const community = { viewer: "covered" as const, rowPlanKey: "community" as const, displayPlanKey: "community" as const, isPaid: false, hasStripeSubscription: false, cards: [], upcoming: null, interval: null, orgs: null };
    const cases: [string, string | null][] = [["a member", null], ["a guest owner", "Priya Nair"]];
    expect(cases.length, "anti-vacuity: both viewers ran").toBe(2);
    for (const [who, payerName] of cases) {
      const text = plain(render({ ...community, coveredBy: { payerName } }));
      expect(text, who).toContain("This organisation is on a Community bill — nobody pays for it, and the plan above applies here in full.");
      expect(text, `${who}: nobody is said to pay`).not.toMatch(/someone else pays|they pay for it/);
      expect(text, `${who}: the note about whoever pays is off`).not.toContain(t(EN, "billing.billedBy.note"));
    }
    const paid = plain(render({ viewer: "covered", coveredBy: { payerName: null }, cards: [], upcoming: null, interval: null, orgs: null }));
    expect(paid, "a paid bill (the ACTIVE fixture is Pro) still says someone else pays").toContain("someone else pays for it");
    expect(paid).toContain(t(EN, "billing.billedBy.note"));
  });
});

describe("<BillingSummary>: every language", () => {
  it("prints the trial sentence with no placeholder left over, in all four languages", () => {
    const trial: Partial<SummaryInput> = {
      status: "trialing",
      trialEndIso: "2026-12-28T10:00:00.000Z",
      trialDaysLeft: 14,
      interval: "annual",
      cards: [],
      mirrorHasCard: false,
      discount: SALE_COUPON,
      upcoming: SALE,
    };
    let checked = 0;
    for (const l of ["en", "es", "fr", "nl"] as const) {
      const text = plain(render(trial, null, l));
      expect(text, l).not.toMatch(/\{\w+\}/);
      expect(text, l).toContain("83");
      checked++;
    }
    expect(checked, "anti-vacuity: four languages rendered").toBe(4);
  });
});
