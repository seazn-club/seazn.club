// The pure half of scripts/discount-proof.ts, the Task 0 Stripe SANDBOX proof for the discount switch
// (plan docs/superpowers/plans/2026-12-14-discount-switch.md, Task 0).
//
// Split out so the decisions the script makes from what Stripe answers are unit-testable without a key or
// a network call (scripts/__tests__/discount-proof.test.ts). It imports nothing: the script runs under
// plain `node --experimental-strip-types`, so a relative `.ts` import is the only kind available, and the
// one thing it would want from the app, `SUPPORTED_CURRENCIES`, cannot be reached (`@/` alias, and
// lib/currency.ts reads JSON through it). That list is therefore typed once here as PROOF_CURRENCIES and
// held to the app's by apps/web/src/__tests__/discount-proof-drift.test.ts.

/** The currencies the platform quotes (lib/currency.ts `SUPPORTED_CURRENCIES`). THE one place this script
 *  types the list; apps/web/src/__tests__/discount-proof-drift.test.ts fails if the two ever differ. */
export const PROOF_CURRENCIES = ["usd", "eur", "gbp", "inr"] as const;
export type ProofCurrency = (typeof PROOF_CURRENCIES)[number];

export type ProofCase = { name: string; interval: "monthly" | "annual"; trial: boolean };

/** Exactly the four cases the plan requires: Pro monthly and annual, with and without the 14-day trial. */
export const PROOF_CASES: readonly ProofCase[] = [
  { name: "monthly+trial", interval: "monthly", trial: true },
  { name: "annual+trial", interval: "annual", trial: true },
  { name: "monthly no-trial", interval: "monthly", trial: false },
  { name: "annual no-trial", interval: "annual", trial: false },
];

/** Refuse anything that is not a Stripe TEST key. A test secret key (`sk_test_`) or a test restricted key
 *  (`rk_test_`) only: a live key, an empty or missing one, and a test PUBLISHABLE key (`pk_test_`, which
 *  could not make these calls anyway) are all refused. The message never contains the key. */
export function assertSandboxKey(key: string | undefined): void {
  if (typeof key === "string" && (key.startsWith("sk_test_") || key.startsWith("rk_test_"))) return;
  throw new Error(
    key
      ? "STRIPE_SECRET_KEY is not a Stripe test-mode key (it must start sk_test_ or rk_test_). " +
          "Refusing to run: this is a sandbox proof script and must never touch a live account."
      : "STRIPE_SECRET_KEY is not set. Refusing to run: this script needs a Stripe test-mode key.",
  );
}

/** The last 4 characters of a key, the only part of it this script ever prints. A key too short to hide
 *  anything behind a tail shows nothing at all. */
export function keyTail(key: string | undefined): string {
  if (!key || key.length <= 4) return "";
  return key.slice(-4);
}

export type InvoiceFacts = { amount_paid: number; discountMinor: number };
export type InvoiceClassification = { discountedPaid: number; zeroDiscountPaid: number; zeroValue: number };

