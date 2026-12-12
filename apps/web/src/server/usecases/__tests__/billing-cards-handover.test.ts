// The card side of a hand-over: the new payer's card becomes the card CHARGED, in an order that leaves no moment without a chargeable card
// and no way for the previous payer's card to come back.
//
// The order is the requirement (task C6, point 1): first the subscription's own default card becomes the new card, then the customer's
// default, then the subscription's own default is cleared so the customer default is the one authority. Why that order: a heal (a page view,
// a webhook) promotes the subscription's own default over the customer's, so a heal landing while the previous payer's card is still the
// subscription's own put it back as the customer's. With the new card there first, a heal can only promote the new card.
//
// Stripe is the stateful fake (`_fake-stripe-cards.ts`); every expectation reads its own rule for "which card is charged" (`charged()`),
// not the call list, except the one test that pins the ORDER of writes, which the brief states. No database. Sport: not applicable.
import { describe, expect, it } from "vitest";
import { fakeStripeCards } from "./_fake-stripe-cards";
import { handOverCard, healSubscriptionDefault } from "../billing-cards";

const CUSTOMER = "cus_ho";
const SUB = "sub_ho";

/** The previous payer's card is the subscription's OWN default (what Checkout leaves) and the customer's; the heir's was just confirmed. */
function checkoutGroup(over: { subscription?: string | null; subscriptionDefault?: string | null } = {}) {
  const subscription = over.subscription === undefined ? SUB : over.subscription;
  return fakeStripeCards({
    customerId: CUSTOMER,
    subscriptionId: subscription,
    pms: [
      { id: "pm_previous", fingerprint: "fp_previous", allow_redisplay: "limited" },
      { id: "pm_new", fingerprint: "fp_new", allow_redisplay: "always" },
    ],
    customerDefault: "pm_previous",
    subscriptionDefault: over.subscriptionDefault === undefined ? (subscription ? "pm_previous" : null) : over.subscriptionDefault,
  });
}
const handOver = (f: ReturnType<typeof checkoutGroup>) =>
  handOverCard(f.stripe, { customerId: CUSTOMER, subscriptionId: f.state.sub?.id ?? null, paymentMethodId: "pm_new" });

/** What is charged after every write, recorded as it happens. */
function chargedAfterEachWrite(f: ReturnType<typeof checkoutGroup>) {
  const seen: Array<{ write: string; charged: string | null }> = [];
  f.afterWrite.push((write) => seen.push({ write, charged: f.charged() }));
  return seen;
}

describe("handOverCard: the order of the writes", () => {
  it("writes the subscription's own default first, then the customer's, then clears the subscription's own", async () => {
    const f = checkoutGroup();
    await handOver(f);
    expect(f.writes).toEqual([
      `subscriptions.update:${JSON.stringify({ default_payment_method: "pm_new" })}`,
      `customers.update:${JSON.stringify({ invoice_settings: { default_payment_method: "pm_new" } })}`,
      `subscriptions.update:${JSON.stringify({ default_payment_method: "" })}`,
    ]);
    expect(f.charged()).toBe("pm_new");
    expect(f.state.customer.defaultPm).toBe("pm_new");
    expect(f.state.sub!.defaultPm, "no own default left to outrank the customer's").toBeNull();
  });

  it("after the FIRST write the new card is the card charged, and it stays charged after every later write (the previous payer's card never comes back)", async () => {
    const f = checkoutGroup();
    const seen = chargedAfterEachWrite(f);
    await handOver(f);
    expect(seen.length, "anti-vacuity: three writes were observed").toBe(3);
    expect(seen.map((s) => s.charged)).toEqual(["pm_new", "pm_new", "pm_new"]);
  });
});

