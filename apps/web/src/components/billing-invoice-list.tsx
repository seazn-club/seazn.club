import { asCurrency, formatMinor } from "@/lib/currency";
import { t, type Locale } from "@/lib/i18n";
import type { Dict } from "@/lib/i18n-constants";
import type { InvoiceRow } from "@/lib/billing-manage";

function fmtDate(iso: string, locale: Locale) {
  return new Date(iso).toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** One invoice row: date, number, amount and status on the left; Pay now, View and PDF on the right. */
function InvoiceRowItem({ inv, dict, locale }: { inv: InvoiceRow; dict: Dict; locale: Locale }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-slate-600">{fmtDate(inv.createdIso, locale)}</span>
        {inv.number && <span className="hidden text-slate-400 sm:inline">{inv.number}</span>}
        <span className="font-medium text-slate-800">{formatMinor(inv.totalMinor, asCurrency(inv.currency))}</span>
        <span
          className={`badge ${
            inv.status === "paid"
              ? "bg-green-100 text-green-700"
              : inv.isOpen
                ? "bg-amber-100 text-amber-700"
                : "bg-slate-100 text-slate-500"
          }`}
        >
          {inv.status}
        </span>
      </div>
      <div className="flex items-center gap-3 text-xs">
        {inv.isOpen && inv.hostedUrl && (
          <a href={inv.hostedUrl} target="_blank" rel="noreferrer" className="font-semibold text-amber-700 hover:underline">
            {t(dict, "billing.payNow")} ↗
          </a>
        )}
        {inv.hostedUrl && (
          <a href={inv.hostedUrl} target="_blank" rel="noreferrer" className="text-purple-600 hover:underline">
            {t(dict, "billing.view")} ↗
          </a>
        )}
        {inv.pdfUrl && (
          <a href={inv.pdfUrl} className="text-purple-600 hover:underline">
            PDF
          </a>
        )}
      </div>
    </li>
  );
}

/**
 * Stripe-hosted invoice list — view/PDF links only; we never render the
 * documents ourselves. Shared by the payer's invoice section and the
 * former-payer "past invoices" view so both look and behave identically.
 * Renders nothing when the list is empty.
 *
 * `initialCount` (the payer's list passes 3) keeps the latest rows in view and tucks the rest behind a native `<details>` expander, which
 * needs no script and is a real control to a keyboard. Left off, every row shows (the past-invoices use). A list no longer than the count
 * has no expander.
 */
export function InvoiceList({
  invoices,
  heading,
  note,
  initialCount,
  dict,
  locale,
}: {
  invoices: InvoiceRow[];
  heading: string;
  /** Optional muted line under the heading (e.g. why a former payer sees these). */
  note?: string;
  /** How many rows show before the expander; absent means all of them. */
  initialCount?: number;
  dict: Dict;
  locale: Locale;
}) {
  if (invoices.length === 0) return null;
  const shown = initialCount === undefined ? invoices : invoices.slice(0, initialCount);
  const folded = invoices.slice(shown.length);
  return (
    <section className="card min-w-0 p-5">
      <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
        {heading}
      </h2>
      {note && <p className="mb-3 text-xs text-slate-500">{note}</p>}
      <ul className="divide-y divide-slate-100">
        {shown.map((inv) => (
          <InvoiceRowItem key={inv.id} inv={inv} dict={dict} locale={locale} />
        ))}
      </ul>
      {folded.length > 0 && (
        <details data-testid="invoices-all" className="border-t border-slate-100">
          <summary className="min-h-[44px] cursor-pointer list-none py-2.5 text-xs font-semibold text-purple-600 hover:underline [&::-webkit-details-marker]:hidden">
            {t(dict, "billing.invoices.earlier", { n: folded.length })}
          </summary>
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {folded.map((inv) => (
              <InvoiceRowItem key={inv.id} inv={inv} dict={dict} locale={locale} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
