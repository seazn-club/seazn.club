"use client";

// The earnings example: how many clubs, paying monthly or yearly, and what the affiliate would earn. Labelled "an example, not a
// promise". The prices are handed in by the server (read from the pricing source) and the share and the length of the programme from
// AFFILIATE_TERMS; the arithmetic is lib/affiliate-kit-math.ts, the same functions the ticket above it uses.
import { useId, useState } from "react";
import { CALC_DEFAULT_CLUBS, CALC_MAX_CLUBS, CALC_MIN_CLUBS, clampClubs, earnings, type KitBilling } from "@/lib/affiliate-kit-math";
import { formatMinor, type Currency } from "@/lib/currency";
import { interpolate } from "@/lib/i18n-runtime";

export interface CalcLabels {
  title: string;
  clubs: string;
  pay: string;
  monthly: string;
  yearly: string;
  perMonth: string;
  perYear: string;
  /** Holds `{years}`. */
  across: string;
  /** "club" / "clubs": the noun the sum counts (`{clubs}` below is "2 clubs"). */
  clubOne: string;
  clubOther: string;
  /** Hold `{clubs}`, `{price}`, `{percent}` and `{years}`. */
  sumMonth: string;
  sumYear: string;
  /** Holds `{years}` and `{currency}`. */
  fine: string;
}

export function EarningsCalculator({
  labels,
  currency,
  proMonthlyMinor,
  proAnnualMinor,
  percent,
  years,
}: {
  labels: CalcLabels;
  currency: Currency;
  proMonthlyMinor: number;
  proAnnualMinor: number;
  percent: number;
  years: number;
}) {
  const [clubs, setClubs] = useState<number>(CALC_DEFAULT_CLUBS);
  const [billing, setBilling] = useState<KitBilling>("month");
  const id = useId();
  const priceMinor = billing === "month" ? proMonthlyMinor : proAnnualMinor;
  const e = earnings({ clubs, priceMinor, billing, percent, years });
  const money = (minor: number) => formatMinor(minor, currency);

  const sum = interpolate(billing === "month" ? labels.sumMonth : labels.sumYear, {
    clubs: `${clubs} ${clubs === 1 ? labels.clubOne : labels.clubOther}`,
    price: money(priceMinor),
    percent,
    years,
  });

  return (
    <div className="ak-calc" id="calc" data-testid="kit-calc">
      <h3 className="ak-h3">{labels.title}</h3>
      <div className="ak-calc-grid">
        <div>
          <label className="ak-calc-n" htmlFor={`${id}-n`}>
            {labels.clubs} <output htmlFor={`${id}-n`} data-testid="kit-calc-clubs">{clubs}</output>
          </label>
          <input
            id={`${id}-n`}
            data-testid="kit-calc-range"
            type="range"
            min={CALC_MIN_CLUBS}
            max={CALC_MAX_CLUBS}
            step={1}
            value={clubs}
            onChange={(ev) => setClubs(clampClubs(ev.target.value))}
          />
          <fieldset className="ak-seg">
            <legend>{labels.pay}</legend>
            <div className="ak-seg-row">
              <label className="ak-chip">
                <input type="radio" name={`${id}-bill`} value="month" checked={billing === "month"} data-testid="kit-calc-month" onChange={() => setBilling("month")} />
                <span>{labels.monthly}</span>
              </label>
              <label className="ak-chip">
                <input type="radio" name={`${id}-bill`} value="year" checked={billing === "year"} data-testid="kit-calc-year" onChange={() => setBilling("year")} />
                <span>{labels.yearly}</span>
              </label>
            </div>
          </fieldset>
          <div className="ak-roll" aria-hidden="true">
            {Array.from({ length: clubs }, (_, i) => (
              <i key={i} />
            ))}
          </div>
        </div>
        <div className="ak-calc-out" aria-live="polite" aria-atomic="true">
          <p className="ak-calc-line">
            <span>{billing === "month" ? labels.perMonth : labels.perYear}</span>
            <strong data-testid="kit-calc-per">{money(e.perPeriodMinor)}</strong>
          </p>
          <p className="ak-calc-line">
            <span>{interpolate(labels.across, { years })}</span>
            <strong data-testid="kit-calc-total">{money(e.totalMinor)}</strong>
          </p>
          <p className="ak-calc-sum" data-testid="kit-calc-sum">
            {sum}
          </p>
        </div>
      </div>
      <p className="ak-fine" data-testid="kit-calc-fine">
        {interpolate(labels.fine, { years, currency: currency.toUpperCase() })}
      </p>
    </div>
  );
}
