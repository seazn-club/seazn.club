import type { ReactNode } from "react";
import { asCurrency, formatMinor, proPrice } from "@/lib/currency";
import { planLabel } from "@/lib/plan-label";
import { plural, t, type Dict, type Locale } from "@/lib/i18n";
import type { SummaryModel } from "@/lib/billing-summary";
import { proFirstPaymentLine, proFirstPaymentSentence } from "@/lib/discount-pro-copy";

/**
 * The summary card at the top of Plan & Billing (plan-billing-redesign PR 6, Task 7; addendum 2026-12-14 section 2.2).
 *
 * What a payer needs without scrolling on a phone: the plan, what they pay, the next payment WITH its amount, the card, and how many
 * organisations are on the bill, plus the ONE action their state needs. Hook-free and server-rendered: the page builds the real control
 * `summaryAction` names (Resume, Retry payment, Downgrade, the lime checkout button, or an anchor link) and hands it in as `action`;
 * this component only places it, inside `billing-summary-cta` (the summary's CTA has its own test id, so a page-level
 * "Start free trial" lookup is not ambiguous with the upgrade section's own buttons).
 *
 * Every figure is the model's (Stripe's upcoming invoice, the saved card, the group's organisation numbers). The "next payment" wording is
 * deliberately neutral ("{amount} on {date}"): the invoice total is NOT netted against the account credit, so the card never claims what
 * the customer's card will be charged.
 *
 * `min-w-0` runs the whole ancestor chain of every truncating text (a payer's name can be 43 characters), or the page scrolls sideways
 * at 320.
 */

const STATUS_BADGE: Record<string, string> = {
  trialing: "bg-purple-100 text-purple-700",
  active: "bg-green-100 text-green-700",
  past_due: "bg-amber-100 text-amber-700",
  canceled: "bg-slate-100 text-slate-500",
  suspended: "bg-red-100 text-red-700",
  lapsed: "bg-amber-100 text-amber-800",
};

const BRAND_LABEL: Record<string, string> = { visa: "Visa", mastercard: "Mastercard", amex: "American Express", discover: "Discover" };
const brandName = (brand: string): string => BRAND_LABEL[brand] ?? brand.charAt(0).toUpperCase() + brand.slice(1);

