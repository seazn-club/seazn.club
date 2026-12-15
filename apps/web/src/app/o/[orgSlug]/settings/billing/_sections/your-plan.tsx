// Your plan (plan-billing-redesign PR 6, Task 14): the left column's first section. Verbatim moves of what Tasks 7 to 9 mounted on the billing
// page: the plan card (the price line, the discount still to come, the interval switch, Cancel / Keep / Retry / Downgrade, the promo link),
// the five usage meters with their one "Manage credits" link, and, for a viewer on Community (or a lapsed paid plan), the Pro upgrade card
// with its two price tiles. The page fetches everything; this takes it already read and decides only which of its own pieces to draw.
//
// `id="your-plan"` is the section's own anchor, on the root: the summary's "Change plan" lands here, and the root is always drawn because the
// meters are read-only information every viewer gets, a covered guest owner included. `#upgrade` stays on the upgrade card (the summary's
// "Subscribe to restore" anchors it).
import { UpgradeButton, DowngradeButton } from "@/components/billing-actions";
import {
  CancelSubscriptionButton,
  PlanIntervalSwitcher,
  PromoCodeLink,
  ResumeSubscriptionButton,
  RetryPaymentButton,
} from "@/components/billing-manage";
import { BillingUsageBars } from "@/components/billing-usage-bars";
import { BillingDiscountLine } from "@/components/billing-discount-line";
import { Tip } from "@/components/ui/tip";
import type { SummaryModel, SummaryViewer } from "@/lib/billing-summary";
import type { UsageRow } from "@/lib/billing-usage";
import type { communityPlanRows, proPlanRows, PlanRow } from "@/lib/billing-plan-rows";
import { asCurrency, formatMinor, proPrice, type Currency } from "@/lib/currency";
import { proAfterTrialLine, proFirstPaymentLine } from "@/lib/discount-pro-copy";
import { t, type Dict, type Locale } from "@/lib/i18n";
import type { PlanKey } from "@/lib/types";
import { routes } from "@/lib/routes";
import type { BillingOverview } from "@/server/usecases/billing-manage";

/** The Pro card's tile buttons' accessible names ("Start free trial, yearly"): the summary's action prints the same visible words, so each tile
 *  says which interval it buys. Literal keys, so the dictionary checks can see every one. */
const TILE_BUTTON_NAME = {
  annual: { trial: "billing.cta.startTrialYearly", pro: "billing.cta.goProYearly" },
  monthly: { trial: "billing.cta.startTrialMonthly", pro: "billing.cta.goProMonthly" },
} as const;

/** What the upgrade card quotes, all read by the page: both plans' card rates, their figure rows, the Pro sale a checkout would give this bill
 *  (percent and length), and whether a trial is still on offer. Null when the viewer is not shown the card. */
export interface UpgradeOffer {
  fees: { community: string | null; pro: string | null };
  rows: { community: ReturnType<typeof communityPlanRows>; pro: ReturnType<typeof proPlanRows> } | null;
  proSale: { percent: number; months: number } | null;
  trialAvailable: boolean;
  currency: Currency;
}

export interface YourPlanSectionProps {
  orgSlug: string;
  dict: Dict;
  locale: Locale;
  /** Who is looking (the summary's own verdict): the payer of a paid plan, the payer of a free one, or anyone who does not pay. */
  viewer: SummaryViewer;
  /** The summary model the page built: its `action` decides which controls the summary already carries, and `youPay` is the price line. */
  summary: SummaryModel;
  planKey: PlanKey;
  /** The subscription's raw status (`past_due`, `trialing`, ...). */
  status: string;
  cancelling: boolean;
  /** A LIVE Stripe subscription (`hasLiveSubscription`): a comped Pro has none and gets the in-app downgrade instead. */
  hasStripeSubscription: boolean;
  periodEndIso: string | null;
  trialEndIso: string | null;
  /** The payer's Stripe read; null for a viewer who is not the payer, or when Stripe could not be asked. */
  overview: BillingOverview | null;
  usage: UsageRow[];
  upgrade: UpgradeOffer | null;
}

/** The Pro upgrade card: the two plans side by side and Pro's two price tiles. Shown on Community, and also when a paid plan has LAPSED (raw
 *  pro, resolver says community) so a lapsed payer has a way back. */
