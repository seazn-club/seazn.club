// In-app billing management core (v3/11) — the pure param builders and
// mappers behind the portal-replacement routes: card-only SetupIntents, the
// interval switch with its pinned proration_date (preview == actual), the
// invoice/payment-method display rows and the lazy renewal re-sync predicate.
import { describe, expect, it } from "vitest";
import { asCurrency } from "@/lib/currency";
import {
  buildAddressUpdateParams,
  buildApplyPromoParams,
  discountSummary,
  discountUnspent,
  discountFirstPaymentOnly,
  previewDiscountFields,
  previewDiscountPercent,
  upcomingFrom,
  taxIdRows,
  buildSetupIntentParams,
  buildIntervalPreviewParams,
  buildIntervalChangeParams,
  summarizeIntervalPreview,
  invoiceRows,
  paymentMethodRows,
  intervalForPrice,
  needsRenewalResync,
  cardRemovalConsequence,
} from "@/lib/billing-manage";

const change = {
  customerId: "cus_1",
  subscriptionId: "sub_1",
  itemId: "si_1",
  priceId: "price_annual",
  // A 3-organisation bill: the swap must RESTATE it, because a price change
  // otherwise resets the item to Stripe's default quantity of 1.
  planQuantity: 3,
  trialing: false,
  prorationDate: 1_770_000_000,
};

describe("buildSetupIntentParams", () => {
  it("is card-only and off_session (no redirect methods, SAQ-A iframe)", () => {
    expect(buildSetupIntentParams("cus_1")).toEqual({
      customer: "cus_1",
      usage: "off_session",
      payment_method_types: ["card"],
    });
  });
});

describe("buildIntervalPreviewParams / buildIntervalChangeParams", () => {
  it("previews an immediate switch with the pinned proration_date", () => {
    const p = buildIntervalPreviewParams(change);
    expect(p.customer).toBe("cus_1");
    expect(p.subscription).toBe("sub_1");
    expect(p.subscription_details).toEqual({
      items: [{ id: "si_1", price: "price_annual", quantity: 3 }],
      proration_behavior: "always_invoice",
      proration_date: change.prorationDate,
    });
  });

  it("applies with the SAME pinned proration_date and expands the SCA secret", () => {
    const p = buildIntervalChangeParams(change);
    expect(p.items).toEqual([{ id: "si_1", price: "price_annual", quantity: 3 }]);
    expect(p.proration_behavior).toBe("always_invoice");
    expect(p.proration_date).toBe(change.prorationDate);
    expect(p.payment_behavior).toBe("allow_incomplete");
    expect(p.expand).toEqual(["latest_invoice.confirmation_secret"]);
  });

  // Stripe rejects the pair outright: "You cannot specify `proration_date`
  // when `billing_cycle_anchor=now`". Both builders shipped it for months —
  // the shape assertions above were happy, because a param object cannot tell
  // you the API refuses it. This is the rule itself, stated once.
  it("never sends billing_cycle_anchor alongside proration_date", () => {
    for (const params of [
      buildIntervalPreviewParams(change).subscription_details as Record<string, unknown>,
      buildIntervalChangeParams(change) as unknown as Record<string, unknown>,
      buildIntervalPreviewParams({ ...change, trialing: true })
        .subscription_details as Record<string, unknown>,
      buildIntervalChangeParams({ ...change, trialing: true }) as unknown as Record<
        string,
        unknown
      >,
    ]) {
      expect(
        params.billing_cycle_anchor !== undefined && params.proration_date !== undefined,
      ).toBe(false);
    }
  });

  it("switches a trialing sub without prorations or anchor reset (nothing paid yet)", () => {
    const trial = { ...change, trialing: true };
    const preview = buildIntervalPreviewParams(trial);
    expect(preview.subscription_details?.proration_behavior).toBe("none");
    expect(preview.subscription_details).not.toHaveProperty("billing_cycle_anchor");
    expect(preview.subscription_details).not.toHaveProperty("proration_date");

    const update = buildIntervalChangeParams(trial);
    expect(update.proration_behavior).toBe("none");
    expect(update).not.toHaveProperty("billing_cycle_anchor");
    expect(update).not.toHaveProperty("proration_date");
    expect(update).not.toHaveProperty("payment_behavior");
  });

  // The extra-organisation rider moves with the plan,
  // in the same call, onto the new cadence's price — quantity restated, since
  // a price change otherwise resets an item to 1.
  it("appends every rider item, with its quantity, after the plan item — in BOTH builders", () => {
    const withRiders = {
      ...change,
      riderItems: [{ id: "si_rider", priceId: "price_rider_annual", quantity: 3 }],
    };
    const items = [
      { id: "si_1", price: "price_annual", quantity: 3 },
      { id: "si_rider", price: "price_rider_annual", quantity: 3 },
    ];
    expect(buildIntervalPreviewParams(withRiders).subscription_details?.items).toEqual(items);
    expect(buildIntervalChangeParams(withRiders).items).toEqual(items);
    // A rider at 0 places is still restated as 0, never dropped to Stripe's 1.
    const zero = { ...change, riderItems: [{ id: "si_rider", priceId: "p", quantity: 0 }] };
    expect(buildIntervalChangeParams(zero).items).toEqual([
      { id: "si_1", price: "price_annual", quantity: 3 },
      { id: "si_rider", price: "p", quantity: 0 },
    ]);
    // …and an empty rider list is the plan item alone.
    expect(buildIntervalChangeParams({ ...change, riderItems: [] }).items).toEqual([
      { id: "si_1", price: "price_annual", quantity: 3 },
    ]);
  });
});

