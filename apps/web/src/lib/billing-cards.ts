/**
 * The saved-card rules of the billing page, as pure functions (no Stripe, no database), so every branch is unit-tested.
 * `server/usecases/billing-cards.ts` reads and writes Stripe around them.
 *
 * Measured against the Stripe sandbox on 2026-12-07, and the reason each rule is here:
 *  - WHICH CARD IS CHARGED. An invoice is paid by the subscription's own `default_payment_method` if it has one, otherwise by the
 *    customer's `invoice_settings.default_payment_method`. Checkout sets the subscription's own default to the card it was paid with and
 *    leaves the customer default empty; the billing page's "Make default" only ever wrote the customer's, so the card it called the
 *    default was not the card charged. Clearing the subscription's own default (`""`) hands charging to the customer default. A
 *    subscription default whose card was detached still READS as that id, but the charge falls back to the customer default.
 *  - WHAT CHECKOUT OFFERS. A saved card is offered at checkout only when its `allow_redisplay` is in the session's filter AND the card
 *    carries a billing name, an email and a country. The billing page's own form saved `unspecified` cards with a country only, so none
 *    was ever offered. (Cards Checkout itself saves while taking a subscription are `limited`: a second copy of the same physical card.)
 *  - ONE PHYSICAL CARD, SEVERAL PAYMENT METHODS. Saving the same card again makes another payment method, with the same
 *    `card.fingerprint`. The page shows one row per fingerprint.
 */

import { SAVED_CARD_REDISPLAY } from "./checkout-customer";

/** A payment method as `customers.listPaymentMethods` returns it: only what these rules read. */
export interface CardPm {
  id: string;
  type?: string | null;
  /** Unix seconds. */
  created?: number | null;
  allow_redisplay?: string | null;
  billing_details?: {
    name?: string | null;
    email?: string | null;
    address?: { country?: string | null } | null;
  } | null;
  card?: {
    brand?: string | null;
    last4?: string | null;
    exp_month?: number;
    exp_year?: number;
    fingerprint?: string | null;
  } | null;
}

export interface PaymentMethodRow {
  /** The copy this row stands for: the charged copy of the card when there is one, else the newest. "Make default" promotes it. */
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
  /** This is the card that is charged (any copy of it is). */
  isDefault: boolean;
  /** EVERY payment method that is this physical card, `id` first. "Remove" detaches all of them. */
  copyIds: string[];
}

/** The same physical card has the same fingerprint; a card without one is its own card. */
export function physicalCardKey(pm: Pick<CardPm, "id" | "card">): string {
  return pm.card?.fingerprint ? `fp:${pm.card.fingerprint}` : `pm:${pm.id}`;
}

/**
 * The card Stripe charges: the subscription's own default when it has one that is still attached to the customer, else the customer's.
 * The caller resolves "still attached" (a detached card keeps being named by the subscription and is not charged).
 */
export function chargedPaymentMethodId(a: {
  subscriptionDefault: string | null;
  customerDefault: string | null;
}): string | null {
  return a.subscriptionDefault ?? a.customerDefault ?? null;
}

const byNewest = (a: CardPm, b: CardPm): number =>
  (b.created ?? 0) - (a.created ?? 0) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);

/** One row per physical card; the default (charged) card first, the rest in the order Stripe listed them. */
export function paymentMethodRows(pms: CardPm[], chargedId: string | null): PaymentMethodRow[] {
  const groups = new Map<string, CardPm[]>();
  for (const pm of pms) {
    if (pm.type !== "card" || !pm.card) continue;
    const key = physicalCardKey(pm);
    groups.set(key, [...(groups.get(key) ?? []), pm]);
  }
  return [...groups.values()]
    .map((copies) => {
      const shown = copies.find((c) => c.id === chargedId) ?? [...copies].sort(byNewest)[0]!;
      return {
        id: shown.id,
        brand: shown.card?.brand ?? "card",
        last4: shown.card?.last4 ?? "····",
        expMonth: shown.card?.exp_month ?? 0,
        expYear: shown.card?.exp_year ?? 0,
        isDefault: copies.some((c) => c.id === chargedId),
        copyIds: [shown.id, ...copies.filter((c) => c !== shown).sort(byNewest).map((c) => c.id)],
      };
    })
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
}

/** Every payment method that is the same physical card as `pmId` (itself included), read from the customer's own list. */
export function copiesOfCard(pms: CardPm[], pmId: string): string[] {
  const one = pms.find((p) => p.id === pmId);
  if (!one) return [];
  const key = physicalCardKey(one);
  return pms.filter((p) => p.type === "card" && physicalCardKey(p) === key).map((p) => p.id);
}

/** `allow_redisplay` values a checkout offers a card back under: the very list the checkout sends (checkout-customer.ts). */
const OFFERABLE_CONSENT: ReadonlySet<string> = new Set(SAVED_CARD_REDISPLAY);

/**
 * What to write on a saved card so Checkout offers it again: the name and email it lacks, taken from `who`. Null when there is
 * nothing to add or nothing to add it from, and for a card saved under no consent (`limited`), which is never offered.
 * The country is not ours to invent: the card form always collects it.
 */
export function offerableDetails(
  pm: Pick<CardPm, "allow_redisplay" | "billing_details">,
  who: { name?: string | null; email?: string | null },
): { name?: string; email?: string } | null {
  if (!OFFERABLE_CONSENT.has(pm.allow_redisplay ?? "unspecified")) return null;
  const name = !pm.billing_details?.name?.trim() ? who.name?.trim() : undefined;
  const email = !pm.billing_details?.email?.trim() ? who.email?.trim() : undefined;
  const add = { ...(name ? { name } : {}), ...(email ? { email } : {}) };
  return Object.keys(add).length > 0 ? add : null;
}

/**
 * Checkout leaves its own card on the SUBSCRIPTION and nothing on the customer, so the customer default (the one authority the page
 * writes) disagrees with what is charged. Healing keeps what is charged exactly as it is, and moves the authority:
 *  - `promote`: the card to write as the customer default first (the subscription's own default, when it is an attached card the
 *    customer default does not already name), so the charged card never changes;
 *  - `clearSubscription`: then drop the subscription's own default, so the customer default is the only one.
 * Nothing to heal (no own default) is the empty plan. A subscription default that is no longer attached is cleared without promoting.
 */
export function defaultHealPlan(a: {
  subscriptionDefault: string | null;
  subscriptionDefaultAttached: boolean;
  customerDefault: string | null;
}): { promote: string | null; clearSubscription: boolean } {
  if (!a.subscriptionDefault) return { promote: null, clearSubscription: false };
  const promote = a.subscriptionDefaultAttached && a.subscriptionDefault !== a.customerDefault ? a.subscriptionDefault : null;
  return { promote, clearSubscription: true };
}
