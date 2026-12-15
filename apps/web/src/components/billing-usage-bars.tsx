import Link from "@/components/ui/console-link";
import { t, type Dict } from "@/lib/i18n";
import type { UsageRow } from "@/lib/billing-usage";

/**
 * The five usage meters of Plan & Billing and the one Manage credits link (plan-billing-redesign PR 6, Task 8; addendum 2026-12-14
 * section 2.3). Hook-free and server-rendered: the page builds the rows (`usageRows`, over the counters enforcement counts with and
 * `getLimit`) and the link's address; this only draws them. The page owns the card and its heading, so the same block drops into Your plan
 * (Task 14) without a second card inside it.
 *
 * Each row names its meter and reads "N of M", or "N · no limit" for a plan without a cap. The fill is purple, amber from 90 percent
 * (`tone: "near"`), and an unlimited row draws a dashed empty track instead of a fill, so "no limit" never looks like "no usage". The fill
 * is decorative (`aria-hidden`): the numbers beside it say the same thing in words. The label may be long in es/fr/nl, so it wraps
 * (`min-w-0`) and the figure never does (`shrink-0 whitespace-nowrap`): the figure is what a person reads the row for.
 */
export function BillingUsageBars({
  rows,
  dict,
  manageCreditsHref,
}: {
  rows: UsageRow[];
  dict: Dict;
  /** Credits on its Seazn credits side (`routes.creditsStream`), where the wallet a payer tops up lives. */
  manageCreditsHref: string;
}) {
  return (
    <div data-testid="billing-usage" className="min-w-0">
      <ul className="grid gap-3.5">
        {rows.map((row) => (
          <li key={row.key} data-testid={`billing-usage-${row.key}`} data-tone={row.tone} className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 text-slate-600">{t(dict, `billing.usage.${row.key}`)}</span>
              <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-slate-800">
                {row.limit === null
                  ? `${row.current} · ${t(dict, "billing.usage.noLimit")}`
                  : t(dict, "billing.usage.of", { current: row.current, limit: row.limit })}
              </span>
            </div>
            {row.pct === null ? (
              <div aria-hidden className="mt-1.5 h-1.5 w-full rounded-full border border-dashed border-slate-300" />
            ) : (
              <div aria-hidden className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  data-testid={`billing-usage-${row.key}-fill`}
                  className={`h-full rounded-full ${row.tone === "near" ? "bg-amber-500" : "bg-purple-400"}`}
                  style={{ width: `${row.pct}%` }}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <p className="mt-4 flex min-w-0 flex-wrap items-center gap-x-2 text-sm text-slate-500">
        <span className="min-w-0">{t(dict, "billing.credits.manageNote")}</span>
        <Link
          href={manageCreditsHref}
          data-testid="billing-usage-credits"
          className="inline-flex min-h-11 items-center font-medium text-purple-600 hover:underline md:min-h-0"
        >
          {t(dict, "billing.credits.manage")}
        </Link>
      </p>
    </div>
  );
}