describe("summarizeIntervalPreview", () => {
  const lines = {
    data: [
      { amount: 15_000, period: { end: 1_800_000_000 }, pricing: { price_details: { price: "price_annual" } } },
      { amount: -6_482, period: { end: 1_790_000_000 }, pricing: { price_details: { price: "price_monthly" } } },
    ],
  };

  it("itemizes the breakdown behind the total (the real-invoice shape, VAT included)", () => {
    // £150.00 new period, −£64.82 credit for unused time, £85.18 subtotal,
    // +£17.04 VAT = £102.22 charged today — the invoice this dialog previews.
    const s = summarizeIntervalPreview({
      total: 10_222,
      subtotal: 8_518,
      currency: "gbp",
      lines,
    }, ["price_annual"]);
    expect(s).toEqual({
      dueTodayMinor: 10_222,
      creditMinor: 0,
      newPeriodMinor: 15_000,
      unusedCreditMinor: 6_482,
      subtotalMinor: 8_518,
      taxMinor: 1_704,
      currency: "gbp",
      newPeriodEnd: new Date(1_800_000_000 * 1000).toISOString(),
    });
  });

  it("reports no tax line when the customer is not taxed (total == subtotal)", () => {
    const s = summarizeIntervalPreview({ total: 8_518, subtotal: 8_518, currency: "gbp", lines }, ["price_annual"]);
    expect(s.taxMinor).toBe(0);
    expect(s.dueTodayMinor).toBe(8_518);
  });

  it("negative total = customer credit, nothing due today", () => {
    // Downgrade direction: a big unused-time credit outweighs the new period.
    const s = summarizeIntervalPreview({
      total: -4_500,
      subtotal: -4_500,
      currency: "usd",
      lines: { data: [{ amount: 2_000, period: null }, { amount: -6_500, period: null }] },
    }, ["price_annual"]);
    expect(s.dueTodayMinor).toBe(0);
    expect(s.creditMinor).toBe(4_500);
    expect(s.newPeriodMinor).toBe(2_000);
    expect(s.unusedCreditMinor).toBe(6_500);
  });

  it("yearly -> monthly: the new period ends at the MONTHLY end, not at the credited yearly time (D9-2)", () => {
    // The sandbox's own switch of a 2-org Pro bill with one rider, yearly -> monthly (2026-11-23): the credit lines for unused
    // yearly time end a year out, the new monthly lines a month out. The confirm dialog's "renews on" is the monthly end.
    const monthEnd = 1_798_064_373; // 2026-12-23T22:19:33Z
    const yearEnd = 1_827_008_373; // 2027-11-23T22:19:33Z
    const at = (price: string) => ({ price_details: { price } });
    const s = summarizeIntervalPreview(
      {
        total: -22_800,
        subtotal: -22_800,
        currency: "usd",
        lines: {
          data: [
            { amount: -19_298, period: { end: yearEnd }, pricing: at("price_pro_annual") },
            { amount: -6_399, period: { end: yearEnd }, pricing: at("price_rider_annual") },
            { amount: 2_198, period: { end: monthEnd }, pricing: at("price_pro_monthly") },
            { amount: 699, period: { end: monthEnd }, pricing: at("price_rider_monthly") },
          ],
        },
      },
      ["price_pro_monthly", "price_rider_monthly"],
    );
    expect(s.newPeriodEnd).toBe(new Date(monthEnd * 1000).toISOString());
    expect(s.newPeriodMinor).toBe(2_897);
    expect(s.unusedCreditMinor).toBe(25_697);
  });

  it("monthly -> yearly: neither a still-pending charge on the OLD price nor a credit sets the new period's end (D9-2)", () => {
    // The other direction: the new (yearly) price's own line sets the end. An old-price line that is not a credit (a monthly
    // rider's pending proration, swept onto the switch invoice) and a credit, each ending LATER, do not.
    const yearEnd = 1_827_008_373;
    const at = (price: string) => ({ price_details: { price } });
    const s = summarizeIntervalPreview(
      {
        total: 23_499,
        subtotal: 23_499,
        currency: "usd",
        lines: {
          data: [
            { amount: 19_298, period: { end: yearEnd }, pricing: at("price_pro_annual") },
            { amount: 699, period: { end: yearEnd + 86_400 }, pricing: at("price_rider_monthly") },
            // A credit is never the new period, even on a price the switch moves onto.
            { amount: -100, period: { end: yearEnd + 2 * 86_400 }, pricing: at("price_pro_annual") },
          ],
        },
      },
      ["price_pro_annual"],
    );
    expect(s.newPeriodEnd).toBe(new Date(yearEnd * 1000).toISOString());
  });

  it("tolerates missing line periods and amounts", () => {
    const s = summarizeIntervalPreview({ total: 0, subtotal: 0, currency: "eur", lines: { data: [] } }, ["price_annual"]);
    expect(s.newPeriodEnd).toBeNull();
    expect(s.newPeriodMinor).toBe(0);
    expect(s.unusedCreditMinor).toBe(0);
  });
});

