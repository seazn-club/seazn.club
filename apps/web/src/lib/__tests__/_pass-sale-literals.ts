// The Event Pass's ladder floor under a sale, as LITERALS. NOT a test file: shared by every test that draws a pass price while the
// `event_pass` switch is on (the plain-text helper, the gate, the three console pass links, the billing offer, the upgrade ladder), so
// they all read the same hand-worked numbers and none derives them from the code under test.
//
// The list prices are the seed's (`config/stripe-plans.json`, the one price list `stripe:sync` pushes to Stripe): 2999 usd, 2799 eur,
// 2499 gbp, 149900 inr. The sale figures are worked by hand from the rule in the global constraints and measured against Stripe's own
// Checkout in Task 0: the discount is the half-up of price x percent / 100, and the buyer pays the rest. Several rows land exactly on
// a half (usd 2999 at 50% is 1499.5, so 1500 comes off and 1499 is paid), which is where a `Math.round` or a banker's rounding differs.
import type { Currency } from "@/lib/currency";

export interface PassSaleRow {
  currency: Currency;
  percent: number;
  /** The ladder floor's list price, formatted the way every surface prints it (a whole amount drops its decimals). */
  list: string;
  /** What the buyer pays, formatted. */
  pay: string;
  why: string;
}

export const PASS_FLOOR_SALE: readonly PassSaleRow[] = [
  { currency: "usd", percent: 50, list: "$29.99", pay: "$14.99", why: "2999 at 50%: 1499.5 is a half, the half goes up on the discount (1500), the buyer pays 1499" },
  { currency: "eur", percent: 50, list: "€27.99", pay: "€13.99", why: "2799 at 50%: 1399.5, a half again; 1400 comes off, 1399 is paid" },
  { currency: "gbp", percent: 50, list: "£24.99", pay: "£12.49", why: "2499 at 50%: 1249.5; 1250 comes off, 1249 is paid" },
  { currency: "inr", percent: 50, list: "₹1,499", pay: "₹749.50", why: "149900 at 50% is exactly 74950 (no half): a whole discount and a fractional price" },
  { currency: "usd", percent: 5, list: "$29.99", pay: "$28.49", why: "2999 at 5%: 149.95 rounds to 150 off, 2849 paid" },
  { currency: "usd", percent: 33, list: "$29.99", pay: "$20.09", why: "2999 at 33%: 989.67 rounds up to 990 off, 2009 paid" },
  { currency: "usd", percent: 90, list: "$29.99", pay: "$3", why: "2999 at 90%: 2699.1 rounds down to 2699 off, 300 paid, which is a whole amount and drops its decimals" },
];

/** The rows at 50 percent, one per currency: the figure the surfaces' tests use unless they are sweeping percents. */
export const PASS_FLOOR_SALE_AT_50: Record<Currency, PassSaleRow> = Object.fromEntries(
  PASS_FLOOR_SALE.filter((r) => r.percent === 50).map((r) => [r.currency, r]),
) as Record<Currency, PassSaleRow>;
