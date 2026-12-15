import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ProrationSummary } from "../billing-manage";
import { DictProvider } from "@/components/i18n/dict-provider";
import { formatMinor } from "@/lib/currency";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import type { IntervalPreview } from "@/lib/billing-manage";

// This repo's vitest runs in `node` with no jsdom, so components are asserted
// against their SSR markup (see create-org-form.test.tsx). ProrationSummary is
// pure — it renders straight from its preview prop with no effect — so the
// markup is exactly what ships.

const base: IntervalPreview = {
  interval: "annual",
  trialing: false,
  dueTodayMinor: 0,
  creditMinor: 0,
  newPeriodMinor: 0,
  unusedCreditMinor: 0,
  subtotalMinor: 0,
  taxMinor: 0,
  currency: "gbp",
  newPeriodEnd: "2027-07-22T00:00:00.000Z",
  renewalAmountMinor: 12_500,
  discountPercent: null,
  discountFirstPaymentOnly: false,
  prorationDate: 0,
};

const render = (preview: IntervalPreview, heading = "Switch to yearly billing") =>
  renderToStaticMarkup(
    createElement(ProrationSummary, {
      preview,
      heading,
      actions: createElement("button", null, "Confirm switch"),
      error: null,
    }),
  );

describe("ProrationSummary", () => {
  it("itemizes an upgrade with tax: new period, credit, subtotal, tax, total (the invoice shape)", () => {
    const html = render({
      ...base,
      dueTodayMinor: 10_222,
      newPeriodMinor: 15_000,
      unusedCreditMinor: 6_482,
      subtotalMinor: 8_518,
      taxMinor: 1_704,
    });
    expect(html).toContain("New billing period");
    expect(html).toContain("£150"); // whole pounds render without .00
    expect(html).toContain("Credit for unused time");
    expect(html).toContain("64.82"); // −£64.82 (unicode minus omitted from the match)
    expect(html).toContain("Subtotal");
    expect(html).toContain("£85.18");
    expect(html).toContain("Tax");
    expect(html).toContain("£17.04");
    expect(html).toContain("Charged today");
    expect(html).toContain("£102.22");
    expect(html).toContain("Then renews at");
    expect(html).toContain("£125/yr");
    expect(html).toContain("from Jul 22, 2027");
  });

  it("hides the Subtotal and Tax rows when the customer is not taxed", () => {
    const html = render({
      ...base,
      dueTodayMinor: 8_518,
      newPeriodMinor: 15_000,
      unusedCreditMinor: 6_482,
      subtotalMinor: 8_518,
      taxMinor: 0,
    });
    expect(html).toContain("Charged today");
    expect(html).toContain("£85.18");
    expect(html).not.toContain("Subtotal");
    expect(html).not.toContain(">Tax<");
  });

  it("flips to account credit on a downgrade — no charge today", () => {
    const html = render(
      {
        ...base,
        interval: "monthly",
        dueTodayMinor: 0,
        creditMinor: 8_818,
        newPeriodMinor: 1_250,
        unusedCreditMinor: 10_068,
        subtotalMinor: -8_818,
        taxMinor: 0,
        newPeriodEnd: "2026-08-22T00:00:00.000Z",
        renewalAmountMinor: 1_250,
      },
      "Switch to monthly billing",
    );
    expect(html).toContain("Credit to your balance");
    expect(html).toContain("£88.18");
    expect(html).toContain("this credit pays your future invoices");
    expect(html).not.toContain("Charged today");
    expect(html).toContain("£12.50/mo");
  });

  it("keeps the plain free-trial line while trialing — nothing to prorate", () => {
    const html = render({ ...base, trialing: true });
    expect(html).toContain("free trial");
    expect(html).toContain("£125/yr");
    expect(html).not.toContain("New billing period");
    expect(html).not.toContain("Charged today");
  });
});

describe("ProrationSummary: the first-payment discount and the language of the preview (Task 9, F4)", () => {
  // The sale's 35 percent on a Pro bill, the figures of lib/__tests__/billing-manage.test.ts (128.99 list, 83.84 after the discount).
  const sale: IntervalPreview = { ...base, dueTodayMinor: 8_384, newPeriodMinor: 12_899, subtotalMinor: 8_384, discountPercent: 35, discountFirstPaymentOnly: true };

  it("says the first-payment discount is inside the charged amount when Stripe's preview carries it, and says nothing without it", () => {
    const line = t(enUi, "billing.proration.includesDiscountFirst", { percent: 35 });
    expect(line).toContain("35");
    expect(render({ ...sale, trialing: true })).toContain(line);
    expect(render({ ...sale, trialing: true, discountPercent: null, discountFirstPaymentOnly: false }), "the same preview without a discount").not.toContain(line);
  });

  // m2 (final review): a one-month sale still covers a switch on day 20, after the first payment on day 14. That invoice is the SECOND payment, so
  // it must not say "first-payment"; the discount is real and the plain sentence says so.
  it("a one-month discount on a switch AFTER the trial is the plain discount line, not the first-payment one", () => {
    const first = t(enUi, "billing.proration.includesDiscountFirst", { percent: 35 });
    const plainLine = t(enUi, "billing.proration.includesDiscount", { percent: 35 });
    const html = render({ ...sale, trialing: false });
    expect(sale.discountFirstPaymentOnly, "the premise: the coupon covers one payment").toBe(true);
    expect(html).toContain(plainLine);
    expect(html).not.toContain(first);
  });

  it("calls a discount that lasts longer by its percent only: a forever or repeating promo is not a first-payment discount", () => {
    const first = t(enUi, "billing.proration.includesDiscountFirst", { percent: 35 });
    const plainLine = t(enUi, "billing.proration.includesDiscount", { percent: 35 });
    expect(plainLine, "the two sentences differ, or this test cannot tell them apart").not.toBe(first);
    const html = render({ ...sale, discountFirstPaymentOnly: false });
    expect(html).toContain(plainLine);
    expect(html).not.toContain(first);
  });

  it("says it under the free trial's first charge as well, where that charge is the discounted one", () => {
    const line = t(enUi, "billing.proration.includesDiscountFirst", { percent: 35 });
    expect(render({ ...sale, trialing: true })).toContain(line);
  });

  it("reads the renewal's per-period suffix and date from the active language, not from English", () => {
    const html = renderToStaticMarkup(
      <DictProvider dict={esUi as never} locale="es">
        <ProrationSummary preview={sale} heading="x" actions={null} error={null} />
      </DictProvider>,
    );
    const date = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(sale.newPeriodEnd!));
    const amount = `${formatMinor(12_500, "gbp", "es")}${esUi["billing.perYr"]}`;
    expect(esUi["billing.perYr"], "the suffix is the dictionary's, and differs from English").not.toBe(enUi["billing.perYr"]);
    expect(html.replace(/&nbsp;|\u00a0/g, " ")).toContain(t(esUi, "billing.proration.renews", { amount, date }).replace(/\u00a0/g, " "));
  });
});