describe("invoiceRows", () => {
  const inv = (over: Record<string, unknown>) => ({
    id: "in_1",
    number: "SZ-0001",
    created: 1_760_000_000,
    total: 2000,
    currency: "usd",
    status: "paid",
    hosted_invoice_url: "https://invoice.stripe.com/i/x",
    invoice_pdf: "https://pay.stripe.com/invoice/x/pdf",
    ...over,
  });

  it("maps display fields and keeps only Stripe-hosted URLs", () => {
    const [row] = invoiceRows([inv({})]);
    expect(row).toEqual({
      id: "in_1",
      number: "SZ-0001",
      createdIso: new Date(1_760_000_000 * 1000).toISOString(),
      totalMinor: 2000,
      currency: "usd",
      status: "paid",
      hostedUrl: "https://invoice.stripe.com/i/x",
      pdfUrl: "https://pay.stripe.com/invoice/x/pdf",
      isOpen: false,
    });
  });

  it("drops drafts, flags open invoices (renewal needing payment), sorts newest first", () => {
    const rows = invoiceRows([
      inv({ id: "in_draft", status: "draft" }),
      inv({ id: "in_old", created: 1_700_000_000 }),
      inv({ id: "in_open", created: 1_765_000_000, status: "open" }),
    ]);
    expect(rows.map((r) => r.id)).toEqual(["in_open", "in_old"]);
    expect(rows[0].isOpen).toBe(true);
  });

  it("nulls missing urls/number instead of leaking undefined", () => {
    const [row] = invoiceRows([
      inv({ number: null, hosted_invoice_url: null, invoice_pdf: undefined }),
    ]);
    expect(row.number).toBeNull();
    expect(row.hostedUrl).toBeNull();
    expect(row.pdfUrl).toBeNull();
  });
});

