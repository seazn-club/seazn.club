// Payment and invoices (plan-billing-redesign PR 6, Task 14): the right column's first section. Verbatim moves of what the page drew below the
// plan: the card (`#payment-methods`, entry stays in Stripe's iframe, SAQ A) with the "Powered by Stripe" lockup, the billing details, the
// payer's invoices (the latest three, the rest behind the list's expander), and, for anyone who is not the payer, "Your past invoices".
//
// Who sees what (R7, addendum 2.6). The card, the billing details, the current invoices and the lockup are the PAYER's, so only the payer is
// given them. The former payer's own receipts, from when they paid for this group, are a control that viewer has today, so they keep them:
// `pastInvoices` is empty for the current payer and for anyone who never paid here (getFormerPayerInvoices gates it by tenure), so the same
// list draws nothing for them. A section with nothing to show renders NOTHING (no root, no empty frame), so a covered viewer with no receipts
// has no hole in their column.
import { BillingDetailsCard, CardsUnavailableNotice, PaymentMethodsManager } from "@/components/billing-manage";
import { InvoiceList } from "@/components/billing-invoice-list";
import { PoweredByStripe } from "@/components/powered-by-stripe";
import type { InvoiceRow } from "@/lib/billing-manage";
import { t, type Dict, type Locale } from "@/lib/i18n";
import type { BillingOverview } from "@/server/usecases/billing-manage";

/** How many of the payer's invoices show before the expander. */
const PAYER_INVOICES_SHOWN = 3;

export interface PaymentInvoicesSectionProps {
  /** The payer's Stripe read; null for anyone else, and when Stripe could not be asked (the payer's blocks then have nothing to draw). */
  overview: BillingOverview | null;
  /** The subscription's raw status: a trial with no card opens the card form on its own. */
  status: string;
  /** The viewer's own invoices from when they paid for this group (Stripe-hosted; never the current payer's). */
  pastInvoices: InvoiceRow[];
  /** Whether the viewer pays for this group: a covered organisation's viewer is not the payer. */
  isPayer: boolean;
  dict: Dict;
  locale: Locale;
}

export function PaymentInvoicesSection({ overview, status, pastInvoices, isPayer, dict, locale }: PaymentInvoicesSectionProps) {
  const payer = isPayer ? overview : null;
  const hasPast = !isPayer && pastInvoices.length > 0;
  if (!payer && !hasPast) return null;
  return (
    <section id="payment-invoices" className="flex min-w-0 flex-col gap-6">
      {payer && (
        <>
          {/* Payment methods — card entry stays in Stripe's iframe (SAQ A). */}
          <section id="payment-methods" className="card min-w-0 p-5">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
              {t(dict, "billing.paymentMethods")}
            </h2>
            {payer.cardsUnavailable ? (
              <CardsUnavailableNotice />
            ) : (
              <PaymentMethodsManager
                methods={payer.paymentMethods}
                autoOpen={status === "trialing" && payer.paymentMethods.length === 0}
              />
            )}
            {/* Official "Powered by Stripe" lockup on the card-entry surface —
                Stripe's brand policy, linked to stripe.com. */}
            <div className="mt-4 border-t border-slate-100 pt-3">
              <PoweredByStripe variant="blurple" width={110} className="inline-block opacity-70 transition hover:opacity-100" />
            </div>
          </section>

          {/* Billing details — address drives automatic_tax; VAT/GST id prints
              on invoices and flips EU B2B to reverse charge. */}
          <section className="card min-w-0 p-5">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
              {t(dict, "billing.billingDetails")}
            </h2>
            <BillingDetailsCard name={payer.billingName} address={payer.billingAddress} taxIds={payer.taxIds} />
          </section>

          {/* Invoices — Stripe-hosted view/PDF links; we never render documents. */}
          <InvoiceList
            invoices={payer.invoices}
            heading={t(dict, "billing.invoices")}
            initialCount={PAYER_INVOICES_SHOWN}
            dict={dict}
            locale={locale}
          />
        </>
      )}

      {/* A former payer's OWN invoices from when they paid for this group. Scoped to their tenure(s) by getFormerPayerInvoices — never the
          current payer's, whose name/address the PDFs would carry (#privacy). Read-only, same look as the payer's list. */}
      {hasPast && (
        <InvoiceList
          invoices={pastInvoices}
          heading={t(dict, "billing.pastInvoices.title")}
          note={t(dict, "billing.pastInvoices.note")}
          dict={dict}
          locale={locale}
        />
      )}
    </section>
  );
}
