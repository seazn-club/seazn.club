// The arithmetic behind the affiliate kit's money lines (/<lang>/affiliates/kit): the ticket's tear-off stub, the plan rack and the
// earnings example. Pure and isomorphic: the server page prints the first figures from it and the client calculator recomputes them as
// the visitor moves the slider, so both read ONE implementation.
//
// Every input is passed in. The commission percentage and the length of the programme come from `AFFILIATE_TERMS`, the prices from the
// pricing source (`lib/affiliate-kit.ts` reads them); nothing in this file is a typed price or a typed share.

/** How an example customer pays for Pro. */
export type KitBilling = "month" | "year";

/** The slider's bounds. A club count outside them is clamped, never rejected: a range input hands back a string. */
export const CALC_MIN_CLUBS = 1;
export const CALC_MAX_CLUBS = 25;
export const CALC_DEFAULT_CLUBS = 2;

/**
 * What the affiliate earns on ONE payment of `amountMinor`, in minor units: the percentage of the amount actually paid, rounded to the
 * nearest minor unit. Rounded per payment on purpose: money moves one payment at a time, so a figure shown beside a count (2 clubs x
 * 4.40) must be a figure a payment can really pay, not a fraction that only exists in a total.
 */
export function commissionMinor(amountMinor: number, percent: number): number {
  return Math.round((amountMinor * percent) / 100);
}

/** How many payments a customer makes inside the attribution window: one a month for `years` years, or one a year. */
export function paymentsOver(billing: KitBilling, years: number): number {
  return billing === "month" ? years * 12 : years;
}

/** A club count from a form control: an integer inside the slider's bounds, the default for anything that is not a number. */
export function clampClubs(raw: unknown): number {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(n)) return CALC_DEFAULT_CLUBS;
  return Math.max(CALC_MIN_CLUBS, Math.min(CALC_MAX_CLUBS, Math.trunc(n)));
}

export interface Earnings {
  /** What ONE club's payment earns the affiliate. */
  shareMinor: number;
  /** What every referred club's payment earns together, per billing period. */
  perPeriodMinor: number;
  /** Every payment across the whole attribution window. */
  totalMinor: number;
  /** Payments each club makes in that window. */
  payments: number;
}

/** The earnings example: `clubs` customers each paying `priceMinor` on `billing`, every one staying for the whole `years`. */
export function earnings(input: {
  clubs: number;
  priceMinor: number;
  billing: KitBilling;
  percent: number;
  years: number;
}): Earnings {
  const clubs = clampClubs(input.clubs);
  const shareMinor = commissionMinor(input.priceMinor, input.percent);
  const payments = paymentsOver(input.billing, input.years);
  const perPeriodMinor = clubs * shareMinor;
  return { shareMinor, perPeriodMinor, totalMinor: perPeriodMinor * payments, payments };
}