describe("paymentMethodRows", () => {
  const pm = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    type: "card",
    card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 },
    ...over,
  });

  it("maps card fields and puts the default first", () => {
    const rows = paymentMethodRows([pm("pm_b"), pm("pm_a")], "pm_a");
    expect(rows.map((r) => r.id)).toEqual(["pm_a", "pm_b"]);
    expect(rows[0]).toEqual({
      id: "pm_a",
      brand: "visa",
      last4: "4242",
      expMonth: 12,
      expYear: 2030,
      isDefault: true,
      copyIds: ["pm_a"],
    });
    expect(rows[1].isDefault).toBe(false);
  });

  it("ignores non-card payment methods and handles no default", () => {
    const rows = paymentMethodRows(
      [pm("pm_1"), { id: "pm_sepa", type: "sepa_debit" }],
      null,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].isDefault).toBe(false);
  });
});

describe("cardRemovalConsequence (Task 6C staff card removal — panel confirm copy)", () => {
  it("is a plain detach when other cards remain, regardless of status", () => {
    expect(cardRemovalConsequence(1, "active")).toBe(
      "This card will be detached from the customer.",
    );
    expect(cardRemovalConsequence(2, "trialing")).toBe(
      "This card will be detached from the customer.",
    );
  });

  it("warns the next invoice will fail when it's the last card on an active/past_due sub", () => {
    expect(cardRemovalConsequence(0, "active")).toBe(
      "This is the last card on file — the next invoice will fail.",
    );
    expect(cardRemovalConsequence(0, "past_due")).toBe(
      "This is the last card on file — the next invoice will fail.",
    );
  });

  it("warns of cancellation at trial end instead, when it's the last card on a trialing sub", () => {
    // The pair that proves the branch is REALLY keyed on status: same
    // cardsRemainingAfter (0), different copy.
    expect(cardRemovalConsequence(0, "trialing")).toBe(
      "This is the last card on file — the subscription will cancel at trial end.",
    );
  });
});

describe("asCurrency", () => {
  it("narrows Stripe's plain-string currency to a supported one, usd fallback", () => {
    expect(asCurrency("gbp")).toBe("gbp");
    expect(asCurrency("GBP")).toBe("gbp");
    expect(asCurrency("jpy")).toBe("usd");
    expect(asCurrency(null)).toBe("usd");
  });
});

describe("intervalForPrice", () => {
  const plan = { stripe_price_id_monthly: "price_m", stripe_price_id_annual: "price_y" };

  it("resolves the interval from the plans table price ids", () => {
    expect(intervalForPrice("price_m", plan)).toBe("monthly");
    expect(intervalForPrice("price_y", plan)).toBe("annual");
    expect(intervalForPrice("price_other", plan)).toBeNull();
    expect(intervalForPrice(null, plan)).toBeNull();
  });
});

describe("buildAddressUpdateParams (billing details v3/11)", () => {
  it("maps name + address and drops empty optional lines", () => {
    const p = buildAddressUpdateParams({
      name: "Riverside Club",
      address: {
        line1: "10 Downing St",
        line2: "",
        city: "London",
        state: "",
        postal_code: "SW1A 1AA",
        country: "GB",
      },
    });
    expect(p).toEqual({
      name: "Riverside Club",
      address: { line1: "10 Downing St", city: "London", postal_code: "SW1A 1AA", country: "GB" },
    });
  });

  it("omits name when not provided", () => {
    const p = buildAddressUpdateParams({
      address: { line1: "1 Main St", city: "Delhi", postal_code: "110001", country: "IN" },
    });
    expect("name" in p).toBe(false);
    expect(p.address).toMatchObject({ country: "IN" });
  });
});

describe("taxIdRows", () => {
  it("maps id/type/value and verification status, unverified fallback", () => {
    const rows = taxIdRows([
      { id: "txi_1", type: "gb_vat", value: "GB123456789", verification: { status: "verified" } },
      { id: "txi_2", type: "in_gst", value: "22AAAAA0000A1Z5", verification: null },
    ]);
    expect(rows).toEqual([
      { id: "txi_1", type: "gb_vat", value: "GB123456789", status: "verified" },
      { id: "txi_2", type: "in_gst", value: "22AAAAA0000A1Z5", status: "unverified" },
    ]);
  });
});

