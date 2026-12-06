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

/** The rate as a bare, locale-neutral number of percent: 250 → "2.5", 300 → "3". For a help token or a string that
 *  appends its own "%". Any whole number of bps divided by 100 prints as its own short decimal. */
export function feeNumber(bps: number): string {
  wholeNonNegative("bps", bps);
  return String(bps / BPS_PER_PERCENT);
}

/** The rate as a person reads it in `locale`: 250 → "2.5%" in English, "2,5 %" in French. */
export function formatFeePercent(bps: number, locale: string): string {
  wholeNonNegative("bps", bps);
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(bps / BPS_PER_WHOLE);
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
