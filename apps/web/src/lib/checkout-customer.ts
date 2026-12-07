import type Stripe from "stripe";

/**
 * How every Checkout Session that REUSES a Stripe customer treats what that customer already has on file. Pure (no Stripe, no
 * database), so each branch is unit-tested; `server/usecases/checkout-customer.ts` reads the customer and the five checkouts call
 * `customerCheckoutParams` (the Event Pass, the subscription, the AI credit pack, the stream credit pack and the size pack).
 *
 * Measured against the Stripe sandbox on 2026-12-07 by paying real hosted sessions (each case below is a customer that paid):
 *  - `customer_update.address: "auto"` REPLACES the saved address with what the card form collects, which is a country and a
 *    postcode. A customer with a full street address that paid with `address: "auto"` came out with no street. Sent only when the
 *    customer has no street address, it keeps a full one and still saves the location automatic tax needs.
 *  - Automatic tax needs a valid address on the customer: a customer with none, and no `address: "auto"`, is refused
 *    (`customer_tax_location_invalid`), and so is one with a street and NO country. A customer with only a country and postcode, or a
 *    street and a country, is accepted without it.
 *  - `tax_id_collection` is refused for ANY existing customer unless `customer_update.name` is "auto" ("Tax ID collection requires
 *    updating business name on the customer"), saved name or not. And `name: "auto"` writes the CARDHOLDER's name over the billing
 *    name: "Acme Ltd" came out "Pat Cardholder". So a customer that already has a name is not offered the tax-ID box at checkout
 *    (the billing page still takes a tax id), and keeps the name; a customer without one gets the name Checkout collects, and the box.
 *  - `customer_update` without `customer` is refused, so a first purchase (a `customer_email`) sends none of this.
 */

/** What a reused customer already has on file that a checkout could overwrite. */
export interface CustomerFacts {
  /** A street address: a street (`address.line1`) AND a country. Country and postcode alone do not count (that is what `address: "auto"` itself leaves), and a street with no country is refused by automatic tax unless `address: "auto"` is sent. */
  hasStreetAddress: boolean;
  /** A billing name. */
  hasName: boolean;
}

/** The facts a checkout needs, read off a Stripe customer. */
export function customerFacts(customer: {
  name?: string | null;
  address?: { line1?: string | null; country?: string | null } | null;
}): CustomerFacts {
  return {
    hasStreetAddress: !!customer.address?.line1?.trim() && !!customer.address?.country?.trim(),
    hasName: !!customer.name?.trim(),
  };
}

/**
 * Cards on the customer that Checkout may offer again, by the consent each was saved under. `always`: saved with consent (the billing
 * page's form says so, or the payer ticked Checkout's own box). `unspecified`: saved on the billing page before that consent was
 * recorded; the person saved it there, for this account, which is the same act. Cards Checkout itself saves while taking a subscription
 * are `limited` and stay out. Stripe's documentation, verbatim: "If `payment_method_save` isn't passed in or if the customer doesn't
 * agree to save the payment method, Checkout still saves payment methods created in `subscription` mode or using `setup_future_usage`.
 * These payment methods have an `allow_redisplay` value of `limited`, which prevents them from being prefilled for returning purchases"
 * (docs.stripe.com/payments/checkout/save-during-payment), and, for the Payment Element: "it's limited to the current subscription
 * you're setting up" (docs.stripe.com/payments/save-customer-payment-methods). So `limited` is never in the filter; the way for a payer
 * to agree is Checkout's own box, `payment_method_save: "enabled"`, which saves the card as `always` when ticked.
 */
export const SAVED_CARD_REDISPLAY = ["always", "unspecified"] as const;

type CustomerKeys = Pick<
  Stripe.Checkout.SessionCreateParams,
  "customer" | "customer_email" | "customer_update" | "tax_id_collection" | "saved_payment_method_options"
>;

/**
 * The customer-shaped half of a Checkout Session's params.
 *  - no `customerId`: a first purchase. Checkout makes the customer from `customerEmail`, collects a tax ID, and there is nothing to
 *    update or to offer. A subscription creates its customer, so Checkout's save box is offered there (the card is kept for the next
 *    purchase if ticked); a one-time payment makes no customer, so a box would promise a save that never happens, and none is sent.
 *  - a `customerId` with its `facts`: only what the customer lacks is updated, the saved cards are offered, and the save box is shown.
 *  - a `customerId` with NO facts (the read failed or the caller has not looked): the shape that cannot be refused, which updates
 *    both. It overwrites, but it never turns a purchase into a 400.
 */
export function customerCheckoutParams(args: {
  customerId?: string;
  customerEmail?: string;
  facts?: CustomerFacts;
  /** The session's mode: only a subscription creates a customer on a first purchase. */
  mode: "subscription" | "payment";
}): CustomerKeys {
  if (!args.customerId) {
    return {
      customer_email: args.customerEmail,
      tax_id_collection: { enabled: true },
      ...(args.mode === "subscription" ? { saved_payment_method_options: { payment_method_save: "enabled" as const } } : {}),
    };
  }
  const { hasStreetAddress, hasName } = args.facts ?? { hasStreetAddress: false, hasName: false };
  const update = {
    ...(hasStreetAddress ? {} : { address: "auto" as const }),
    ...(hasName ? {} : { name: "auto" as const }),
  };
  return {
    customer: args.customerId,
    ...(Object.keys(update).length > 0 ? { customer_update: update } : {}),
    // Only alongside `name: "auto"`: Stripe refuses the box otherwise.
    ...(hasName ? {} : { tax_id_collection: { enabled: true } }),
    saved_payment_method_options: { allow_redisplay_filters: [...SAVED_CARD_REDISPLAY], payment_method_save: "enabled" },
  };
}
