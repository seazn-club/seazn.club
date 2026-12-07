// The saved-card behaviour of billing, driven through the real orchestrator against a stateful fake of Stripe (_fake-stripe-cards.ts) that
// models what Stripe was measured to do in the sandbox on 2026-12-07. Every expectation reads the fake's own rule for "which card is
// charged now" (`charged()`), never the list of calls the code under test made.
//
// Prod, 2026-12: a card marked default was not the card charged (Checkout leaves its card on the SUBSCRIPTION, and the billing page only
// wrote the CUSTOMER default); a Retry payment charged the old card; and Remove allowed the card that was really charged.
//
// DB-free: the orchestrator takes the Stripe client as an argument.
// Sport: not applicable. Billing does not vary by sport.
import { describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/errors";
import { customerCheckoutParams } from "@/lib/checkout-customer";
import { paymentMethodRows } from "@/lib/billing-cards";
import { fakeStripeCards } from "./_fake-stripe-cards";

const h = vi.hoisted(() => ({ client: (): unknown => ({}) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/stripe", () => ({ getStripe: () => h.client() }));

import {
  chargedCard,
  customerForCheckout,
  healSubscriptionDefault,
  makeCardDefault,
  makeCardsOfferable,
  prepareCheckoutCustomer,
  removeCard,
  removeCardAsStaff,
  stampSavedCard,
} from "../billing-cards";

const WHO = { name: "Pat Payer", email: "pat@example.com" };
const COMPLETE = { name: "Pat Payer", email: "pat@example.com", address: { country: "GB" } };

/** A Checkout subscription: it holds the card the person paid with, and the customer holds none. */
const checkoutState = () =>
  fakeStripeCards({
    pms: [{ id: "pm_visa", fingerprint: "fp_visa" }, { id: "pm_mc", fingerprint: "fp_mc" }],
    customerDefault: null,
    subscriptionDefault: "pm_visa",
  });
const owner = (f: ReturnType<typeof fakeStripeCards>) => ({ customerId: f.customerId, subscriptionId: f.state.sub?.id ?? null });

describe("healSubscriptionDefault", () => {
  it("Checkout's case: the card charged stays the card charged, and the customer default becomes the only authority", async () => {
    const f = checkoutState();
    expect(f.charged(), "premise: Checkout's card is the charged one").toBe("pm_visa");
    expect(await healSubscriptionDefault(f.stripe, owner(f))).toBe("healed");
    expect(f.charged()).toBe("pm_visa");
    expect(f.state.customer.defaultPm, "the customer default now names it").toBe("pm_visa");
    expect(f.state.sub!.defaultPm, "the subscription has none of its own").toBeNull();
  });

  it("when the two disagree, what is CHARGED (the subscription's) is kept, not the customer's", async () => {
    const f = checkoutState();
    f.state.customer.defaultPm = "pm_mc";
    expect(f.charged(), "premise: the subscription wins").toBe("pm_visa");
    await healSubscriptionDefault(f.stripe, owner(f));
    expect(f.charged()).toBe("pm_visa");
    expect(f.state.customer.defaultPm).toBe("pm_visa");
    expect(f.state.sub!.defaultPm).toBeNull();
  });

  it("does nothing, and writes nothing, when the subscription has no default of its own (the empty case)", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_visa", fingerprint: "fp_visa" }], customerDefault: "pm_visa", subscriptionDefault: null });
    expect(await healSubscriptionDefault(f.stripe, owner(f))).toBe("nothing");
    expect(f.writes).toEqual([]);
    expect(f.charged()).toBe("pm_visa");
  });

  it("does nothing for a customer with no subscription at all", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_visa", fingerprint: "fp_visa" }], customerDefault: "pm_visa", subscriptionId: null });
    expect(await healSubscriptionDefault(f.stripe, owner(f))).toBe("nothing");
    expect(f.writes).toEqual([]);
  });

  it("a second run is a no-op (a replayed event heals nothing twice)", async () => {
    const f = checkoutState();
    await healSubscriptionDefault(f.stripe, owner(f));
    const after = f.writes.length;
    expect(await healSubscriptionDefault(f.stripe, owner(f))).toBe("nothing");
    expect(f.writes.length).toBe(after);
    expect(f.charged()).toBe("pm_visa");
  });

  it("a REPLAYED old event cannot undo a later choice: the subscription is read fresh, so it sees no own default and leaves the new card alone", async () => {
    const f = checkoutState();
    await healSubscriptionDefault(f.stripe, owner(f)); // the first run, on the original event
    await makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_mc" }); // the person's later choice
    expect(f.charged()).toBe("pm_mc");
    // The old event is delivered again. Its payload still says the subscription's default was pm_visa; the code must not believe it.
    expect(await healSubscriptionDefault(f.stripe, owner(f))).toBe("nothing");
    expect(f.charged(), "the later choice stands").toBe("pm_mc");
  });

  it("a subscription default whose card was detached is cleared and NOT promoted: the card that is charged does not change", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_gone", fingerprint: "fp_g", attached: false }, { id: "pm_keep", fingerprint: "fp_k" }],
      customerDefault: "pm_keep",
      subscriptionDefault: "pm_gone",
    });
    expect(f.charged(), "premise: a detached sub default is not charged").toBe("pm_keep");
    await healSubscriptionDefault(f.stripe, owner(f));
    expect(f.charged()).toBe("pm_keep");
    expect(f.state.customer.defaultPm).toBe("pm_keep");
    expect(f.state.sub!.defaultPm).toBeNull();
  });

  it("when Stripe cannot say whether the subscription's default card is attached, it writes nothing (it never clears a card it could not see)", async () => {
    const f = checkoutState();
    f.failOn.add("paymentMethods.retrieve");
    await expect(healSubscriptionDefault(f.stripe, owner(f))).rejects.toBeTruthy();
    expect(f.writes).toEqual([]);
    expect(f.charged(), "the card charged did not change").toBe("pm_visa");
  });

  it("leaves a canceled subscription alone (Stripe refuses to update one)", async () => {
    const f = checkoutState();
    f.state.sub!.status = "canceled";
    expect(await healSubscriptionDefault(f.stripe, owner(f))).toBe("nothing");
    expect(f.writes).toEqual([]);
  });

  it("a Stripe failure half way never changes the card that is charged: the customer default is written first", async () => {
    const f = checkoutState();
    f.failOn.add("subscriptions.update");
    await expect(healSubscriptionDefault(f.stripe, owner(f))).rejects.toThrow(/subscriptions\.update failed/);
    expect(f.charged(), "still the same card").toBe("pm_visa");
    f.failOn.clear();
    await healSubscriptionDefault(f.stripe, owner(f));
    expect(f.charged()).toBe("pm_visa");
    expect(f.state.sub!.defaultPm).toBeNull();
  });

  it("and when it is the customer-default write that fails, the subscription's own default has not been cleared yet", async () => {
    const f = checkoutState();
    f.failOn.add("customers.update");
    await expect(healSubscriptionDefault(f.stripe, owner(f))).rejects.toThrow(/customers\.update failed/);
    expect(f.charged(), "still the same card").toBe("pm_visa");
    expect(f.state.sub!.defaultPm, "nothing was cleared").toBe("pm_visa");
  });
});

