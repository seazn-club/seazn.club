import "server-only";
import type Stripe from "stripe";
import stripePlans from "@/config/stripe-plans.json";
import { HttpError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe";
import { SEAZN_ENV_KEY, seaznEnvName } from "@/lib/stripe-env";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import {
  DISCOUNT_MONTHS_DEFAULT,
  DISCOUNT_MONTHS_MAX,
  DISCOUNT_MONTHS_MIN,
  DISCOUNT_PERCENT_MAX,
  DISCOUNT_PERCENT_MIN,
  DISCOUNT_PRODUCT_LABEL,
  isDiscountMonths,
  isDiscountPercent,
  type DiscountProduct,
} from "@/lib/discount-products";

/**
 * The Stripe coupon behind a sale switch (discount switch spec 2026-12-13).
 *
 * A BARE coupon: no promotion code, so a buyer has nothing to type and nothing to share. Checkout applies it by id
 * (`discounts: [{ coupon }]`), and `applies_to` keeps it from discounting anything but the product it was minted for.
 * `lib/coupons.ts createCoupon` is the staff Coupons page's writer and always mints a customer-redeemable promotion
 * code with no `applies_to`, so it is not reused here.
 */

/**
 * Pure: the params for one sale coupon. `productIds` are the Stripe PRODUCT ids the coupon may discount. `months` is the Pro
 * sale's length and is REQUIRED so a caller cannot forget it; the packs and the pass are single payments and ignore it.
 */
export function discountCouponParams(
  product: DiscountProduct,
  percent: number,
  productIds: readonly string[],
  months: number,
): Stripe.CouponCreateParams {
  const base = {
    percent_off: percent,
    applies_to: { products: [...productIds] },
    name: `Seazn sale ${percent}%: ${DISCOUNT_PRODUCT_LABEL[product]}`,
    // The environment tag every Stripe object here carries (stripe-env.ts), so a webhook can tell its own
    // deployment's objects from another's on the shared test account.
    metadata: { seazn_discount: product, [SEAZN_ENV_KEY]: seaznEnvName() },
  };
  // Pro takes the percent off every invoice in its first `months` months (one by default: the first paid invoice, whether or
  // not a trial comes first, measured in the sandbox, scripts/discount-proof.ts). A pack or the pass is a single payment.
  return product === "pro"
    ? { ...base, duration: "repeating", duration_in_months: months }
    : { ...base, duration: "once" };
}

/**
 * The lookup keys of the Stripe prices the product is sold at, read from the declarations the checkout and
 * `pnpm stripe:sync` already use (never restated here): the match-credit pack table, and the Pro and Event Pass rows of
 * `config/stripe-plans.json`.
 */
export function discountLookupKeys(product: DiscountProduct): readonly string[] {
  switch (product) {
    case "stream_credit_packs":
      return STREAM_CREDIT_PACKS.map((p) => p.lookupKey);
    case "pro": {
      const pro = stripePlans.plans.find((p) => p.key === "pro");
      if (!pro) throw new Error("config/stripe-plans.json has no `pro` plan");
      return [pro.prices.monthly.lookup_key, pro.prices.annual.lookup_key];
    }
    case "event_pass": {
      const pass = stripePlans.passes.find((p) => p.key === "event_pass");
      if (!pass) throw new Error("config/stripe-plans.json has no `event_pass` pass");
      return [pass.price.lookup_key];
    }
    default: {
      const unreachable: never = product;
      throw new Error(`no Stripe prices declared for discount product ${String(unreachable)}`);
    }
  }
}

function stripeFailure(what: string, err: unknown): HttpError {
  const detail = err instanceof Error ? err.message : String(err);
  return new HttpError(502, `Stripe could not ${what}: ${detail}`);
}

/**
 * Mint one coupon for the product at the percent and return its id. Each call creates a NEW coupon: Stripe coupons are
 * immutable, so a changed percent (or, for Pro, a changed length in `months`) is a new coupon and the old one is left in
 * Stripe (checkout only ever names the stored id, so the old one is unreachable).
 *
 * `months` is Pro's alone (default one month): a 422 for an invalid one, and a 422 when it is given for a product that
 * is a single payment, both before any Stripe call.
 *
 * Resolves the product ids from the live prices by lookup key. A price missing from the account is a 502 naming its key,
 * and `coupons.create` is NEVER called with fewer products than the product has prices: an `applies_to` that leaves a
 * price out would silently not discount it, and an empty one would discount everything.
 */
export async function createDiscountCoupon(product: DiscountProduct, percent: number, months?: number): Promise<string> {
  if (!isDiscountPercent(percent)) {
    throw new HttpError(422, `Discount percent must be a whole number from ${DISCOUNT_PERCENT_MIN} to ${DISCOUNT_PERCENT_MAX}`);
  }
  if (months !== undefined && product !== "pro") {
    throw new HttpError(422, `Only the Pro sale has a length in months; ${product} is a single payment`);
  }
  const proMonths = months ?? DISCOUNT_MONTHS_DEFAULT;
  if (product === "pro" && !isDiscountMonths(proMonths)) {
    throw new HttpError(422, `Discount months must be a whole number from ${DISCOUNT_MONTHS_MIN} to ${DISCOUNT_MONTHS_MAX}`);
  }
  const stripe = getStripe();
  const keys = discountLookupKeys(product);

  let prices: Stripe.Price[];
  try {
    prices = (await stripe.prices.list({ lookup_keys: [...keys], limit: 100 })).data;
  } catch (err) {
    throw stripeFailure("look up the product's prices", err);
  }
  const productByKey = new Map<string, string>();
  for (const price of prices) {
    if (price.lookup_key) productByKey.set(price.lookup_key, typeof price.product === "string" ? price.product : price.product.id);
  }
  const missing = keys.filter((k) => !productByKey.has(k));
  if (missing.length > 0) {
    throw new HttpError(
      502,
      `Stripe has no price for lookup key ${missing.join(", ")}. Run \`pnpm stripe:sync\` against this Stripe account; no coupon was created.`,
    );
  }
  const productIds = [...new Set(keys.map((k) => productByKey.get(k)!))];
  // A coupon with no products to scope to would discount EVERYTHING. Unreachable while every product declares at least
  // one price, which is exactly why it is a guard rather than a comment: an emptied catalogue stops here.
  if (productIds.length === 0) {
    throw new HttpError(502, `No Stripe product resolved for the ${product} discount; no coupon was created.`);
  }

  try {
    const coupon = await stripe.coupons.create(discountCouponParams(product, percent, productIds, proMonths));
    return coupon.id;
  } catch (err) {
    throw stripeFailure("create the coupon", err);
  }
}