function UpgradeToPro({ upgrade, dict }: { upgrade: UpgradeOffer; dict: Dict }) {
  const { fees: upgradeFees, rows: upgradeRows, proSale, trialAvailable, currency } = upgrade;
  const figureRow = (row: PlanRow | null | undefined) => (row ? <li>✓ {t(dict, row.key, row.vars)}</li> : null);
  return (
    <section id="upgrade" className="card min-w-0 p-5">
      <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
        {t(dict, "billing.upgradeToPro")}
      </h2>
      {/* Stacks under `xs` — two 160px columns don't fit a 375px phone. */}
      <div className="mb-5 grid gap-3 text-sm xs:grid-cols-2">
        <div className="rounded-xl border border-slate-200 p-4">
          <p className="mb-1 font-semibold text-slate-700">Community</p>
          <p className="text-2xl font-bold text-slate-800">
            {t(dict, "billing.plan.free")}
          </p>
          <ul className="mt-3 space-y-1 text-slate-500">
            {figureRow(upgradeRows?.community.f1)}
            {figureRow(upgradeRows?.community.f2)}
            {figureRow(upgradeRows?.community.f3)}
            {upgradeFees.community !== null && (
              <li>✓ {t(dict, "billing.community.f4", { fee: upgradeFees.community })}</li>
            )}
            <li className="text-slate-300">✗ {t(dict, "billing.community.f5")}</li>
            <li className="text-slate-300">✗ {t(dict, "billing.community.f6")}</li>
            <li className="text-slate-300">✗ {t(dict, "billing.community.f7")}</li>
          </ul>
        </div>
        <div data-testid="pro-card" className="min-w-0 rounded-xl border-2 border-purple-500 bg-purple-50 p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <p className="font-semibold text-purple-700">Pro</p>
            {/* The sale, said once on the card: its percent and who it is for. Lime on night, as the chip is everywhere else. */}
            {proSale !== null && (
              <span className="flex flex-wrap items-center gap-1.5">
                <span
                  data-testid="discount-chip"
                  className="inline-flex items-center whitespace-nowrap rounded-full bg-lime-400 px-2 py-1 text-[11px] font-bold leading-none text-night"
                >
                  {t(dict, "discount.chip", { percent: proSale.percent })}
                </span>
                <span className="inline-flex items-center whitespace-nowrap rounded-full bg-white px-2 py-1 text-[11px] font-semibold leading-none text-purple-700 ring-1 ring-purple-200">
                  {t(dict, "discount.newSubscribers")}
                </span>
              </span>
            )}
          </div>
          {/* Two price tiles, the yearly one first (annual leads, v3/07 §4). Each carries its price with /yr or /mo, and its own buy
              button (purple: only the summary's is lime). On sale a tile says the first payment and the return to the list price; with
              no sale it prints the list price. */}
          <div className="grid min-w-0 gap-3">
            {(["annual", "monthly"] as const).map((interval) => (
              <div
                key={interval}
                data-testid={`pro-tile-${interval}`}
                className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-purple-200 bg-white p-3"
              >
                <p className="text-xs font-semibold text-purple-700">
                  {t(dict, interval === "annual" ? "billing.tile.yearly" : "billing.tile.monthly")}
                </p>
                {proSale !== null ? (
                  <p data-testid={`pro-tile-${interval}-price`} data-pro-sale-line className="text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">
                    {proFirstPaymentLine({ dict, interval, currency, percent: proSale.percent, months: proSale.months })}
                  </p>
                ) : (
                  <p data-testid={`pro-tile-${interval}-price`} className="text-2xl font-bold text-slate-800">
                    {/* price-site: list the no-sale branch of the proSale ternary above, so list is what is charged */}
                    {formatMinor(proPrice(interval, currency), currency)}
                    <span className="text-base font-normal text-slate-500">{t(dict, interval === "annual" ? "billing.perYr" : "billing.perMo")}</span>
                  </p>
                )}
                {interval === "annual" && (
                  <>
                    <p className="text-xs text-slate-600">
                      {/* price-site: list the plan's own monthly equivalent of the yearly price, stated beside the sale on purpose */}
                      {formatMinor(Math.round(proPrice("annual", currency) / 12), currency)}
                      {t(dict, "billing.perMoBilledYearly")}
                    </p>
                    <p className="text-xs text-emerald-700">{t(dict, "billing.annualSaves")}</p>
                  </>
                )}
                <div className="mt-auto pt-1">
                  <UpgradeButton
                    interval={interval}
                    label={trialAvailable ? t(dict, "billing.cta.startTrial") : t(dict, "billing.cta.goPro")}
                    ariaLabel={t(dict, TILE_BUTTON_NAME[interval][trialAvailable ? "trial" : "pro"])}
                    ghost={interval === "monthly"}
                  />
                </div>
              </div>
            ))}
          </div>
          <ul className="mt-3 space-y-1 text-slate-700">
            {figureRow(upgradeRows?.pro.f1)}
            {figureRow(upgradeRows?.pro.f2)}
            {upgradeFees.pro !== null && <li>✓ {t(dict, "billing.pro.f3", { fee: upgradeFees.pro })}</li>}
            <li>✓ {t(dict, "billing.pro.f4")}</li>
            <li>✓ {t(dict, "billing.pro.f5")}</li>
            <li>✓ {t(dict, "billing.pro.f6")}</li>
            <li>✓ {t(dict, "billing.pro.f7")}</li>
          </ul>
          <p className="mt-3 text-xs text-slate-600">
            {trialAvailable ? t(dict, "billing.trialCopy.available") : t(dict, "billing.trialCopy.used")}
          </p>
          {/* Eligible implies the trial is still available (both read `trial_used_at`), but the line is asked of the trial itself: it says
              the discount lands on the first payment AFTER the trial, so it is only true where a trial comes first. */}
          {proSale !== null && trialAvailable && (
            <p data-testid="pro-sale-trial" className="mt-1 text-xs text-slate-600">
              {proAfterTrialLine({ dict, months: proSale.months })}
            </p>
          )}
        </div>
        {/* The Pro Plus card that used to sit here is gone with the
            plan (entitlements v18, V393) — Pro is the top of this
            ladder now; W3 owns the redesigned Contact-us strip. */}
      </div>
      {/* The second "Pro Plus goes straight to checkout" button row
          that used to sit here is gone with the plan (entitlements
          v18, V393); Pro's two tiles above carry the only self-serve
          checkout buttons now. */}
    </section>
  );
}