/** UTC, like Stripe's own period boundaries: a server in another zone must not move the day a charge is dated. */
function fmtDate(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

interface Fact {
  id: string;
  label: string;
  main: ReactNode;
  sub?: ReactNode;
  /** The Next charge fact takes the whole row on a phone: its sentence is the longest. */
  wide?: boolean;
}

export function BillingSummary({
  model,
  dict,
  locale,
  action,
  tip,
}: {
  model: SummaryModel;
  dict: Dict;
  locale: Locale;
  /** The ONE real control for the state (`summaryAction`), or null. */
  action: ReactNode | null;
  /** The covered note's help tip (a client island, so the page supplies it and this component stays hook-free). */
  tip?: ReactNode;
}) {
  const money = (minor: number, currency: string, suffix = "") => `${formatMinor(minor, asCurrency(currency), locale)}${suffix}`;
  // "plus tax" on a figure that is before the tax the invoice adds (final review I2): the next charge's own total is the one figure that carries it.
  const plusTax = t(dict, "billing.summary.plusTax");
  const per = model.cadence === "annual" ? t(dict, "billing.perYr") : model.cadence === "monthly" ? t(dict, "billing.perMo") : "";
  const plan = planLabel(model.planKey);

  const status = t(dict, `billing.status.${model.statusKey}`);
  const cadenceText =
    model.cadence === "free"
      ? t(dict, "billing.plan.free")
      : model.cadence === "annual"
        ? t(dict, "billing.billedYearly")
        : model.cadence === "monthly"
          ? t(dict, "billing.billedMonthly")
          : null;

  const facts: Fact[] = [];

  // You pay. A covered viewer whose payer is not named (a member) is told the organisation is billed by someone else, in the note below, instead
  // of "You pay: Nothing", which reads as "this organisation pays nothing".
  const pay = model.youPay;
  if (model.viewer !== "covered" || model.covered?.payerName) {
    facts.push({
      id: "billing-summary-pay",
      label: t(dict, "billing.summary.youPay"),
      main:
        pay.kind === "amount"
          ? `${money(pay.amountMinor, pay.currency, t(dict, pay.per === "yr" ? "billing.perYr" : "billing.perMo"))}${pay.plusTax ? ` ${plusTax}` : ""}`
          : pay.kind === "trial"
            ? t(dict, "billing.summary.nothingToday")
            : pay.kind === "ended"
              ? t(dict, "billing.summary.nothingMore")
              : pay.kind === "nothing"
                ? t(dict, "billing.summary.nothing")
                : "—",
      sub:
        pay.kind === "trial" && pay.untilIso
          ? t(dict, "billing.summary.freeUntil", { date: fmtDate(pay.untilIso, locale) })
          : pay.kind === "ended" && pay.untilIso
            ? t(dict, "billing.summary.paidThrough", { date: fmtDate(pay.untilIso, locale) })
            : pay.kind === "nothing" && model.viewer === "community"
              ? t(dict, "billing.summary.communityFree")
              : undefined,
    });
  }

  // Paid by (a guest owner is told who pays; nobody else is)
  if (model.covered?.payerName) {
    facts.push({
      id: "billing-summary-paid-by",
      label: t(dict, "billing.summary.paidBy"),
      main: <span className="block min-w-0 truncate">{model.covered.payerName}</span>,
    });
  }

  // Next charge
  const next = model.next;
  if (next.kind !== "none" || model.noSubscription) {
    const date = next.dateIso ? fmtDate(next.dateIso, locale) : "";
    let main: string;
    let sub: string | undefined;
    if (next.kind === "ending") {
      main = t(dict, "billing.proUntil", { plan, date });
    } else if (next.kind === "trial") {
      const cur = next.currency ?? model.currency;
      if (next.amountMinor === null) {
        // No Stripe preview (a trial with no card has no upcoming invoice): the plan's own catalogue price for its interval, said as what it
        // will cost IF a card is added, with the sale the subscription holds. `model.afterTrial` is null wherever that would be a guess.
        const after = model.afterTrial;
        if (!after) main = t(dict, "billing.summary.trialEnds", { date });
        else {
          const afterCur = asCurrency(after.currency);
          const afterPer = t(dict, after.interval === "annual" ? "billing.perYr" : "billing.perMo");
          main = after.sale
            ? t(dict, "billing.summary.trialThenSaleNoCard", {
                date,
                sale: proFirstPaymentLine({ dict, interval: after.interval, currency: afterCur, percent: after.sale.percent, months: after.sale.months, locale }),
              })
            : t(dict, "billing.summary.trialThenNoCard", {
                date,
                // price-site: list the no-sale branch of the after.sale ternary above, so list is what is charged
                amount: money(proPrice(after.interval, afterCur), afterCur, afterPer),
              });
        }
      } else if (
        next.discountPercent !== null &&
        next.discountMonths !== null &&
        next.exTaxMinor !== null &&
        next.recurringMinor !== null &&
        model.cadence !== null &&
        model.cadence !== "free"
      ) {
        // The sale's own sentence (lib/discount-pro-copy.ts decides "first month" / "first N monthly payments" / "first year"), over Stripe's
        // upcoming-invoice figures rather than the one-seat catalogue price: a group of several organisations is invoiced for all of them.
        // Both figures are BEFORE tax (the total would put VAT in the first and none in the "then"), and a taxed invoice says so once.
        main = t(dict, "billing.summary.trialThenSale", {
          date,
          sale:
            proFirstPaymentSentence({
              dict,
              interval: model.cadence,
              months: next.discountMonths,
              first: money(next.exTaxMinor, cur),
              then: money(next.recurringMinor, cur),
            }) + (next.plusTax ? ` ${plusTax}` : ""),
        });
      } else if (next.discountPercent !== null) {
        // A sale is on the invoice but the list price is not known (Stripe's line list absent or capped, so `recurringMinor` is null): the total
        // is the DISCOUNTED figure, and printing it after "then" would call it the price. Say when the trial ends and name no amount.
        main = t(dict, "billing.summary.trialEnds", { date });
      } else main = t(dict, "billing.summary.trialThen", { date, amount: money(next.amountMinor, cur, per) });
      if (next.discountPercent !== null) sub = t(dict, "billing.summary.chargeDiscount", { percent: next.discountPercent });
    } else if (next.kind === "charge") {
      main =
        next.amountMinor === null
          ? t(dict, "billing.renews", { date })
          : t(dict, "billing.summary.chargeOn", { amount: money(next.amountMinor, next.currency ?? model.currency), date });
      if (next.amountMinor !== null && next.discountPercent !== null) {
        sub = t(dict, "billing.summary.chargeDiscount", { percent: next.discountPercent });
      }
    } else {
      main = t(dict, "billing.summary.none");
      sub = t(dict, "billing.summary.noSubscription");
    }
    facts.push({ id: "billing-summary-next", label: t(dict, "billing.summary.nextCharge"), main, sub, wide: true });
  }

  // Card
  const card = model.card;
  if (card) {
    facts.push({
      id: "billing-summary-card",
      label: t(dict, "billing.summary.card"),
      main:
        card.kind === "card"
          ? t(dict, "billing.summary.cardEnding", { brand: brandName(card.brand), last4: card.last4 })
          : card.kind === "onFile"
            ? t(dict, "billing.summary.cardOnFile")
            : t(dict, "billing.summary.noneOnFile"),
      sub:
        card.kind === "card" ? (
          t(dict, "billing.summary.cardExpires", { month: String(card.expMonth).padStart(2, "0"), year: String(card.expYear % 100).padStart(2, "0") })
        ) : card.kind === "none" && card.addBeforeIso ? (
          <span className="text-amber-700">{t(dict, "billing.summary.addBefore", { date: fmtDate(card.addBeforeIso, locale) })}</span>
        ) : undefined,
    });
  }

  // On this bill (hidden until the group listing's helper fills the model)
  if (model.orgs) {
    const o = model.orgs;
    facts.push({
      id: "billing-summary-orgs",
      label: t(dict, "billing.summary.onBill"),
      main:
        o.max !== null && o.max > 1
          ? t(dict, "billing.summary.orgsOf", { count: o.onBill, max: o.max })
          : plural(dict, "billing.summary.orgs", o.onBill, locale),
    });
  }

  const columns =
    facts.length >= 4 ? "md:grid-cols-[1fr_1.6fr_1fr_1fr]" : facts.length === 3 ? "md:grid-cols-3" : facts.length === 2 ? "md:grid-cols-2" : "";

  return (
    <section data-tour="billing-plan" data-testid="billing-summary" className="card mb-6 min-w-0 p-5">
      {model.paymentFailed && (
        <div role="alert" className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
          {t(dict, "billing.paymentFailed")}
        </div>
      )}

      {/* `flex-wrap`: the plan on the left and its one action on the right share a line only while they fit. On a phone the action drops
          under the plan instead of running past the card and pushing the page sideways. `min-w-0` lets the notes wrap inside the box. */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-xl font-bold text-slate-800">{plan}</span>
            <span className={`badge ${STATUS_BADGE[model.statusKey] ?? "bg-slate-100 text-slate-500"}`}>{status}</span>
            {cadenceText && <span className="text-sm text-slate-500">{cadenceText}</span>}
          </div>

          {/* A live trial: the honest "N days left" / just-ended note. Absent once lapsed, where the note below takes over. */}
          {model.trialDaysLeft !== null && (
            <p className="mt-1 text-sm text-purple-600">
              {model.trialDaysLeft > 0 ? plural(dict, "billing.trialRemaining", model.trialDaysLeft, locale) : t(dict, "billing.trialEnded")}
            </p>
          )}

          {/* Lapsed: the row still claims a paid plan the resolver has dropped to Community. A trial lapse carries a date. */}
          {model.lapsed && (
            <p className="mt-2 text-sm text-amber-700">
              {model.lapsed.kind === "trial" && model.lapsed.dateIso
                ? t(dict, model.lapsed.forPayer ? "billing.lapsed.trialNote" : "billing.lapsed.trialNoteGuest", {
                    plan: planLabel(model.lapsed.plan),
                    date: fmtDate(model.lapsed.dateIso, locale),
                  })
                : t(dict, model.lapsed.forPayer ? "billing.lapsed.expiredNote" : "billing.lapsed.expiredNoteGuest", {
                    plan: planLabel(model.lapsed.plan),
                  })}
            </p>
          )}
        </div>

        {action && (
          <div data-testid="billing-summary-cta" className="min-w-0 max-w-full">
            {action}
          </div>
        )}
      </div>

      {/* Read-only treatment for an owner who does not pay: who pays, and that the plan applies here in full. Deliberately not framed as
          a missing permission, because nothing is denied to them. Only the payer's display name is shown, never an email or an instrument.
          A Community bill has no payer at all, so it says that instead, named or not, and drops the note about whoever pays. */}
      {model.covered && (
        <div className="mt-4 min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600">
          {model.planKey === "community" ? (
            t(dict, "billing.billedBy.community")
          ) : (
            <>
              {model.covered.payerName
                ? t(dict, "billing.billedBy.named", { payer: model.covered.payerName })
                : t(dict, "billing.billedBy.unnamed")}{" "}
              {t(dict, "billing.billedBy.note")}
            </>
          )}
          {tip}
        </div>
      )}

      {facts.length > 0 && (
        <dl className={`mt-4 grid min-w-0 grid-cols-1 gap-4 border-t border-slate-100 pt-4 xs:grid-cols-2 ${columns}`}>
          {facts.map((f) => (
            <div key={f.id} data-testid={f.id} className={`min-w-0${f.wide ? " xs:col-span-2 md:col-span-1" : ""}`}>
              <dt className="text-xs text-slate-500">{f.label}</dt>
              <dd className="min-w-0 text-sm text-slate-600 [overflow-wrap:anywhere]">
                <b className="block min-w-0 font-semibold text-slate-800">{f.main}</b>
                {f.sub && <span className="block text-xs text-slate-500">{f.sub}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {/* The credit is NOT netted off the next payment's amount; it applies when the invoice is paid, and this line says so. */}
      {model.creditMinor > 0 && (
        <p className="mt-3 text-sm text-emerald-600">{t(dict, "billing.credit", { amount: money(model.creditMinor, model.currency) })}</p>
      )}
    </section>
  );
}
