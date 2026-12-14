import { requireUser } from "@/lib/auth";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe";
import { withSeaznEnv } from "@/lib/stripe-env";
import { sql } from "@/lib/db";
import { baseUrl } from "@/lib/oauth";
import { checkoutSchema } from "@/lib/types";
import {
  assertCheckoutAllowed,
  buildEmbeddedCheckoutParams,
  checkoutTrialDays,
} from "@/lib/billing";
import { billedQuantity } from "@/lib/billing-group";
import { requireBillingOwner } from "@/server/usecases/billing-manage";
import { preferredCurrency } from "@/lib/currency-server";
import { routes } from "@/lib/routes";
import { customerForCheckout } from "@/server/usecases/billing-cards";
import { openWithSaleCoupon, saleCouponId } from "@/lib/discount-checkout";
import { proDiscountEligible } from "@/lib/discount-eligibility";

/** POST /api/billing/checkout — start an EMBEDDED Stripe Checkout session and
 *  return its client_secret; the billing page mounts <EmbeddedCheckout> with it
 *  (in-page, no redirect until completion). */
export async function POST(req: Request) {
  return handler(async () => {
    // The GROUP's payer, not this org's owner. This checkout reuses the group's
    // Stripe customer (with the payer's saved cards on it), burns the group's
    // single trial, and lands a plan that every sibling org resolves through —
    // so a member org's owner starting it would be spending someone else's
    // money. Same gate as every other billing mutation.
    const user = await requireUser();
    const { orgId, subscriptionId } = await requireBillingOwner();
    const { plan_key, interval } = checkoutSchema.parse(await req.json());

    // Resolve Stripe price ID from the plans table
    const priceCol =
      interval === "annual" ? "stripe_price_id_annual" : "stripe_price_id_monthly";
    const [plan] = await sql<{ price_id: string | null }[]>`
      select ${sql(priceCol)} as price_id from plans where key = ${plan_key}`;
    if (!plan?.price_id)
      throw new HttpError(
        503,
        "Billing is not yet configured. Please contact support.",
      );

    // Reuse existing Stripe customer if we already have one
    const [[sub], [org], quantity] = await Promise.all([
      sql<{
        stripe_customer_id: string | null;
        stripe_subscription_id: string | null;
        status: string | null;
        trial_used_at: string | null;
      }[]>`
        select stripe_customer_id, stripe_subscription_id, status, trial_used_at
        from subscriptions where id = ${subscriptionId}`,
      sql<{ slug: string }[]>`select slug from organizations where id = ${orgId}`,
      // One seat per org already in the group (never fewer than what has been
      // paid for), so a group of three checking out buys three seats up front.
      billedQuantity(subscriptionId),
    ]);
    // A live Stripe sub changes plan in-app, never via a second checkout.
    assertCheckoutAllowed(sub);

    // Only a multi-seat checkout needs to know how the price bills, so the
    // single-org case (the overwhelming majority) pays no extra Stripe round
    // trip. A flat legacy price would bill quantity x full rate — see
    // assertPriceBillsQuantity, which refuses rather than overcharge.
    const billingScheme =
      quantity > 1 ? (await getStripe().prices.retrieve(plan.price_id)).billing_scheme : null;
    // The Pro sale (discount switch, Task 4). Eligibility is judged HERE, on the group row this route just read for the checkout itself
    // (`sub`: its trial stamp and its Stripe subscription id), never on anything the request says: the body is `.strict()` and has no
    // coupon field, and the coupon id comes from the stored setting alone. A group that has ever had Pro (it trialled, or it holds or
    // held a subscription) is opened at today's session, with the code box. The setting is read at the click, and a read that fails
    // never blocks the sale: `saleCouponId` logs, reports and answers "no sale".
    const saleCoupon = proDiscountEligible(sub) ? await saleCouponId("pro") : null;
    // The currency and the customer half are read ONCE, so the builder is pure and `openWithSaleCoupon` can build it again without a
    // coupon Stripe no longer has (a sale is the sale's fault, never the buyer's: it opens at the full price and logs once).
    const currency = await preferredCurrency(orgId, req);
    // What the customer already has on file, so this checkout overwrites none of it (and its saved cards can be offered).
    const customerFacts = await customerForCheckout(sub?.stripe_customer_id, { name: user.display_name, email: user.email });
    const priceId = plan.price_id;
    const session = await openWithSaleCoupon(
      "pro",
      saleCoupon,
      (discountCouponId) =>
        buildEmbeddedCheckoutParams({
          priceId,
          orgId,
          // The durable webhook key: this subscription pays for THIS group, and
          // stays true even if `orgId` later moves to another one.
          subscriptionId,
          returnUrl: `${baseUrl(req)}${routes.billing(org.slug)}?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
          // One trial per org — a re-subscribing org pays from day one.
          trialDays: checkoutTrialDays(sub),
          currency,
          customerFacts,
          customerId: sub?.stripe_customer_id ?? undefined,
          customerEmail: user.email,
          quantity,
          billingScheme,
          discountCouponId,
        }),
      (params) => getStripe().checkout.sessions.create(withSeaznEnv(params)),
    );

    return { client_secret: session.client_secret };
  });
}