describe("makeCardDefault", () => {
  it("makes the chosen card the one that is CHARGED even when Checkout's card sits on the subscription (the reported fault)", async () => {
    const f = checkoutState();
    await makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_mc" });
    expect(f.charged()).toBe("pm_mc");
    expect(f.state.customer.defaultPm).toBe("pm_mc");
    expect(f.state.sub!.defaultPm).toBeNull();
  });

  it("with no own default on the subscription it writes the customer default only", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_a", fingerprint: "fa" }, { id: "pm_b", fingerprint: "fb" }], customerDefault: "pm_a", subscriptionDefault: null });
    await makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_b" });
    expect(f.charged()).toBe("pm_b");
    expect(f.writes.filter((w) => w.startsWith("subscriptions.update"))).toEqual([]);
  });

  it("works for a customer with no subscription (an Event Pass buyer)", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_a", fingerprint: "fa" }], subscriptionId: null });
    await makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_a" });
    expect(f.charged()).toBe("pm_a");
  });

  it("if clearing the subscription's default fails, the choice is not lost: the customer default is set, the error reaches the person, and a retry completes it", async () => {
    const f = checkoutState();
    f.failOn.add("subscriptions.update");
    await expect(makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_mc" })).rejects.toThrow();
    expect(f.state.customer.defaultPm).toBe("pm_mc");
    expect(f.charged(), "not yet effective, and the page will say so (it reads the charged card)").toBe("pm_visa");
    f.failOn.clear();
    await makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_mc" });
    expect(f.charged()).toBe("pm_mc");
  });
});

