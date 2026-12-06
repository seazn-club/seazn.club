// The card fee rate, in basis points (plan 2026-12-06 Task A2a, FP1).
//
// One place knows that 250 means 2.5%. The platform's cut of a card entry used to be an integer percent
// (`registration.fee_percent`, and the lock columns `competitions.fee_percent` / `registration_groups.fee_percent`), which
// cannot say 2.5. V577 §3 adds `registration.fee_bps` and the `fee_bps` lock columns beside them; the app reads bps and writes
// both (the percent ROUNDED DOWN, `bpsToLegacyPercent`, so an app rolled back to the percent reader never charges more).
//
// Pure and client-safe: no imports. The resolver that decides WHICH rate applies lives in
// server/usecases/registrations/helpers.ts (`feeBpsFor`, `effectiveFeeBpsFor`).

/** The plan and override key a card charge reads (V577 §3). */
export const FEE_BPS_KEY = "registration.fee_bps";
/** The integer-percent key the old app read. Since V577 §3 no charge reads it; batch G drops it. */
export const LEGACY_FEE_PERCENT_KEY = "registration.fee_percent";

/** Basis points in one whole: 10 000 bps = 100%. */
const BPS_PER_WHOLE = 10_000;
/** The highest rate a fee row may carry, and the top of the staff override's band: the whole entry fee. */
export const MAX_FEE_BPS = BPS_PER_WHOLE;
/** Basis points in one percent. */
const BPS_PER_PERCENT = 100;
/** The lowest card fee staff may write, plan cell or org override (owner ruling 2026-12-06, until batch G): 1%. Below it the
 *  legacy percent the dual-write keeps beside the rate (`bpsToLegacyPercent`) rounds down to 0, which the old app reads as
 *  "not locked". */
export const MIN_STAFF_FEE_BPS = BPS_PER_PERCENT;

/** Why a staff write of the card fee (a plan cell or an org override) must be refused, or null when it may be written. The ONE
 *  guard both staff doors share (`/api/admin/entitlements`, `/api/admin/orgs/[id]/entitlement-override`): a missing or NULL
 *  value (which the resolver reads as "unlimited", and checkout refuses), and anything outside 1% to the whole fee. A refused
 *  write never reaches a checkout, where the same row would refuse every entrant (`feeBpsFor`, fee_rate_unread). */
export function staffFeeBpsRefusal(intValue: number | null | undefined): string | null {
  if (intValue == null || intValue < MIN_STAFF_FEE_BPS || intValue > MAX_FEE_BPS) {
    return `${FEE_BPS_KEY} is a rate in basis points: a whole number from ${MIN_STAFF_FEE_BPS} to ${MAX_FEE_BPS} (250 = 2.5%).`;
  }
  return null;
}

/** Why a staff write of `featureKey` (a plan cell or an org override) must be refused, or null when the key is not a card-fee key or
 *  the write is fine. The ONE guard both staff doors call: the dead percent key is refused outright (no charge reads it since V577
 *  §3, so a "1%" deal written there would look like a fee change and bill at the plan's rate; the old app's rows stay until batch G),
 *  and the rate key is held to `staffFeeBpsRefusal`'s band. */
export function staffFeeRefusal(featureKey: string, intValue: number | null | undefined): string | null {
  if (featureKey === LEGACY_FEE_PERCENT_KEY) {
    return `${LEGACY_FEE_PERCENT_KEY} no longer sets any charge. Write the deal as ${FEE_BPS_KEY}, in basis points (250 = 2.5%).`;
  }
  return featureKey === FEE_BPS_KEY ? staffFeeBpsRefusal(intValue) : null;
}

function wholeNonNegative(name: string, n: number): void {
  if (!Number.isInteger(n) || n < 0) throw new RangeError(`${name} must be a whole, non-negative number (got ${n})`);
}

/** `application_fee_amount` for a destination charge: `round(fee × bps / 10 000)`, never more than the fee itself. Today's
 *  rounding (`Math.round`, half up), so the move from percent to bps changes no charge whose rate is a whole percent. */
export function applicationFeeMinor(feeMinor: number, bps: number): number {
  wholeNonNegative("feeMinor", feeMinor);
  wholeNonNegative("bps", bps);
  return Math.min(feeMinor, Math.round((feeMinor * bps) / BPS_PER_WHOLE));
}

/** Is this a rate a page may print: a whole number of basis points from 1 to the whole fee. The one test every display reader
 *  (the pricing cards, the comparison tables, the organiser's fee line) puts to a plan row before formatting it, so a row that
 *  is absent, NULL, 0, fractional or past the whole fee suppresses the line instead of printing a hole or throwing. It is the same
 *  band a charge accepts (`readableFeeBps` refuses 0 and below), so a page never quotes a rate a checkout would refuse. */
export function isFeeBps(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0 && value <= MAX_FEE_BPS;
}

/** The rate as a bare number of percent: 250 → "2.5", 300 → "3". For a help token or a string that appends its own "%".
 *  Any whole number of bps divided by 100 prints as its own short decimal.
 *
 *  Without a `locale` the number is locale-neutral (a point), for English-only help. With one it is that locale's: 250 reads
 *  "2,5" in French, Spanish and Dutch. Copy in those dictionaries writes the sign itself ("{fee} %", "{fee}%"), so the number
 *  alone carries the locale. No grouping: the most it can say is 100. */
export function feeNumber(bps: number, locale?: string): string {
  wholeNonNegative("bps", bps);
  const percent = bps / BPS_PER_PERCENT;
  if (locale === undefined) return String(percent);
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, useGrouping: false }).format(percent);
}

/** The rate as a person reads it in `locale`: 250 → "2.5%" in English, "2,5 %" in French. */
export function formatFeePercent(bps: number, locale: string): string {
  wholeNonNegative("bps", bps);
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bps / BPS_PER_WHOLE);
}

/** What staff read for an org's resolved card fee on the org page: the percent ("2.5%"), or why there is none. A rate that cannot be
 *  read is a finding for staff, never a throw: the page it sits on is where they fix the override that broke it, and a checkout
 *  on that org refuses by name (`fee_rate_unread`). English only: /admin is. */
export function staffFeeRateLabel(bps: number | null | undefined): string {
  return isFeeBps(bps) ? formatFeePercent(bps, "en") : "unreadable, card checkout refuses (fee_rate_unread)";
}

/** A legacy percent read as basis points: 2 → 200. The reader for a checkout session the old app minted, whose metadata
 *  carries only `fee_percent` (I4a). */
export function percentToBps(percent: number): number {
  if (!Number.isFinite(percent) || percent < 0) throw new RangeError(`percent must be finite and non-negative (got ${percent})`);
  return Math.round(percent * BPS_PER_PERCENT);
}

/** The integer percent the dual-write stores beside a bps rate: ROUNDED DOWN (250 → 2), so an app rolled back to the
 *  percent columns charges at most the rate the customer was quoted. */
export function bpsToLegacyPercent(bps: number): number {
  wholeNonNegative("bps", bps);
  return Math.floor(bps / BPS_PER_PERCENT);
}
