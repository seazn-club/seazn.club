import { asCurrency, formatMinor } from "@/lib/currency";
import { billingDate } from "@/lib/billing-date";
import { discountUnspent, type DiscountSummary, type UpcomingInvoice } from "@/lib/billing-manage";
import { t, type Dict, type Locale } from "@/lib/i18n";

/**
 * The discount line under Your plan's price (plan-billing-redesign PR 6, Task 9; addendum 2026-12-14 section 2.3): "35% off your first
 * payment, applied to your Dec 28, 2026 invoice".
 *
 * It exists only while the discount is UNSPENT, by the one predicate the summary card already reads (`discountUnspent`: a discount is
 * attached AND Stripe's upcoming invoice still carries it). Once an invoice has used it, the line is gone and the page offers the promo
 * link again; when Stripe could not be asked, nothing is announced. Hook-free, so it renders in the server page.
 *
 * The wording follows the coupon: one payment (`once`, or a one-month `repeating`) reads "your first payment"; a longer or open-ended
 * percent coupon reads "off"; an amount coupon names the amount the next invoice really takes off (the invoice's, not the coupon's face
 * value, which a smaller invoice could not use in full).
 */
export function BillingDiscountLine({
  discount,
  upcoming,
  dateIso,
  dict,
  locale,
}: {
  discount: DiscountSummary | null;
  upcoming: UpcomingInvoice | null;
  /** The invoice the discount lands on: the trial's end while the group trials, the period's end otherwise. */
  dateIso: string | null;
  dict: Dict;
  locale: Locale;
}) {
  if (!discount || !upcoming || !dateIso || !discountUnspent(discount, upcoming)) return null;
  const date = billingDate(dateIso, locale);
  const firstPaymentOnly = discount.duration === "once" || (discount.duration === "repeating" && discount.months === 1);
  const text =
    discount.percentOff === null
      ? t(dict, "billing.discount.lineAmount", { amount: formatMinor(upcoming.discountMinor, asCurrency(upcoming.currency), locale), date })
      : t(dict, firstPaymentOnly ? "billing.discount.lineFirst" : "billing.discount.line", { percent: discount.percentOff, date });
  return (
    <p data-testid="discount-line" className="flex items-start gap-2 text-sm text-slate-800">
      <span aria-hidden="true" className="mt-0.5 text-emerald-600">
        ✓
      </span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </p>
  );
}