describe("chargedCard", () => {
  it("reports the card that is charged, the subscription's own default, and the customer's", async () => {
    const f = checkoutState();
    f.state.customer.defaultPm = "pm_mc";
    expect(await chargedCard(f.stripe, owner(f))).toEqual({ chargedId: "pm_visa", ownDefaultId: "pm_visa", customerDefaultId: "pm_mc" });
  });
  it("ignores a subscription default whose card is detached, and reports none for a customer with nothing", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_gone", fingerprint: "f", attached: false }], customerDefault: null, subscriptionDefault: "pm_gone" });
    expect(await chargedCard(f.stripe, owner(f))).toEqual({ chargedId: null, ownDefaultId: null, customerDefaultId: null });
  });
  it("does not guess when Stripe cannot say whether the subscription's default card is attached: it throws, it does not report 'not charged'", async () => {
    const f = checkoutState();
    f.failOn.add("paymentMethods.retrieve");
    await expect(chargedCard(f.stripe, owner(f))).rejects.toBeTruthy();
  });
});

describe("removeCard (the person's own Remove)", () => {
  const twoCopies = () =>
    fakeStripeCards({
      pms: [
        { id: "pm_page", fingerprint: "fp_visa", allow_redisplay: "always", created: 100 },
        { id: "pm_checkout", fingerprint: "fp_visa", allow_redisplay: "limited", created: 200 },
        { id: "pm_mc", fingerprint: "fp_mc" },
      ],
      customerDefault: "pm_mc",
      subscriptionDefault: null,
    });

  it("detaches EVERY copy of the physical card, and nothing else", async () => {
    const f = twoCopies();
    const r = await removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_page" });
    expect(r.detached.slice().sort()).toEqual(["pm_checkout", "pm_page"]);
    expect([...f.state.pms.values()].filter((p) => p.attached).map((p) => p.id)).toEqual(["pm_mc"]);
    expect(f.charged()).toBe("pm_mc");
  });

  it("refuses the card that is CHARGED because it is the subscription's own default, though the customer default is another card (the guard read only the customer's)", async () => {
    const f = checkoutState();
    f.state.customer.defaultPm = "pm_mc";
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_visa" })).rejects.toMatchObject({ status: 400 });
    expect(f.writes).toEqual([]);
  });

  it("refuses a card whose OTHER copy is the one charged: removing the shown copy must not remove the charged one", async () => {
    const f = twoCopies();
    f.state.customer.defaultPm = "pm_checkout";
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_page" })).rejects.toBeInstanceOf(HttpError);
    expect(f.writes).toEqual([]);
  });

  it("refuses the customer default", async () => {
    const f = twoCopies();
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_mc" })).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a payment method that is not on this customer, and a second removal of the same card", async () => {
    const f = twoCopies();
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_nope" })).rejects.toBeTruthy();
    await removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_page" });
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_page" })).rejects.toMatchObject({ status: 400 });
  });

  it("a subscription default that points at a card already detached does not block removing another card", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_gone", fingerprint: "fg", attached: false }, { id: "pm_a", fingerprint: "fa" }, { id: "pm_b", fingerprint: "fb" }],
      customerDefault: "pm_a",
      subscriptionDefault: "pm_gone",
    });
    await removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_b" });
    expect(f.charged()).toBe("pm_a");
  });

  it("a subscription default that names a card Stripe no longer holds at all (resource_missing) does not block removing another card", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_a", fingerprint: "fa" }, { id: "pm_b", fingerprint: "fb" }],
      customerDefault: "pm_a",
      subscriptionDefault: "pm_never_existed_here",
    });
    await removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_b" });
    expect(f.charged()).toBe("pm_a");
  });

  // I1 (review of b7eaca0a1e): `isAttached` turned ANY error into "not attached", so a Stripe hiccup while asking whether the subscription's
  // own default card is attached made the charged card look like it was not charged, and Remove detached it.
  it("FAILS CLOSED: when Stripe cannot say whether the card the subscription charges is still attached, nothing is detached", async () => {
    const f = checkoutState();
    f.state.customer.defaultPm = "pm_mc";
    expect(f.charged(), "premise: the card the subscription names is the one charged, not the customer's").toBe("pm_visa");
    f.failOn.add("paymentMethods.retrieve");
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_visa" })).rejects.toBeTruthy();
    expect(f.writes.filter((w) => w.startsWith("paymentMethods.detach")), "no card was detached").toEqual([]);
    expect(f.charged(), "and the card charged is still the one that was").toBe("pm_visa");
  });

  it("FAILS CLOSED on every read it depends on: the subscription, the customer, and the card list", async () => {
    const reads = ["subscriptions.retrieve", "customers.retrieve", "customers.listPaymentMethods"] as const;
    let checked = 0;
    for (const name of reads) {
      const f = checkoutState();
      f.state.customer.defaultPm = "pm_mc";
      f.failOn.add(name);
      await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_visa" }), name).rejects.toBeTruthy();
      expect(f.writes, name).toEqual([]);
      checked++;
    }
    expect(checked, "anti-vacuity: both reads were swept").toBe(reads.length);
  });

  // The customer-default leg of the guard on its own: the card CHARGED is another card (the subscription's own default), so the leg that
  // reads the charged card cannot refuse; only the customer-default leg, applied to EVERY copy, can.
  it("refuses a card whose OTHER copy is the customer default, when a third card is the one charged (the customer-default leg, through a copy)", async () => {
    const f = fakeStripeCards({
      pms: [
        { id: "pm_page", fingerprint: "fp_visa", allow_redisplay: "always", created: 100 },
        { id: "pm_checkout", fingerprint: "fp_visa", allow_redisplay: "limited", created: 200 },
        { id: "pm_mc", fingerprint: "fp_mc" },
      ],
      customerDefault: "pm_checkout",
      subscriptionDefault: "pm_mc",
    });
    expect(f.charged(), "premise: a third card is the one charged").toBe("pm_mc");
    await expect(removeCard(f.stripe, { ...owner(f), paymentMethodId: "pm_page" })).rejects.toMatchObject({ status: 400 });
    expect(f.writes).toEqual([]);
  });
});