describe("discountSummary", () => {
  it("describes a percent-forever coupon with its promo code", () => {
    const s = discountSummary([
      {
        id: "di_1",
        coupon: { id: "co_1", name: "Launch deal", percent_off: 10, duration: "forever" },
        promotion_code: { id: "promo_1", code: "LAUNCH10" },
      },
    ]);
    expect(s).toEqual({
      id: "di_1",
      label: "Launch deal (LAUNCH10)",
      description: "10% off forever",
      percentOff: 10,
      amountOffMinor: null,
      currency: null,
      duration: "forever",
      months: null,
    });
  });

  it("describes an amount-off repeating coupon without a code", () => {
    const s = discountSummary([
      {
        id: "di_2",
        coupon: {
          id: "co_2",
          name: null,
          amount_off: 500,
          currency: "gbp",
          duration: "repeating",
          duration_in_months: 3,
        },
        promotion_code: null,
      },
    ]);
    expect(s?.label).toBe("co_2");
    expect(s?.description).toBe("£5 off for 3 months");
    // The structured facts the billing page renders from, so it never parses `description`.
    expect(s).toMatchObject({
      percentOff: null,
      amountOffMinor: 500,
      currency: "gbp",
      duration: "repeating",
      months: 3,
    });
  });

  it("carries the percentage, the duration and the month count of a first-payment sale coupon", () => {
    const s = discountSummary([
      {
        id: "di_4",
        source: {
          type: "coupon",
          coupon: { id: "co_4", name: "Pro sale", percent_off: 35, duration: "repeating", duration_in_months: 1 },
        },
        promotion_code: null,
      },
    ]);
    expect(s).toMatchObject({ percentOff: 35, amountOffMinor: null, duration: "repeating", months: 1 });
  });

  it("reads the dahlia shape: coupon nested under discount.source", () => {
    // stripe-node v22 pins API 2026-06-24.dahlia, where discount.coupon moved
    // to discount.source.coupon (expand: "discounts.source.coupon").
    const s = discountSummary([
      {
        id: "di_3",
        source: {
          type: "coupon",
          coupon: { id: "co_3", name: null, percent_off: 10, duration: "forever" },
        },
        promotion_code: { id: "promo_3", code: "SEAZN10TEST" },
      },
    ]);
    expect(s).toEqual({
      id: "di_3",
      label: "co_3 (SEAZN10TEST)",
      description: "10% off forever",
      percentOff: 10,
      amountOffMinor: null,
      currency: null,
      duration: "forever",
      months: null,
    });
  });

  it("returns null for empty or string-only discount lists", () => {
    expect(discountSummary([])).toBeNull();
    expect(discountSummary(["di_x"])).toBeNull();
    expect(discountSummary(undefined)).toBeNull();
  });
});