function assertMinor(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative integer minor-unit amount, got ${String(value)}`);
  }
}

/** Sort a subscription's invoices into the three groups the verdict reads:
 *  - `zeroValue`: nothing was paid (the $0 trial invoice, or a fully discounted one);
 *  - `discountedPaid`: money moved AND the invoice carries a discount (the first paid invoice);
 *  - `zeroDiscountPaid`: money moved with no discount (the renewal).
 *  An amount that cannot exist (negative, fractional, NaN) throws rather than landing in a group. */
export function classifyInvoices(invoices: readonly InvoiceFacts[]): InvoiceClassification {
  let discountedPaid = 0;
  let zeroDiscountPaid = 0;
  let zeroValue = 0;
  for (const inv of invoices) {
    assertMinor(inv.amount_paid, "amount_paid");
    assertMinor(inv.discountMinor, "discountMinor");
    if (inv.amount_paid === 0) zeroValue += 1;
    else if (inv.discountMinor > 0) discountedPaid += 1;
    else zeroDiscountPaid += 1;
  }
  return { discountedPaid, zeroDiscountPaid, zeroValue };
}

/** The verdict for one case: the one-month coupon discounted EXACTLY ONE paid invoice, and an undiscounted
 *  paid renewal was observed afterwards. The renewal half is what stops a clock that never reached the
 *  renewal from passing: without it "exactly one discounted invoice" is true of a run that proved nothing. */
export function judgeCase(c: InvoiceClassification): { ok: boolean; reason: string } {
  if (c.discountedPaid === 0) return { ok: false, reason: "no paid invoice carried the discount" };
  if (c.discountedPaid > 1) {
    return {
      ok: false,
      reason: `${c.discountedPaid} paid invoices carried the discount (the one-month coupon discounted more than one)`,
    };
  }
  if (c.zeroDiscountPaid === 0) {
    return { ok: false, reason: "no undiscounted paid renewal was observed (the clock did not reach the renewal)" };
  }
  return { ok: true, reason: "" };
}

export type SequencedInvoice = InvoiceFacts & { subtotal: number };

/** The verdict read off the invoices themselves, OLDEST FIRST (the caller sorts). It is `judgeCase` plus the two
 *  facts counts cannot see: the one discounted invoice must be the FIRST paid invoice (a discount that landed on a
 *  later payment instead is not "the first month is half price"), and some LATER paid invoice must be the full-price
 *  renewal, `amount_paid === subtotal` with no discount line (a renewal that is merely less than list, whatever the
 *  reason, is not proof the coupon ended). */
export function judgeInvoices(invoices: readonly SequencedInvoice[]): { ok: boolean; reason: string } {
  const counted = judgeCase(classifyInvoices(invoices));
  if (!counted.ok) return counted;
  const paid = invoices.filter((i) => i.amount_paid > 0);
  const [firstPaid, ...laterPaid] = paid;
  if (firstPaid === undefined || firstPaid.discountMinor === 0) {
    return { ok: false, reason: "the discounted invoice is not the first paid invoice" };
  }
  if (!laterPaid.some((i) => i.discountMinor === 0 && i.amount_paid === i.subtotal)) {
    return { ok: false, reason: "no later paid invoice was a full-price renewal (amount_paid equal to its subtotal, no discount)" };
  }
  return { ok: true, reason: "" };
}

/** The plan's rounding rule, in the minor unit: round-half-up(list x percent / 100). Integer arithmetic
 *  only, so a .5 is exact and goes UP (no floating point at the boundary). */
export function halfUpDiscount(listMinor: number, percent: number): number {
  assertMinor(listMinor, "listMinor");
  if (!Number.isInteger(percent) || percent < 1 || percent > 99) {
    throw new RangeError(`percent must be a whole number from 1 to 99, got ${String(percent)}`);
  }
  return Math.floor((listMinor * percent + 50) / 100);
}

export type RoundingRow = {
  currency: string;
  product: string;
  list: number;
  percent: number;
  stripeDiscount: number;
  halfUpDiscount: number;
};

export const ROUNDING_HEADER =
  "| currency | product | list | percent | stripe discount | half-up discount | match |";

/** The markdown table the report and the PR body paste. Zero rows is refused: a table with no rows would
 *  read as "every row matches half-up" and prove nothing. */
export function formatRoundingTable(rows: readonly RoundingRow[]): string {
  if (rows.length === 0) throw new Error("rounding table has zero rows: nothing was measured");
  const lines = [ROUNDING_HEADER, "| --- | --- | --- | --- | --- | --- | --- |"];
  for (const r of rows) {
    const match = r.stripeDiscount === r.halfUpDiscount ? "yes" : "NO";
    lines.push(
      `| ${r.currency} | ${r.product} | ${r.list} | ${r.percent} | ${r.stripeDiscount} | ${r.halfUpDiscount} | ${match} |`,
    );
  }
  return lines.join("\n");
}