describe("removeCardAsStaff", () => {
  it("detaches every copy, the charged card included (the deliberate staff exception), and reports the card for the audit row", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_1", fingerprint: "fp", created: 1 }, { id: "pm_2", fingerprint: "fp", created: 2 }],
      customerDefault: "pm_1",
      subscriptionDefault: null,
    });
    const r = await removeCardAsStaff(f.stripe, { customerId: f.customerId, paymentMethodId: "pm_1" });
    expect(r.detached.slice().sort()).toEqual(["pm_1", "pm_2"]);
    expect(r.brand).toBe("visa");
    expect(f.charged()).toBeNull();
  });

  // Before this branch staff could detach ANY payment method of the customer. The card list the new code reads is cards only.
  it("still removes a payment method that is not a card (a bank debit), alone, as it did before the copies were grouped", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_card", fingerprint: "fp" }, { id: "pm_sepa", fingerprint: null, type: "sepa_debit" }],
      customerDefault: "pm_card",
      subscriptionDefault: null,
    });
    const r = await removeCardAsStaff(f.stripe, { customerId: f.customerId, paymentMethodId: "pm_sepa" });
    expect(r.detached).toEqual(["pm_sepa"]);
    expect(f.state.pms.get("pm_sepa")!.attached).toBe(false);
    expect(f.state.pms.get("pm_card")!.attached, "the card is untouched").toBe(true);
  });

  it("refuses a payment method that is detached or does not exist, card or not", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_gone", fingerprint: null, type: "sepa_debit", attached: false }, { id: "pm_card", fingerprint: "fp" }],
      customerDefault: null,
      subscriptionDefault: null,
    });
    let refused = 0;
    for (const id of ["pm_gone", "pm_never"]) {
      await expect(removeCardAsStaff(f.stripe, { customerId: f.customerId, paymentMethodId: id }), id).rejects.toMatchObject({ status: 400 });
      refused++;
    }
    expect(refused, "anti-vacuity: both ids were tried").toBe(2);
    expect(f.writes).toEqual([]);
  });
});