describe("upcomingFrom", () => {
  // A subscription line and a proration line, shaped like a dahlia upcoming invoice's `lines.data[]`.
  const sub = (amount: number) => ({ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: false } } });
  const proration = (amount: number) => ({ amount, parent: { type: "subscription_item_details", subscription_item_details: { proration: true } } });

  it("reads the next charge, the list price and the discount off Stripe's upcoming invoice", () => {
    expect(
      upcomingFrom({
        total: 8384,
        subtotal: 12899,
        currency: "usd",
        total_discount_amounts: [{ amount: 4515 }],
        lines: { data: [sub(12899)], has_more: false },
      }),
    ).toEqual({
      amountMinor: 8384,
      listMinor: 12899,
      recurringMinor: 12899,
      exTaxMinor: 8384,
      taxMinor: 0,
      discountMinor: 4515,
      currency: "usd",
    });
  });

  it("sums every discount entry, and reads a missing or null list as no discount", () => {
    expect(
      upcomingFrom({ total: 7000, subtotal: 10000, currency: "eur", total_discount_amounts: [{ amount: 2000 }, { amount: 1000 }] })
        .discountMinor,
    ).toBe(3000);
    expect(upcomingFrom({ total: 10000, subtotal: 10000, currency: "eur" }).discountMinor).toBe(0);
    expect(upcomingFrom({ total: 10000, subtotal: 10000, currency: "eur", total_discount_amounts: null }).discountMinor).toBe(0);
  });

  // I1 (final review): a mid-month add on a monthly bill leaves a proration on the NEXT invoice, so its subtotal is not what the plan recurs
  // at. 2 x 14.99 recurs at 29.98; the invoice subtotal reads 37.48 with a 7.50 proration in it.
  it("the recurring amount is the subscription's own lines, never a proration riding on the invoice", () => {
    const got = upcomingFrom({
      total: 3748,
      subtotal: 3748,
      currency: "usd",
      lines: { data: [proration(750), sub(1499), sub(1499)], has_more: false },
    });
    expect(got.listMinor, "the invoice's subtotal still includes the proration").toBe(3748);
    expect(got.recurringMinor).toBe(2998);
  });

  it("the recurring amount is unknown (null), not guessed, when the line list is capped, absent or holds no subscription line", () => {
    const capped = upcomingFrom({ total: 3748, subtotal: 3748, currency: "usd", lines: { data: [sub(1499)], has_more: true } });
    expect(capped.recurringMinor).toBeNull();
    expect(upcomingFrom({ total: 1499, subtotal: 1499, currency: "usd" }).recurringMinor).toBeNull();
    expect(upcomingFrom({ total: 750, subtotal: 750, currency: "usd", lines: { data: [proration(750)], has_more: false } }).recurringMinor).toBeNull();
  });

  // I2 (final review): the invoice total carries exclusive tax, the subtotal and the recurring lines do not. The tax is Stripe's own
  // `total_taxes`, and only an EXCLUSIVE entry is added on top of a list figure.
  it("carries the exclusive tax Stripe added, and the total without it", () => {
    const got = upcomingFrom({
      total: 1799,
      subtotal: 1499,
      currency: "gbp",
      total_taxes: [{ amount: 300, tax_behavior: "exclusive" }],
      lines: { data: [sub(1499)], has_more: false },
    });
    expect(got.amountMinor).toBe(1799);
    expect(got.taxMinor).toBe(300);
    expect(got.exTaxMinor).toBe(1499);
  });

  it("an inclusive tax is already inside every figure, so it is no \"plus tax\"; a null tax list is no tax", () => {
    expect(upcomingFrom({ total: 1499, subtotal: 1499, currency: "gbp", total_taxes: [{ amount: 250, tax_behavior: "inclusive" }] }).taxMinor).toBe(0);
    expect(upcomingFrom({ total: 1499, subtotal: 1499, currency: "gbp", total_taxes: null }).taxMinor).toBe(0);
  });
});

describe("discountUnspent", () => {
  const discount = discountSummary([
    {
      id: "di_5",
      source: { type: "coupon", coupon: { id: "co_5", name: "Pro sale", percent_off: 35, duration: "once" } },
      promotion_code: null,
    },
  ]);
  const unspent = upcomingFrom({ total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }] });
  const spent = upcomingFrom({ total: 12899, subtotal: 12899, currency: "usd", total_discount_amounts: [] });

  it("is true while a discount is attached and the next invoice still carries it", () => {
    expect(discount).not.toBeNull();
    expect(discountUnspent(discount, unspent)).toBe(true);
  });

  it("is false once the next invoice no longer carries it, or when nothing is attached or the invoice is unknown", () => {
    expect(discountUnspent(discount, spent)).toBe(false);
    expect(discountUnspent(null, unspent)).toBe(false);
    expect(discountUnspent(discount, null)).toBe(false);
  });
});