export function YourPlanSection({
  orgSlug,
  dict,
  locale,
  viewer,
  summary,
  planKey,
  status,
  cancelling,
  hasStripeSubscription,
  periodEndIso,
  trialEndIso,
  overview,
  usage,
  upgrade,
}: YourPlanSectionProps) {
  const isPayerOfPaidPlan = viewer === "payer";
  // Which of Your plan's controls are on the page. The failed-payment retry normally lives in the summary; it stays here only when a
  // cancelling subscription is also past due (the summary then carries Keep Pro, and Retry must not become unreachable).
  const managesPlan = isPayerOfPaidPlan && hasStripeSubscription;
  const showRetryInPlan = status === "past_due" && !!overview?.hasOpenInvoice && summary.action !== "retryPayment";
  const showDowngradeInPlan = isPayerOfPaidPlan && !hasStripeSubscription && summary.action !== "downgrade";
  const showSwitcher = !!overview?.interval && !cancelling && status !== "past_due";
  const showCancel = !cancelling && status !== "past_due";
  const showResume = cancelling && summary.action !== "keepPlan";
  const planCardHasControls =
    showDowngradeInPlan || (managesPlan && (showRetryInPlan || showSwitcher || showCancel || showResume || !!overview));

  return (
    <section id="your-plan" className="flex min-w-0 flex-col gap-6">
      {/* The plan card: what the summary does not carry. The price it is paying, the discount still to come, and the controls (the interval
          switch, Cancel, the promo link, the failed-payment retry when the summary is not carrying it, Downgrade when the summary is not), each
          ONCE on the page. A viewer with none of them has no card at all rather than an empty one. */}
      {planCardHasControls && (
      <section className="card min-w-0 p-5">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
          {t(dict, "billing.yourPlan")}
          {/* A subscription can cover several organisations, so "your plan"
              is a property of the GROUP, not of this org alone. The chip is
              what stops that reading as a per-org plan. */}
          <Tip id="billing.groups" className="ml-1 align-middle" small />
        </h2>

        {/* Downgrade stays here only while the summary is not carrying it. NOT gated on !planLapsed: a departed/canceled org (dead
            id) resolves community so planLapsed is true, yet it must still offer Downgrade to clean up. A lapsed TRIAL keeps a live
            Stripe sub, so !hasStripeSubscription already hides Downgrade there. */}
        {showDowngradeInPlan && <DowngradeButton />}

        {/* In-app plan management (v3/11) — no Stripe portal. */}
        {managesPlan && (
          <div className="flex min-w-0 flex-col gap-4">
            {/* The price line: what the plan costs per period, Stripe's own list amount (the summary's "You pay"), so the switch
                below is read against it. Absent when Stripe could not be asked, and while a trial or cancellation says something else. */}
            {summary.youPay.kind === "amount" && (
              <div data-testid="your-plan-price" className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-3 text-sm">
                <span className="min-w-0 text-slate-600">{t(dict, "billing.summary.youPay")}</span>
                <b className="whitespace-nowrap font-semibold tabular-nums text-slate-800">
                  {formatMinor(summary.youPay.amountMinor, asCurrency(summary.youPay.currency), locale)}
                  {t(dict, summary.youPay.per === "yr" ? "billing.perYr" : "billing.perMo")}
                  {summary.youPay.plusTax && ` ${t(dict, "billing.summary.plusTax")}`}
                </b>
              </div>
            )}
            {/* The discount still to come, from Stripe's upcoming invoice; gone once an invoice has used it. It lands on the trial's
                end while the group trials, and on the period's end otherwise. */}
            {overview && (
              <BillingDiscountLine
                discount={overview.discount}
                upcoming={overview.upcoming}
                dateIso={status === "trialing" ? (trialEndIso) : (periodEndIso)}
                dict={dict}
                locale={locale}
              />
            )}
            {/* The failed-payment sentence is the summary's (it prints whenever the subscription is past due); only the button stays here. */}
            {showRetryInPlan && <RetryPaymentButton />}
            <div className="flex flex-wrap items-center gap-3">
              {showSwitcher && overview?.interval && <PlanIntervalSwitcher current={overview.interval} />}
              {showResume && <ResumeSubscriptionButton planKey={planKey} />}
              {showCancel && <CancelSubscriptionButton periodEnd={periodEndIso} planKey={planKey} />}
            </div>
            {/* The promo code is a quiet link at the foot, and is offered only while NO discount is attached: a code REPLACES whatever the
                subscription carries, so it must not be offered over a sale (a cancelling payer has no upcoming invoice, yet still carries the
                sale). The server refuses the same case (`applyPromoCode`, `promo_discount_active`), so the link and the refusal agree. */}
            {overview && !overview.discount && <PromoCodeLink />}
            {/* The Pro -> Pro Plus upsell (PlanKeySwitcher) and the Plus
                priority-support mailto that used to sit here are gone with
                the plan (entitlements v18, V393) — Pro is the ceiling of
                self-serve now; the above-Pro conversation is Contact-us,
                owned by W3's ladder redesign, not restored here as a
                stopgap (owner ruling: W2 ships no design work on this
                page). */}
          </div>
        )}
      </section>
      )}

      {/* The Pro card, for a viewer who is not on a live paid plan. */}
      {upgrade && <UpgradeToPro upgrade={upgrade} dict={dict} />}

      {/* Usage: five meters (competitions, dashboards, members, teams, clubs) and ONE link to the credits wallet. It opens Seazn credits, the
          side the Credits tab leads with; the AI side is one tap away on the tab's own switch. A meter is read-only information, so it is
          drawn for every viewer, a covered guest owner included. */}
      <section className="card min-w-0 p-5">
        <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
          {t(dict, "billing.usage")}
        </h2>
        <BillingUsageBars rows={usage} dict={dict} manageCreditsHref={routes.creditsStream(orgSlug)} />
      </section>
    </section>
  );
}