describe("stampSavedCard: a card added on the billing page is saved with consent, and with what Checkout needs to offer it", () => {
  it("sets allow_redisplay to always and adds the payer's name and email, keeping the country the form collected", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_new", fingerprint: "fn", billing_details: { address: { country: "GB" } } }] });
    await stampSavedCard(f.stripe, f.customerId, "pm_new", WHO);
    const pm = f.state.pms.get("pm_new")!;
    expect(pm.allow_redisplay).toBe("always");
    expect(pm.billing_details).toEqual({ name: "Pat Payer", email: "pat@example.com", address: { country: "GB" } });
  });
  // Review of b7eaca0a1e: the account's display name was written onto the card even when the customer already has a billing name.
  it("the customer's billing name comes first; the account's display name only when the customer has none", async () => {
    const named = fakeStripeCards({ customer: { name: "Acme Ltd" }, pms: [{ id: "pm_new", fingerprint: "fn", billing_details: { address: { country: "GB" } } }] });
    await stampSavedCard(named.stripe, named.customerId, "pm_new", WHO);
    expect(named.state.pms.get("pm_new")!.billing_details, "the billing name wins over the display name").toMatchObject({ name: "Acme Ltd", email: "pat@example.com" });
    const unnamed = fakeStripeCards({ customer: { name: "  " }, pms: [{ id: "pm_new", fingerprint: "fn", billing_details: { address: { country: "GB" } } }] });
    await stampSavedCard(unnamed.stripe, unnamed.customerId, "pm_new", WHO);
    expect(unnamed.state.pms.get("pm_new")!.billing_details, "a blank billing name is none").toMatchObject({ name: "Pat Payer" });
  });
  it("when the customer cannot be read, the card is still stamped, from the account", async () => {
    const f = fakeStripeCards({ customer: { name: "Acme Ltd" }, pms: [{ id: "pm_new", fingerprint: "fn", billing_details: { address: { country: "GB" } } }] });
    f.failOn.add("customers.retrieve");
    await stampSavedCard(f.stripe, f.customerId, "pm_new", WHO);
    expect(f.state.pms.get("pm_new")!.allow_redisplay).toBe("always");
    expect(f.state.pms.get("pm_new")!.billing_details).toMatchObject({ name: "Pat Payer" });
  });
  it("does not overwrite a name the card already carries", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_new", fingerprint: "fn", billing_details: { name: "Card Holder" } }] });
    await stampSavedCard(f.stripe, f.customerId, "pm_new", WHO);
    expect(f.state.pms.get("pm_new")!.billing_details).toMatchObject({ name: "Card Holder", email: "pat@example.com" });
  });
});

