// Who gets the Pro sale (discount switch spec 2026-12-13, Task 4).
//
// Pure and client-safe, like lib/discount-products.ts and lib/discount-price.ts: no `server-only`, no database. The checkout route
// calls it on the billing-group row it reads for the checkout itself, and every Pro price surface calls it on the row that page
// reads, so the price a buyer is SHOWN and the coupon the checkout CARRIES are one predicate, not two.

/** The two columns of the billing group (`subscriptions`) the rule reads. */
export interface ProDiscountGroup {
  /** Stamped by `syncSubscription` on the first sync of ANY subscription, trialing or not: "this group has had Pro". */
  trial_used_at: string | null;
  /** The group's Stripe subscription id. A canceled group KEEPS it, which is what marks a lapsed customer (a subscription that
   *  was never trialled, or whose stamp was cleared by staff, still carries the id). */
  stripe_subscription_id: string | null;
}

/**
 * True when this billing group has never had Pro, so a Pro checkout may carry the sale coupon: no `trial_used_at` AND no
 * Stripe subscription. No row at all (the first-ever checkout of a brand-new group) is also eligible.
 *
 * Each field catches a different returning customer: `trial_used_at` the one who trialled and never paid, the subscription id the
 * lapsed payer whose stamp was cleared. A predicate that read only one of them would sell the sale to the other.
 *
 * Strict on purpose: a column is "never" only when it is exactly `null`. A row that does not carry the field at all (a query that
 * forgot to select it) is not "never subscribed", it is "unknown", and unknown fails toward the FULL price: quoting and charging
 * list price to someone who was owed a sale is a missed discount, while the reverse is a sale given away.
 */
export function proDiscountEligible(group: ProDiscountGroup | null | undefined): boolean {
  if (group === null || group === undefined) return true;
  return group.trial_used_at === null && group.stripe_subscription_id === null;
}

/**
 * The Pro sale percent a VIEWER should be shown, or `null` for "show the list price": the sale is on AND this group would get it at
 * checkout. `sale` is `activeDiscounts().pro` (null when the switch is off, absent, or the setting could not be read).
 *
 * The shown price and the coupon the checkout carries are decided by the same `proDiscountEligible`, so a signed-in returning customer
 * is neither quoted a price they will not get nor, the other way, charged less than they were quoted.
 */
export function proSalePercent(sale: { percent: number } | null | undefined, group: ProDiscountGroup | null | undefined): number | null {
  return sale && proDiscountEligible(group) ? sale.percent : null;
}

/**
 * What a VIEWER should be shown about the Pro sale: its percent AND its length in months, or `null` for "show the list price". The same
 * judgement as `proSalePercent` (the sale is on AND this group would get it at checkout), returning the months beside the percent so a
 * surface cannot quote the percent and forget the length. `sale` is `activeDiscounts().pro`.
 */
export function proSaleTerms(
  sale: { percent: number; months: number } | null | undefined,
  group: ProDiscountGroup | null | undefined,
): { percent: number; months: number } | null {
  return sale && proDiscountEligible(group) ? { percent: sale.percent, months: sale.months } : null;
}
