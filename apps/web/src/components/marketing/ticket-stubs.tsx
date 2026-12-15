import Link from "next/link";
import { ticketTiers } from "@/lib/pricing-cards";
import { proPrice, type Currency } from "@/lib/currency";
import { lowestPassRung } from "@/lib/pass-ladder";
import { proAfterTrialLine, proFirstPaymentLine } from "@/lib/discount-pro-copy";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { MatrixData } from "@/lib/pricing-matrix";
import { DiscountedPrice } from "@/components/discount-price";
import { Reveal } from "./reveal";

/** Floodlit finale pricing (design/v3/12 §4.8): three ticket stubs, Event
 *  Pass glowing. Content comes from the shared pricing-cards source — tier
 *  names, price qualifiers and bullets all as dictionary keys, with the caps
 *  and fee rates interpolated from `plan_entitlements`. The page passes both
 *  in: this is a plain (non-async) component and must not load either itself. */
export function TicketStubs({
  currency,
  dict,
  matrix,
  locale,
  discount = null,
  proDiscount = null,
}: {
  currency: Currency;
  dict: Dict;
  matrix: MatrixData;
  /** The page's locale: a fee of 2.5% reads "2,5" in French (the bullets' decimal). */
  locale: string;
  /** The Event Pass's sale (discount switch, spec 2026-12-13): its percent, and the `ui` dictionary the chip is read from. The
   *  percent and the dictionary travel together so one cannot arrive without the other. Null (the default) is no sale, and every
   *  stub then prints exactly what it printed before the switch existed. `ticketTiers` still returns LIST prices; only the pass
   *  stub's price line is drawn differently, from the same rung it quotes. */
  discount?: { percent: number; dict: Dict } | null;
  /** The Pro sale (discount switch, Task 4), in the same shape. The home page is public, so every visitor is shown it and the stub says who it
   *  is for ("for new subscribers"); the checkout gives it only to a group that has never had Pro. `months` is the sale's length, which the
   *  stub's sentences name. Null (the default) is no sale. */
  proDiscount?: { percent: number; months: number; dict: Dict } | null;
}) {
  // The pass stub is the one `ticketTiers` names `pricing.pass.name`; it is absent when the pass is off sale, and a sale then has
  // nothing to draw on.
  const passName = t(dict, "pricing.pass.name");
  const proName = t(dict, "pricing.table.pro");
  const periodOf = (tier: { period?: string }) =>
    tier.period ? <span className="text-base font-medium text-[#b7aede]">{tier.period}</span> : null;
  return (
    <div className="flex flex-wrap justify-center gap-5">
      {ticketTiers(currency, dict, matrix, locale).map((tier, i) => (
        <Reveal
          key={tier.tier}
          className={`mk-stub relative w-64 rounded-xl border p-5 text-left ${
            tier.glow
              ? "border-[var(--mk-lime)] shadow-[0_0_34px_rgba(163,230,53,0.22)]"
              : "border-[#3b2a6e]"
          }`}
          style={{
            animationDelay: `${i * 120}ms`,
            background: "linear-gradient(160deg,#241650,#1a0f3e)",
          }}
        >
          <span className="mk-stub-tear" aria-hidden />
          <span className="mk-stub-admit mk-display" aria-hidden>
            ADMIT ONE
          </span>
          <p
            className={`mk-display text-xs font-semibold tracking-[0.18em] ${
              tier.glow ? "text-[var(--mk-lime)]" : "text-[#b7aede]"
            }`}
          >
            {tier.tier}
          </p>
          <p className="mk-display my-1 text-4xl font-bold tabular-nums text-[var(--mk-cream)]">
            {tier.prefix ? (
              <span className="mr-1 align-middle text-xs font-semibold uppercase tracking-[0.12em] text-[#b7aede]">
                {tier.prefix}
              </span>
            ) : null}
            {discount && tier.tier === passName ? (
              <DiscountedPrice
                fullMinor={lowestPassRung(currency).amountMinor}
                percent={discount.percent}
                currency={currency}
                dict={discount.dict}
                tone="dark"
                suffix={periodOf(tier)}
              />
            ) : proDiscount && tier.tier === proName ? (
              // The sale price keeps the stub's own period (`periodOf`, the one the list price prints), as the /pricing Pro card's does: every price
              // carries its period. The line under it says what is paid first and what follows (the first N months, or a yearly payer's first year).
              <DiscountedPrice
                fullMinor={proPrice("monthly", currency)}
                percent={proDiscount.percent}
                currency={currency}
                dict={proDiscount.dict}
                tone="dark"
                suffix={periodOf(tier)}
              />
            ) : (
              <>
                {tier.price}
                {periodOf(tier)}
              </>
            )}
          </p>
          {proDiscount && tier.tier === proName && (
            // `w-40` like the bullet list below it: the ticket's rotated "ADMIT ONE" and its tear line sit in the right-hand 58px, and a
            // wider paragraph ran underneath them. The two sentences are separate blocks (as on the /pricing card), not one run-on line.
            <p data-pro-sale className="mb-2 w-40 text-xs leading-relaxed text-[#cfc6ec]">
              <span data-pro-sale-audience className="block font-semibold text-[var(--mk-lime)]">
                {t(proDiscount.dict, "discount.newSubscribers")}
              </span>
              <span data-pro-sale-line className="block">
                {proFirstPaymentLine({ dict: proDiscount.dict, interval: "monthly", currency, percent: proDiscount.percent, months: proDiscount.months })}
              </span>
              <span data-pro-sale-trial className="mt-1 block">
                {proAfterTrialLine({ dict: proDiscount.dict, months: proDiscount.months })}
              </span>
            </p>
          )}
          <ul className="w-40 space-y-1 text-xs leading-relaxed text-[#cfc6ec]">
            {tier.bullets.map((b) => (
              <li key={b}>
                <span className="text-[var(--mk-lime)]">✓</span> {b}
              </li>
            ))}
          </ul>
        </Reveal>
      ))}
      <p className="w-full">
        <Link
          href="/pricing"
          className="text-xs text-[#8d7fc0] underline hover:text-[var(--mk-lime)]"
        >
          {t(dict, "home.finale.compare")}
        </Link>
      </p>
    </div>
  );
}