describe("makeCardsOfferable: cards saved before this change are made offerable too, without consent being invented and without detaching anything", () => {
  const mixed = () =>
    fakeStripeCards({
      customer: COMPLETE,
      pms: [
        { id: "pm_old_page", fingerprint: "fp1", allow_redisplay: "unspecified", billing_details: { address: { country: "GB" } } },
        { id: "pm_checkout_copy", fingerprint: "fp1", allow_redisplay: "limited", billing_details: { address: { country: "GB" } } },
        { id: "pm_always", fingerprint: "fp2", allow_redisplay: "always", billing_details: { name: "A", email: "a@b.c", address: { country: "GB" } } },
      ],
    });

  it("fills the missing name and email on the unspecified card only; limited copies and complete cards are untouched", async () => {
    const f = mixed();
    expect(await makeCardsOfferable(f.stripe, f.customerId, WHO)).toBe(1);
    expect(f.state.pms.get("pm_old_page")!.billing_details).toMatchObject({ name: "Pat Payer", email: "pat@example.com" });
    expect(f.state.pms.get("pm_old_page")!.allow_redisplay, "consent is not invented").toBe("unspecified");
    expect(f.writes.filter((w) => w.includes("pm_checkout_copy") || w.includes("pm_always")), "the limited copy and the complete card are not written").toEqual([]);
    expect(f.writes.filter((w) => w.startsWith("paymentMethods.detach"))).toEqual([]);
  });
  it("a second run writes nothing", async () => {
    const f = mixed();
    await makeCardsOfferable(f.stripe, f.customerId, WHO);
    const n = f.writes.length;
    expect(await makeCardsOfferable(f.stripe, f.customerId, WHO)).toBe(0);
    expect(f.writes.length).toBe(n);
  });
  it("with nothing to fill them from (no name, no email) it writes nothing; with no cards it writes nothing", async () => {
    const f = mixed();
    expect(await makeCardsOfferable(f.stripe, f.customerId, {})).toBe(0);
    expect(f.writes).toEqual([]);
    const empty = fakeStripeCards({ pms: [] });
    expect(await makeCardsOfferable(empty.stripe, empty.customerId, WHO)).toBe(0);
  });
});

