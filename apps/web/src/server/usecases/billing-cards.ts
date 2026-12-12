import "server-only";
import type Stripe from "stripe";
import { HttpError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe";
import { log } from "@/server/logger";
// The one predicate over STRIPE's status vocabulary (a subscription that can no longer be charged); never a hand-written copy here.
import { isTerminalStripeStatus } from "@/lib/subscription-status";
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


/** Stripe's answer for an id it does not hold: a 404 with the code `resource_missing`. */
function isMissingInStripe(err: unknown): boolean {
  const e = err as { code?: unknown; statusCode?: unknown } | null;
  return e?.code === "resource_missing" || e?.statusCode === 404;
}

/** An error the Stripe SDK raised for a request (every one carries a `type` of `Stripe…Error`), as against a bug in this code. */
function isStripeRequestError(err: unknown): boolean {
  const type = (err as { type?: unknown } | null)?.type;
  return typeof type === "string" && type.startsWith("Stripe");
}

/**
 * A payment method still attached to this customer (a detached one keeps being named by the subscription and is not charged). It answers
 * "not attached" ONLY when Stripe says so: the method is attached to nobody or to another customer, or Stripe holds no such method. Any
 * other failure (a timeout, an outage, a rate limit) is rethrown: it is not an answer, and reading it as "not attached" made the card
 * that IS charged look uncharged, so Remove detached it and the heal cleared it.
 */
async function isAttached(stripe: Stripe, customerId: string, pmId: string): Promise<boolean> {
  let pm: Stripe.PaymentMethod;
  try {
    pm = await stripe.paymentMethods.retrieve(pmId);
  } catch (err) {
    if (isMissingInStripe(err)) return false;
    throw err;
  }
  return idOf(pm.customer as string | { id: string } | null) === customerId;
}

async function readSubscription(stripe: Stripe, subscriptionId: string | null): Promise<Stripe.Subscription | null> {
  if (!subscriptionId) return null;
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  return isTerminalStripeStatus(sub.status) ? null : sub;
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
  const live = a.sub && !isTerminalStripeStatus(a.sub.status) ? a.sub : null;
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
 * A hand-over: make `paymentMethodId` (the new payer's card, already attached to the customer) the card that is charged, for a group
 * that is changing payer. The order is what makes it safe, because the subscription's own default outranks the customer's and a heal
 * (`healSubscriptionDefault`: a page view, a webhook) promotes the subscription's own default over the customer's:
 *  1. the subscription's own default becomes the new card, so from the first write the new card is the one charged and a heal can only
 *     promote the new card, never put the previous payer's back as the customer's;
 *  2. then the customer's default;
 *  3. then the subscription's own default is cleared, so the customer default is the one authority.
 * If step 1 fails nothing was written. If step 2 fails, the hand-over did not happen: step 1 is undone (best effort) and the error is
 * rethrown, so the previous payer is still the payer and still charged; should the undo fail too, a card is still charged (the new one),
 * never none. If step 3 fails the new card is already charged: it is logged, and the next heal clears the subscription's own default.
 * A subscription with no own default, or none at all, needs only step 2: nothing outranks the customer's.
 */
export async function handOverCard(stripe: Stripe, a: CardOwner & { paymentMethodId: string }): Promise<void> {
  const sub = await readSubscription(stripe, a.subscriptionId);
  const own = idOf(sub?.default_payment_method as string | { id: string } | null | undefined);
  let movedOwn = false;
  if (sub && own && own !== a.paymentMethodId) {
    await stripe.subscriptions.update(sub.id, { default_payment_method: a.paymentMethodId });
    movedOwn = true;
  }
  try {
    await stripe.customers.update(a.customerId, { invoice_settings: { default_payment_method: a.paymentMethodId } });
  } catch (err) {
    if (sub && movedOwn) {
      await stripe.subscriptions.update(sub.id, { default_payment_method: own! }).catch((undoErr) =>
        log.error({ err: undoErr, subscriptionId: sub.id }, "billing: could not put a subscription's own default card back after a failed hand-over"),
      );
    }
    throw err;
  }
  if (sub && own) {
    await stripe.subscriptions.update(sub.id, { default_payment_method: "" }).catch((err) =>
      log.warn({ err, subscriptionId: sub.id }, "billing: could not clear a subscription's own default card after a hand-over; the next heal does"),
    );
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
 * The payment methods of a payer who is leaving: every method on the customer except `keepId` (the new payer's card), of EVERY type. The
 * hand-over's SetupIntent does not pin `payment_method_types`, so a payer can hold a direct debit as well as cards, and a card-only list
 * left the departing payer's debit funding a group they no longer control. Omitting `type` returns every type on the pinned API version.
 *
 * Made once, when the hand-over commits, and kept: the retirement later works from this list alone (`retireCards`), so a card the new
 * payer saves afterwards is never on it. With no card to keep, a live subscription keeps what it has (never strip the last method off
 * a subscription that is charged): the list is empty. A read that fails throws: a short list would leave a card behind unnoticed.
 */
export async function cardsToRetire(stripe: Stripe, customerId: string, keepId: string | null, liveSubscription: boolean): Promise<string[]> {
  if (!keepId && liveSubscription) return [];
  const methods = await stripe.customers.listPaymentMethods(customerId, { limit: 100 });
  return methods.data.map((m) => m.id).filter((id) => id !== keepId);
}

export interface RetireResult {
  /** Detached by this run. */
  detached: string[];
  /** Already gone: Stripe says it is not attached to this customer (a rerun, or the person removed it). Nothing was written. */
  gone: string[];
  /** On the list, but the card a live subscription is charged on, so left attached. Not an error of this run: something put the previous
   *  payer's card back, and a person should look. */
  kept: string[];
  failed: { id: string; err: unknown }[];
}

/**
 * Detach the methods on `paymentMethodIds` (made by `cardsToRetire`) and only those. Safe to run again and again:
 *  - a method that is not attached any more is `gone`, decided by Stripe's own answer (`isAttached`), never by the error alone: a
 *    second detach is a 400 with no code, and an outage looks the same to a caller that does not ask. A method whose state cannot be read
 *    stays a failure;
 *  - one method failing does not stop the others, and is returned in `failed` for the caller to retry;
 *  - while the group has a LIVE subscription the card it is charged on (the subscription's own default, or the customer's) is never
 *    detached, whatever the list says. If that card cannot be worked out, nothing is detached and the call throws.
 * A group with no live subscription has nothing to charge, so its customer default goes with the rest.
 */
export async function retireCards(stripe: Stripe, a: CardOwner & { paymentMethodIds: readonly string[] }): Promise<RetireResult> {
  const out: RetireResult = { detached: [], gone: [], kept: [], failed: [] };
  if (a.paymentMethodIds.length === 0) return out;
  const [customer, sub] = await Promise.all([stripe.customers.retrieve(a.customerId), readSubscription(stripe, a.subscriptionId)]);
  const customerDefaultId = customer.deleted ? null : idOf(customer.invoice_settings?.default_payment_method);
  const charged = new Set<string>();
  if (sub) {
    const { chargedId, ownDefaultId } = await chargedFrom(stripe, { customerId: a.customerId, customerDefaultId, sub, listedIds: [] });
    for (const id of [chargedId, ownDefaultId, customerDefaultId]) if (id) charged.add(id);
  }
  for (const id of a.paymentMethodIds) {
    if (charged.has(id)) {
      out.kept.push(id);
      continue;
    }
    try {
      await stripe.paymentMethods.detach(id);
      out.detached.push(id);
    } catch (err) {
      const stillAttached = await isAttached(stripe, a.customerId, id).catch(() => true);
      if (stillAttached) out.failed.push({ id, err });
      else out.gone.push(id);
    }
  }
  return out;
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

/**
 * Staff removal (audited by the caller): every copy, the charged card included. A payment method that is not a card (a bank debit) is
 * not in the card list, so it is read directly and removed alone when it is attached to this customer, as staff could always do.
 */
export async function removeCardAsStaff(
  stripe: Stripe,
  a: { customerId: string; paymentMethodId: string },
): Promise<{ detached: string[]; brand: string; last4: string }> {
  const pms = await cardsOf(stripe, a.customerId);
  const copies = copiesOfCard(pms, a.paymentMethodId);
  if (copies.length > 0) {
    const shown = pms.find((p) => p.id === a.paymentMethodId);
    for (const id of copies) await stripe.paymentMethods.detach(id);
    return { detached: copies, brand: shown?.card?.brand ?? "card", last4: shown?.card?.last4 ?? "····" };
  }
  let pm: Stripe.PaymentMethod | null = null;
  try {
    pm = await stripe.paymentMethods.retrieve(a.paymentMethodId);
  } catch (err) {
    if (!isMissingInStripe(err)) throw err;
  }
  if (!pm || idOf(pm.customer as string | { id: string } | null) !== a.customerId) {
    throw new HttpError(400, "That card does not belong to this account.");
  }
  await stripe.paymentMethods.detach(pm.id);
  return { detached: [pm.id], brand: pm.card?.brand ?? "card", last4: pm.card?.last4 ?? "····" };
}

/**
 * The name and email a saved card is given so that Checkout will offer it. The customer's own billing name comes first (a club's name
 * stays a club's), the account's display name only when the customer has none; the email is the account's, else the customer's.
 */
function cardDetailsFor(customer: { name?: string | null; email?: string | null } | null, who: { name?: string | null; email?: string | null }) {
  return { name: customer?.name?.trim() ? customer.name : who.name, email: who.email ?? customer?.email };
}

/**
 * A card just added on the billing page: the person agreed to save it for later purchases (the line beside the form says so), so it is
 * marked `always`, and given the name and email Checkout needs before it will offer a saved card. Only what is missing is added. A
 * customer that cannot be read costs nothing: the card is stamped from the account.
 */
export async function stampSavedCard(
  stripe: Stripe,
  customerId: string,
  pmId: string,
  who: { name?: string | null; email?: string | null },
): Promise<void> {
  let customer: Stripe.Customer | null = null;
  try {
    const read = await stripe.customers.retrieve(customerId);
    customer = read.deleted ? null : read;
  } catch (err) {
    log.warn({ customerId, err }, "billing: could not read the customer to name a saved card; using the account's details");
  }
  const pm = (await stripe.paymentMethods.retrieve(pmId)) as unknown as CardPm;
  const add = offerableDetails({ allow_redisplay: "always", billing_details: pm.billing_details }, cardDetailsFor(customer, who));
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
 * checkout overwrites none of it) and, on the way, that its saved cards can be offered.
 *
 * The card step is best-effort: a failure there must never cost the person their purchase, so it logs and goes on. The read of the
 * customer is not: when Stripe fails for a moment (a timeout, an outage), the facts are unknown, and a checkout built without them
 * would overwrite the saved street address and billing name, so the person gets the existing "try again" answer instead. A customer
 * Stripe holds no record of, or has deleted, returns undefined (the checkout then sends the shape Stripe cannot refuse, as before).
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
    from = cardDetailsFor(customer, who);
  } catch (err) {
    if (isStripeRequestError(err) && !isMissingInStripe(err)) {
      log.warn({ customerId, err }, "billing: could not read the customer before checkout; the checkout is refused rather than overwrite what it has on file");
      throw new HttpError(502, "Checkout could not be opened. Please try again.", "checkout_unavailable");
    }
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
 * cannot be configured here must reach the person as the checkout's own error (or not at all), never as a failure of this preparatory
 * read. The refusal for a customer that could not be read is the one thing that passes through.
 */
export async function customerForCheckout(
  customerId: string | null | undefined,
  who: { name?: string | null; email?: string | null },
): Promise<CustomerFacts | undefined> {
  if (!customerId) return undefined;
  try {
    return await prepareCheckoutCustomer(getStripe(), customerId, who);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    log.warn({ customerId, err }, "billing: could not prepare the customer before checkout");
    return undefined;
  }
}