describe("previewDiscountPercent (the interval switch's confirm panel)", () => {
  // The same fixtures as `discountUnspent` above: a 35 percent sale on a 128.99 list invoice reads 83.84, with 45.15 off.
  const percent = discountSummary([
    { id: "di_5", source: { type: "coupon", coupon: { id: "co_5", name: "Pro sale", percent_off: 35, duration: "once" } }, promotion_code: null },
  ]);
  const amount = discountSummary([
    { id: "di_6", source: { type: "coupon", coupon: { id: "co_6", name: "Five off", amount_off: 500, currency: "usd", duration: "once" } }, promotion_code: null },
  ]);
  const carries = { total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }] };
  const plain = { total: 12899, subtotal: 12899, currency: "usd", total_discount_amounts: [] };

  it("reads the coupon's percent when the previewed invoice really carries the discount", () => {
    expect(percent?.percentOff).toBe(35);
    expect(previewDiscountPercent(percent, carries)).toBe(35);
  });

  it("is null when the previewed invoice carries no discount, when nothing is attached, and for an amount coupon (no percent to say)", () => {
    expect(previewDiscountPercent(percent, plain)).toBeNull();
    expect(previewDiscountPercent(null, carries)).toBeNull();
    expect(amount?.amountOffMinor).toBe(500);
    expect(previewDiscountPercent(amount, carries)).toBeNull();
  });
});

describe("discountFirstPaymentOnly and previewDiscountFields (one wording rule for the line and the switch panel)", () => {
  const coupon = (c: Record<string, unknown>) =>
    discountSummary([{ id: "di_7", source: { type: "coupon", coupon: { id: "co_7", name: "Sale", percent_off: 35, ...c } }, promotion_code: null }])!;
  const carries = { total: 8384, subtotal: 12899, currency: "usd", total_discount_amounts: [{ amount: 4515 }] };
  const plain = { total: 12899, subtotal: 12899, currency: "usd", total_discount_amounts: [] };

  it("is one payment for once and for a one-month repeating coupon, and not for a longer repeating, a forever, or an unsaid duration", () => {
    expect(discountFirstPaymentOnly(coupon({ duration: "once" }))).toBe(true);
    expect(discountFirstPaymentOnly(coupon({ duration: "repeating", duration_in_months: 1 }))).toBe(true);
    expect(discountFirstPaymentOnly(coupon({ duration: "repeating", duration_in_months: 3 }))).toBe(false);
    expect(discountFirstPaymentOnly(coupon({ duration: "forever" }))).toBe(false);
  });

  it("hands the switch panel the percent AND whether it is a first-payment discount; a spent or absent discount is neither", () => {
    expect(previewDiscountFields(coupon({ duration: "once" }), carries)).toEqual({ discountPercent: 35, discountFirstPaymentOnly: true });
    expect(previewDiscountFields(coupon({ duration: "forever" }), carries)).toEqual({ discountPercent: 35, discountFirstPaymentOnly: false });
    expect(previewDiscountFields(coupon({ duration: "once" }), plain)).toEqual({ discountPercent: null, discountFirstPaymentOnly: false });
    expect(previewDiscountFields(null, carries)).toEqual({ discountPercent: null, discountFirstPaymentOnly: false });
  });
});

describe("buildApplyPromoParams", () => {
  it("targets the promotion code id in the discounts array", () => {
    expect(buildApplyPromoParams("promo_123")).toEqual({
      discounts: [{ promotion_code: "promo_123" }],
    });
  });
});

describe("needsRenewalResync (webhook-optional self-heal)", () => {
  const past = new Date(Date.now() - 86_400_000).toISOString();
  const future = new Date(Date.now() + 86_400_000).toISOString();
  const sub = (over: Record<string, unknown>) => ({
    status: "active",
    current_period_end: future,
    stripe_subscription_id: "sub_1",
    ...over,
  });

  it("resyncs a past_due sub (payment may have completed off-site)", () => {
    expect(needsRenewalResync(sub({ status: "past_due" }))).toBe(true);
  });

  it("resyncs when the mirrored period end is in the past (missed renewal webhook)", () => {
    expect(needsRenewalResync(sub({ current_period_end: past }))).toBe(true);
    expect(needsRenewalResync(sub({ status: "trialing", current_period_end: past }))).toBe(true);
  });

  it("stays quiet for healthy, canceled, or non-Stripe subs", () => {
    expect(needsRenewalResync(sub({}))).toBe(false);
    expect(needsRenewalResync(sub({ status: "canceled", current_period_end: past }))).toBe(false);
    expect(
      needsRenewalResync(sub({ stripe_subscription_id: null, current_period_end: past })),
    ).toBe(false);
    expect(needsRenewalResync(null)).toBe(false);
  });
});