describe("prepareCheckoutCustomer: what every checkout reads about a reused customer", () => {
  it("returns what the customer already has (street, name) and makes its cards offerable", async () => {
    const f = fakeStripeCards({
      customer: { name: "Acme Ltd", address: { line1: "1 High St", country: "GB" } },
      pms: [{ id: "pm_old", fingerprint: "fp", billing_details: { address: { country: "GB" } } }],
    });
    expect(await prepareCheckoutCustomer(f.stripe, f.customerId, WHO)).toEqual({ hasStreetAddress: true, hasName: true });
    expect(f.state.pms.get("pm_old")!.billing_details, "the customer's billing name first, the account's email").toMatchObject({ name: "Acme Ltd", email: "pat@example.com" });
  });
  it("a customer with neither: both false", async () => {
    const f = fakeStripeCards({ pms: [] });
    expect(await prepareCheckoutCustomer(f.stripe, f.customerId, WHO)).toEqual({ hasStreetAddress: false, hasName: false });
  });
  it("no customer yet (a first purchase): undefined, and no Stripe call", async () => {
    const f = fakeStripeCards({ pms: [] });
    expect(await prepareCheckoutCustomer(f.stripe, null, WHO)).toBeUndefined();
    expect(await prepareCheckoutCustomer(f.stripe, undefined, WHO)).toBeUndefined();
  });
  it("a failure while making cards offerable never costs the person their checkout: the facts still come back", async () => {
    const f = fakeStripeCards({ customer: { name: "Acme", address: { line1: "1 High St", country: "GB" } }, pms: [{ id: "pm_old", fingerprint: "fp" }] });
    f.failOn.add("paymentMethods.update");
    expect(await prepareCheckoutCustomer(f.stripe, f.customerId, WHO)).toEqual({ hasStreetAddress: true, hasName: true });
  });
  it("a customer Stripe has deleted: undefined, and nothing is written to its cards", async () => {
    const f = fakeStripeCards({ customer: { deleted: true }, pms: [{ id: "pm_old", fingerprint: "fp" }] });
    expect(await prepareCheckoutCustomer(f.stripe, f.customerId, WHO)).toBeUndefined();
    expect(f.writes).toEqual([]);
  });
  it("fills a card's missing name and email from the customer's own when the payer's account has none", async () => {
    const f = fakeStripeCards({
      customer: { name: "Acme Ltd", email: "billing@acme.example", address: { line1: "1 High St", country: "GB" } },
      pms: [{ id: "pm_old", fingerprint: "fp", allow_redisplay: "always", billing_details: { address: { country: "GB" } } }],
    });
    await prepareCheckoutCustomer(f.stripe, f.customerId, {});
    expect(f.state.pms.get("pm_old")!.billing_details).toMatchObject({ name: "Acme Ltd", email: "billing@acme.example" });
  });
  it("a customer Stripe holds no record of (resource_missing): undefined, as before, so the checkout falls back to the shape that cannot be refused", async () => {
    const f = fakeStripeCards({ pms: [] });
    expect(await prepareCheckoutCustomer(f.stripe, "cus_other", WHO)).toBeUndefined();
  });
  // Review of b7eaca0a1e: when the read failed the checkout sent both `customer_update`s, and a read that fails for a moment then
  // overwrote a saved street address and billing name. A person who has them gets "try again" instead.
  it("a customer that cannot be read because Stripe failed for a moment: the checkout is REFUSED with the existing try-again answer, and nothing is written", async () => {
    const f = fakeStripeCards({ customer: { name: "Acme", address: { line1: "1 High St", country: "GB" } }, pms: [{ id: "pm_old", fingerprint: "fp" }] });
    f.failOn.add("customers.retrieve");
    const err = await prepareCheckoutCustomer(f.stripe, f.customerId, WHO).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HttpError);
    expect(err).toMatchObject({ status: 502, code: "checkout_unavailable", message: "Checkout could not be opened. Please try again." });
    expect(f.writes).toEqual([]);
  });
  it("every kind of Stripe failure that is not 'no such customer' refuses the checkout (a timeout, an outage, a rate limit)", async () => {
    let checked = 0;
    for (const type of ["StripeConnectionError", "StripeAPIError", "StripeRateLimitError"]) {
      const stripe = { customers: { retrieve: async () => { throw Object.assign(new Error("boom"), { type }); } } } as unknown as Parameters<typeof prepareCheckoutCustomer>[0];
      await expect(prepareCheckoutCustomer(stripe, "cus_x", WHO), type).rejects.toMatchObject({ status: 502, code: "checkout_unavailable" });
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(3);
  });
});

describe("no path here ever detaches a card on its own", () => {
  it("heal, choose, stamp and offerable together write no detach", async () => {
    const f = checkoutState();
    await healSubscriptionDefault(f.stripe, owner(f));
    await makeCardDefault(f.stripe, { ...owner(f), paymentMethodId: "pm_mc" });
    await stampSavedCard(f.stripe, f.customerId, "pm_mc", WHO);
    await makeCardsOfferable(f.stripe, f.customerId, WHO);
    await prepareCheckoutCustomer(f.stripe, f.customerId, WHO);
    expect(f.writes.length, "anti-vacuity: the sequence did write").toBeGreaterThan(0);
    expect(f.writes.filter((w) => w.startsWith("paymentMethods.detach"))).toEqual([]);
  });
});


describe("customerForCheckout: the five checkouts' one call", () => {
  it("is undefined with no customer, and a Stripe that cannot be built here costs the person nothing but the preparation (the checkout then meets the same fault itself)", async () => {
    h.client = () => {
      throw new Error("no stripe key");
    };
    expect(await customerForCheckout(null, WHO)).toBeUndefined();
    expect(await customerForCheckout("cus_x", WHO)).toBeUndefined();
  });
  it("passes the refusal through: a customer that cannot be read for a moment is not a checkout that overwrites the saved address", async () => {
    const f = fakeStripeCards({ customer: { name: "Acme", address: { line1: "1 High St", country: "GB" } }, pms: [] });
    f.failOn.add("customers.retrieve");
    h.client = () => f.stripe;
    await expect(customerForCheckout(f.customerId, WHO)).rejects.toMatchObject({ status: 502, code: "checkout_unavailable" });
  });
  it("on a working client it returns the facts", async () => {
    const f = fakeStripeCards({ customer: { name: "Acme", address: { line1: "1 High St", country: "GB" } }, pms: [] });
    h.client = () => f.stripe;
    expect(await customerForCheckout(f.customerId, WHO)).toEqual({ hasStreetAddress: true, hasName: true });
  });
});

