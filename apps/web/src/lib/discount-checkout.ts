import "server-only";
import type Stripe from "stripe";
import { omit } from "@/lib/omit";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";
import type { DiscountProduct } from "@/lib/discount-products";

// The checkout half of the sale switch (discount switch spec 2026-12-13, Task 2): how a Checkout Session carries the sale
// coupon, and what happens when that coupon has gone from Stripe. Its own module, per MODULARIZATION.md: lib/billing.ts is
// over the 1500-line rule, so the builders there only call `withSaleDiscount`, and the retry lives here.
//
// Quantity note for the shown-price work (Task 0 review m6): a Checkout Session with quantity > 1 discounts the LINE TOTAL
// (Stripe rounds half-up on the line), not each unit, and a trial Pro session reports `amount_discount` 0. Nothing here
// computes a price (every session in this task is quantity 1), but anything that shows or checks a charged amount must not
// multiply a per-unit discount.

type SessionParams = Stripe.Checkout.SessionCreateParams;

/**
 * The params with the sale coupon applied, or unchanged when there is none.
 *
 *  - Falsy coupon (`null`, `undefined`, `""`): the SAME params come back, still carrying `allow_promotion_codes: true` and no
 *    `discounts` key. That is today's checkout, byte for byte.
 *  - A coupon: a copy with `discounts: [{ coupon }]` and the `allow_promotion_codes` KEY REMOVED. Stripe refuses a Session that
 *    sets both, and an `undefined` value would still be a key (`Object.keys`, and `canonicalJson`, which the idempotency
 *    digests hash), so the key is dropped, never blanked. The input object is never mutated.
 *
 * The coupon id comes from the stored setting and nowhere else: no request body reaches this function (the routes parse
 * `.strict()` bodies that have no coupon field), so a buyer cannot name a coupon.
 */
export function withSaleDiscount<T extends SessionParams>(params: T, couponId: string | null | undefined): T {
  if (!couponId) return params;
  return { ...omit(params, "allow_promotion_codes"), discounts: [{ coupon: couponId }] } as unknown as T;
}

/**
 * True for Stripe's answer to a Checkout Session that names a coupon which does not exist (deleted in the dashboard):
 * `StripeInvalidRequestError`, code `resource_missing`, param `discounts[0][coupon]`, message "No such coupon: '<id>'".
 * Measured against the sandbox on 2026-12-14. Read by shape, as the routes read every Stripe error. The same code arrives
 * for a missing price or customer, so the param (or the message) must name the coupon: a retry that hid a missing PRICE
 * would only fail again and put the wrong fault in the log.
 */
export function isMissingCouponError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { type?: unknown; code?: unknown; param?: unknown; message?: unknown };
  if (e.type !== "StripeInvalidRequestError" || e.code !== "resource_missing") return false;
  if (typeof e.param === "string" && e.param.includes("coupon")) return true;
  return typeof e.message === "string" && /^No such coupon/i.test(e.message);
}

/**
 * Open a Checkout Session with the sale coupon on, and survive a dead one.
 *
 * `build(couponId)` makes the params (the product's own builder, with `discountCouponId`), and `open(params)` sends them
 * with their own idempotency key, so the key is always the digest of the params actually sent. With a coupon, if Stripe
 * answers "No such coupon" the sale is misconfigured (the coupon was deleted in the dashboard while the switch stayed
 * ON), and that is the sale's fault and not the buyer's: the session is opened again WITHOUT the discount, at the full
 * price with the code box back, and the fault is logged and reported loudly so staff can switch the sale off and on again
 * (which mints a fresh coupon). Any other error is rethrown untouched, and so is a second failure: a retry that swallowed
 * a real fault would hide it.
 *
 * What the buyer saw is a separate question: a page rendered while the switch was on still quotes the sale price. The
 * charge is then the full price. Refusing the checkout instead would sell nothing; charging a quoted price that differs
 * is the lesser fault, and it is the one this log line exists to end quickly.
 */
export async function openWithSaleCoupon<T extends SessionParams>(
  product: DiscountProduct,
  couponId: string | null | undefined,
  build: (couponId: string | null) => T,
  open: (params: T) => Promise<Stripe.Checkout.Session>,
): Promise<Stripe.Checkout.Session> {
  try {
    return await open(build(couponId || null));
  } catch (err) {
    if (!couponId || !isMissingCouponError(err)) throw err;
    const e = err as { code?: string; param?: string; requestId?: string };
    log.error(
      { product, couponId, stripeCode: e.code, stripeParam: e.param, stripeRequestId: e.requestId },
      "discount: the sale coupon no longer exists in Stripe; opened the checkout WITHOUT the discount. Switch the sale off and on again to mint a new coupon",
    );
    captureError(err, { route: "billing/sale-coupon.dangling", extra: { product, couponId } });
    return open(build(null));
  }
}