describe("handOverCard: a failure at each step", () => {
  it("step 1 (the subscription's own default) fails: nothing was written, the previous card is still charged, and the call fails", async () => {
    const f = checkoutGroup();
    f.failOnCall("subscriptions.update", 1);
    await expect(handOver(f)).rejects.toMatchObject({ type: "StripeAPIError" });
    expect(f.writes, "premise: the failure was the first write").toEqual([]);
    expect(f.charged()).toBe("pm_previous");
    expect(f.state.customer.defaultPm).toBe("pm_previous");
  });

  it("step 2 (the customer's default) fails: the call fails and the subscription goes back to the card it had, so a hand-over that did not happen changes nothing", async () => {
    const f = checkoutGroup();
    const seen = chargedAfterEachWrite(f);
    f.failOnCall("customers.update", 1);
    await expect(handOver(f)).rejects.toMatchObject({ type: "StripeAPIError" });
    expect(f.charged(), "the previous payer is still the payer, and still charged").toBe("pm_previous");
    expect(f.state.sub!.defaultPm).toBe("pm_previous");
    expect(f.state.customer.defaultPm).toBe("pm_previous");
    expect(seen.every((s) => s.charged !== null), "never a moment with no chargeable card").toBe(true);
    expect(seen.length, "anti-vacuity: step 1 and its undo were observed").toBe(2);
  });

  it("step 2 fails AND the undo fails: the original error is what comes out, and a card is still charged (the new payer's, never none)", async () => {
    const f = checkoutGroup();
    f.failOnCall("customers.update", 1);
    f.failOnCall("subscriptions.update", 2);
    await expect(handOver(f)).rejects.toThrow("customers.update call 1 failed");
    expect(f.charged()).toBe("pm_new");
  });

  it("step 3 (clearing the subscription's own default) fails: the hand-over still succeeds, the new card is charged, and the next heal finishes it", async () => {
    const f = checkoutGroup();
    f.failOnCall("subscriptions.update", 2);
    await expect(handOver(f)).resolves.toBeUndefined();
    expect(f.charged()).toBe("pm_new");
    expect(f.state.customer.defaultPm).toBe("pm_new");
    expect(f.state.sub!.defaultPm, "premise: step 3 really failed, so the own default is still there").toBe("pm_new");
    expect(await healSubscriptionDefault(f.stripe, { customerId: CUSTOMER, subscriptionId: SUB })).toBe("healed");
    expect(f.state.sub!.defaultPm).toBeNull();
    expect(f.charged()).toBe("pm_new");
  });

  it("the subscription cannot be read: nothing is written and the call fails", async () => {
    const f = checkoutGroup();
    f.failOn.add("subscriptions.retrieve");
    await expect(handOver(f)).rejects.toMatchObject({ type: "StripeAPIError" });
    expect(f.writes).toEqual([]);
    expect(f.charged()).toBe("pm_previous");
  });
});

describe("handOverCard: a heal landing between two steps", () => {
  for (const after of [1, 2]) {
    it(`a heal right after write ${after} leaves the new card charged and the customer default on it`, async () => {
      const f = checkoutGroup();
      let healed = 0;
      let healing = false;
      // The heal runs to completion just BEFORE the hand-over's next write (a page view or a webhook landing in the gap).
      const wrap = <T extends object>(obj: T, name: keyof T) => {
        const orig = (obj[name] as unknown as (...a: unknown[]) => Promise<unknown>).bind(obj);
        (obj as Record<keyof T, unknown>)[name] = async (...a: unknown[]) => {
          if (!healing && healed === 0 && f.writes.length === after) {
            healed++;
            healing = true;
            try {
              await healSubscriptionDefault(f.stripe, { customerId: CUSTOMER, subscriptionId: SUB });
            } finally {
              healing = false;
            }
          }
          return orig(...a);
        };
      };
      wrap(f.stripe.subscriptions, "update");
      wrap(f.stripe.customers, "update");
      await handOver(f);
      expect(healed, "anti-vacuity: the heal ran").toBe(1);
      expect(f.charged()).toBe("pm_new");
      expect(f.state.customer.defaultPm).toBe("pm_new");
      expect(f.state.pms.get("pm_new")!.attached).toBe(true);
    });
  }
});

describe("handOverCard: which writes a group needs", () => {
  it("a group with no Stripe subscription takes the customer default only", async () => {
    const f = checkoutGroup({ subscription: null });
    await handOver(f);
    expect(f.writes).toEqual([`customers.update:${JSON.stringify({ invoice_settings: { default_payment_method: "pm_new" } })}`]);
    expect(f.charged()).toBe("pm_new");
  });

  it("a subscription with no own default takes the customer default only (nothing outranks it, so nothing needs moving first)", async () => {
    const f = checkoutGroup({ subscriptionDefault: null });
    await handOver(f);
    expect(f.writes).toEqual([`customers.update:${JSON.stringify({ invoice_settings: { default_payment_method: "pm_new" } })}`]);
    expect(f.charged()).toBe("pm_new");
  });

  it("a subscription whose own default already is the new card is cleared, and the customer default set", async () => {
    const f = checkoutGroup({ subscriptionDefault: "pm_new" });
    await handOver(f);
    expect(f.writes.filter((w) => w.startsWith("subscriptions.update"))).toEqual([`subscriptions.update:${JSON.stringify({ default_payment_method: "" })}`]);
    expect(f.charged()).toBe("pm_new");
    expect(f.state.customer.defaultPm).toBe("pm_new");
  });

  it("a canceled subscription is not written to (Stripe refuses it)", async () => {
    const f = fakeStripeCards({
      customerId: CUSTOMER,
      subscriptionId: SUB,
      subscriptionStatus: "canceled",
      pms: [{ id: "pm_previous", fingerprint: "fp_previous" }, { id: "pm_new", fingerprint: "fp_new" }],
      customerDefault: "pm_previous",
      subscriptionDefault: "pm_previous",
    });
    await handOver(f);
    expect(f.writes.filter((w) => w.startsWith("subscriptions.update"))).toEqual([]);
    expect(f.state.customer.defaultPm).toBe("pm_new");
  });
});