// What the payer sees on a SECOND purchase, for each way a card came to be saved. The filters are the ones the real checkout builders
// send (customerCheckoutParams), and the offer rule is the one measured in the sandbox (the fake's `offeredAtCheckout`), so a change to
// either moves this sequence.
describe("the second purchase: which saved card Checkout offers back", () => {
  const filtersOfSecondCheckout = (): readonly string[] =>
    customerCheckoutParams({ customerId: "cus_1", facts: { hasStreetAddress: true, hasName: true }, mode: "subscription" }).saved_payment_method_options!.allow_redisplay_filters!;

  it("a card added on the billing page is offered (consent given by the form, name and email stamped)", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_new", fingerprint: "fp", billing_details: { address: { country: "GB" } } }] });
    expect(f.offeredAtCheckout(filtersOfSecondCheckout()), "premise: as the form saves it, nothing is offered").toEqual([]);
    await stampSavedCard(f.stripe, f.customerId, "pm_new", WHO);
    expect(f.offeredAtCheckout(filtersOfSecondCheckout())).toEqual(["pm_new"]);
  });

  it("a card saved on the billing page BEFORE this change is offered once the checkout has prepared the customer", async () => {
    const f = fakeStripeCards({ pms: [{ id: "pm_old", fingerprint: "fp", allow_redisplay: "unspecified", billing_details: { address: { country: "GB" } } }] });
    expect(f.offeredAtCheckout(filtersOfSecondCheckout())).toEqual([]);
    await prepareCheckoutCustomer(f.stripe, f.customerId, WHO);
    expect(f.offeredAtCheckout(filtersOfSecondCheckout())).toEqual(["pm_old"]);
  });

  it("a card Checkout saved itself in subscription mode (limited) is NOT offered after the subscription is canceled: the payer sees the card form, with Checkout's own box to keep a card", async () => {
    const f = fakeStripeCards({
      pms: [{ id: "pm_checkout", fingerprint: "fp", allow_redisplay: "limited", billing_details: { name: "Pat Cardholder", email: "pat@example.com", address: { country: "GB" } } }],
      subscriptionStatus: "canceled",
    });
    await prepareCheckoutCustomer(f.stripe, f.customerId, WHO);
    expect(f.offeredAtCheckout(filtersOfSecondCheckout()), "complete details do not matter: consent does").toEqual([]);
    const second = customerCheckoutParams({ customerId: f.customerId, facts: { hasStreetAddress: true, hasName: true }, mode: "subscription" });
    expect(second.saved_payment_method_options?.payment_method_save, "the payer can agree there").toBe("enabled");
  });

  it("when the payer ticks Checkout's box on the next purchase the card becomes an `always` copy, is offered from then on, and the billing page still shows ONE card", async () => {
    const f = fakeStripeCards({
      pms: [
        { id: "pm_checkout", fingerprint: "fp", allow_redisplay: "limited", created: 100, billing_details: { name: "Pat", email: "pat@example.com", address: { country: "GB" } } },
        { id: "pm_ticked", fingerprint: "fp", allow_redisplay: "always", created: 200, billing_details: { name: "Pat", email: "pat@example.com", address: { country: "GB" } } },
      ],
    });
    expect(f.offeredAtCheckout(filtersOfSecondCheckout())).toEqual(["pm_ticked"]);
    const rows = paymentMethodRows(
      (await f.stripe.customers.listPaymentMethods(f.customerId, { type: "card" })).data as never,
      null,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.copyIds.slice().sort()).toEqual(["pm_checkout", "pm_ticked"]);
  });
});
