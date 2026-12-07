import "server-only";
import type Stripe from "stripe";
import { HttpError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe";
import { log } from "@/server/logger";
import { customerFacts, type CustomerFacts } from "@/lib/checkout-customer";
import {
  chargedPaymentMethodId,
  copiesOfCard,
  defaultHealPlan,
  offerableDetails,
  type CardPm,
} from "@/lib/billing-cards";

/**
 * Saved cards, against Stripe. The rules are pure and tested in `@/lib/billing-cards`; this reads and writes around them. Every function
 * takes the Stripe client, so each is driven in a test by a fake that models what the sandbox was measured to do
 * (`__tests__/_fake-stripe-cards.ts`).
 *
 * One authority: the CUSTOMER's `invoice_settings.default_payment_method`. Stripe charges the subscription's own default first, and
 * Checkout leaves its card there, so a subscription's own default is moved to the customer and cleared (`healSubscriptionDefault`), and
 * choosing a card clears it too (`makeCardDefault`). Until that has run, the page and the Remove guard read the card actually
 * charged (`chargedCard`). Nothing here ever detaches a card by itself.
 */

export interface CardOwner {
  customerId: string;
  /** The Stripe subscription that bills this customer, or null (an Event Pass buyer has none). */
  subscriptionId: string | null;
}

const idOf = (x: string | { id: string } | null | undefined): string | null => (typeof x === "string" ? x : (x?.id ?? null));

/** A subscription that can no longer be charged (Stripe refuses to update it too). */
const DEAD_STATUSES = new Set(["canceled", "incomplete_expired"]);

/** A payment method still attached to this customer (a detached one keeps being named by the subscription and is not charged). */
async function isAttached(stripe: Stripe, customerId: string, pmId: string): Promise<boolean> {
  try {
    return idOf((await stripe.paymentMethods.retrieve(pmId)).customer as string | { id: string } | null) === customerId;
  } catch {
    return false;
  }
}

async function readSubscription(stripe: Stripe, subscriptionId: string | null): Promise<Stripe.Subscription | null> {
  if (!subscriptionId) return null;
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  return DEAD_STATUSES.has(sub.status) ? null : sub;
}

/**
 * The card that is charged, from what a caller already holds: the customer's default, the subscription, and the card ids it listed. The
 * subscription's own default only counts while that card is still attached (a detached one keeps being named and is not charged), which
 * costs a read only when it is not among the cards already listed.
 */
export async function chargedFrom(
  stripe: Stripe,
  a: { customerId: string; customerDefaultId: string | null; sub: Stripe.Subscription | null; listedIds: readonly string[] },
): Promise<{ chargedId: string | null; ownDefaultId: string | null }> {
  const live = a.sub && !DEAD_STATUSES.has(a.sub.status) ? a.sub : null;
  const raw = idOf(live?.default_payment_method as string | { id: string } | null | undefined);
  const ownDefaultId = raw && (a.listedIds.includes(raw) || (await isAttached(stripe, a.customerId, raw))) ? raw : null;
  return { chargedId: chargedPaymentMethodId({ subscriptionDefault: ownDefaultId, customerDefault: a.customerDefaultId }), ownDefaultId };
}

/** The card that is charged now, with the two defaults it comes from. */
export async function chargedCard(
  stripe: Stripe,
  a: CardOwner,
): Promise<{ chargedId: string | null; ownDefaultId: string | null; customerDefaultId: string | null }> {
  const [customer, sub] = await Promise.all([stripe.customers.retrieve(a.customerId), readSubscription(stripe, a.subscriptionId)]);
  const customerDefaultId = customer.deleted ? null : idOf(customer.invoice_settings?.default_payment_method);
  return { ...(await chargedFrom(stripe, { customerId: a.customerId, customerDefaultId, sub, listedIds: [] })), customerDefaultId };
}

/**
 * Make `paymentMethodId` the card that is charged: the customer default first, then drop the subscription's own default so it cannot
 * outrank it. In that order on purpose: if the second step fails the card charged does not change (and the person sees the error and
 * tries again), where the other order would silently switch to the customer's previous default.
 */
export async function makeCardDefault(stripe: Stripe, a: CardOwner & { paymentMethodId: string }): Promise<void> {
  await stripe.customers.update(a.customerId, { invoice_settings: { default_payment_method: a.paymentMethodId } });
  const sub = await readSubscription(stripe, a.subscriptionId);
  if (sub && idOf(sub.default_payment_method as string | { id: string } | null)) {
    await stripe.subscriptions.update(sub.id, { default_payment_method: "" });
  }
}

/**
 * Move a subscription's own default card to the customer and clear it, so the customer default is the one authority and the card that
 * is charged does not change. Reads the subscription FRESH: an event payload is a past state, and a replay of an old one (Stripe retries,
 * the sweeper, a manual resend) must not put back a card the person has since replaced.
 */
export async function healSubscriptionDefault(stripe: Stripe, a: CardOwner): Promise<"healed" | "nothing"> {
  const sub = await readSubscription(stripe, a.subscriptionId);
  const own = idOf(sub?.default_payment_method as string | { id: string } | null | undefined);
  if (!sub || !own) return "nothing";
  const customer = await stripe.customers.retrieve(a.customerId);
  const customerDefault = customer.deleted ? null : idOf(customer.invoice_settings?.default_payment_method);
  const plan = defaultHealPlan({
    subscriptionDefault: own,
    subscriptionDefaultAttached: await isAttached(stripe, a.customerId, own),
    customerDefault,
  });
  if (plan.promote) await stripe.customers.update(a.customerId, { invoice_settings: { default_payment_method: plan.promote } });
  if (plan.clearSubscription) await stripe.subscriptions.update(sub.id, { default_payment_method: "" });
  return "healed";
}

async function cardsOf(stripe: Stripe, customerId: string): Promise<CardPm[]> {
  return (await stripe.customers.listPaymentMethods(customerId, { type: "card", limit: 100 })).data as unknown as CardPm[];
}

/**
 * The person's own Remove: detaches every copy of the physical card, refusing the card that is charged (any copy of it) and the
 * customer default. The copies are found from the customer's own list, never from the client.
 */
export async function removeCard(stripe: Stripe, a: CardOwner & { paymentMethodId: string }): Promise<{ detached: string[] }> {
  const pms = await cardsOf(stripe, a.customerId);
  const copies = copiesOfCard(pms, a.paymentMethodId);
  if (copies.length === 0) throw new HttpError(400, "That card does not belong to this account.");
  const { chargedId, customerDefaultId } = await chargedCard(stripe, a);
  if ((chargedId && copies.includes(chargedId)) || (customerDefaultId && copies.includes(customerDefaultId)))
    throw new HttpError(400, "Make another card the default before removing this one.");
  for (const id of copies) await stripe.paymentMethods.detach(id);
  return { detached: copies };
}

/** Staff removal (audited by the caller): every copy, the charged card included. */
export async function removeCardAsStaff(
  stripe: Stripe,
  a: { customerId: string; paymentMethodId: string },
): Promise<{ detached: string[]; brand: string; last4: string }> {
  const pms = await cardsOf(stripe, a.customerId);
  const copies = copiesOfCard(pms, a.paymentMethodId);
  if (copies.length === 0) throw new HttpError(400, "That card does not belong to this account.");
  const shown = pms.find((p) => p.id === a.paymentMethodId);
  for (const id of copies) await stripe.paymentMethods.detach(id);
  return { detached: copies, brand: shown?.card?.brand ?? "card", last4: shown?.card?.last4 ?? "····" };
}

/**
 * A card just added on the billing page: the person agreed to save it for later purchases (the line beside the form says so), so it is
 * marked `always`, and given the name and email Checkout needs before it will offer a saved card. Only what is missing is added.
 */
export async function stampSavedCard(stripe: Stripe, pmId: string, who: { name?: string | null; email?: string | null }): Promise<void> {
  const pm = (await stripe.paymentMethods.retrieve(pmId)) as unknown as CardPm;
  const add = offerableDetails({ allow_redisplay: "always", billing_details: pm.billing_details }, who);
  await stripe.paymentMethods.update(pmId, { allow_redisplay: "always", ...(add ? { billing_details: add } : {}) });
}

/**
 * Cards saved before this existed carry a country and nothing else, so Checkout never offered them. Gives each card that may be offered
 * (saved with consent, or before consent was recorded) the name and email it lacks. Consent is not changed, and nothing is detached.
 * Returns how many cards were written.
 */
export async function makeCardsOfferable(stripe: Stripe, customerId: string, who: { name?: string | null; email?: string | null }): Promise<number> {
  let written = 0;
  for (const pm of await cardsOf(stripe, customerId)) {
    const add = offerableDetails(pm, who);
    if (!add) continue;
    await stripe.paymentMethods.update(pm.id, { billing_details: add });
    written++;
  }
  return written;
}

/**
 * What every checkout reads about a customer it reuses, once, before building its params: what the customer already has on file (so the
 * checkout overwrites none of it) and, on the way, that its saved cards can be offered. Best-effort by design: a failure here must never
 * cost the person their purchase, so the card step logs and goes on, and an unreadable customer returns undefined (the checkout then
 * sends the shape Stripe cannot refuse).
 */
export async function prepareCheckoutCustomer(
  stripe: Stripe,
  customerId: string | null | undefined,
  who: { name?: string | null; email?: string | null },
): Promise<CustomerFacts | undefined> {
  if (!customerId) return undefined;
  let facts: CustomerFacts;
  let from = who;
  try {
    const customer = await stripe.customers.retrieve(customerId);
    if (customer.deleted) return undefined;
    facts = customerFacts(customer);
    from = { name: who.name ?? customer.name, email: who.email ?? customer.email };
  } catch (err) {
    log.warn({ customerId, err }, "billing: could not read the customer before checkout");
    return undefined;
  }
  try {
    await makeCardsOfferable(stripe, customerId, from);
  } catch (err) {
    log.warn({ customerId, err }, "billing: could not make saved cards offerable before checkout");
  }
  return facts;
}

/**
 * `prepareCheckoutCustomer` on the real Stripe client, for the five checkouts. The client is asked for INSIDE the guard: a Stripe that
 * cannot be reached or configured here must reach the person as the checkout's own error (or not at all), never as a failure of this
 * preparatory read.
 */
export async function customerForCheckout(
  customerId: string | null | undefined,
  who: { name?: string | null; email?: string | null },
): Promise<CustomerFacts | undefined> {
  if (!customerId) return undefined;
  try {
    return await prepareCheckoutCustomer(getStripe(), customerId, who);
  } catch (err) {
    log.warn({ customerId, err }, "billing: could not prepare the customer before checkout");
    return undefined;
  }
}
