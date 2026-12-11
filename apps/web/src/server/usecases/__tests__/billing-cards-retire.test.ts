// Taking a departing payer's payment methods off a customer, as the card side of the tidy-up after a hand-over.
//
// The list is made ONCE, when the hand-over commits (`cardsToRetire`), and the retirement (`retireCards`) works from that list alone, so a
// run an hour later cannot reach a card the new payer saved in between. Running it twice is safe: a method that is already gone (Stripe
// answers a second detach with a 400 and no code, measured 2026-12-10; an id it never held is a 404) is a method that is gone. A live
// subscription never loses the card it is charged on, whatever the list says.
//
// Stripe is the stateful fake (`_fake-stripe-cards.ts`). No database. Sport: not applicable.
import { describe, expect, it } from "vitest";
import { fakeStripeCards } from "./_fake-stripe-cards";
import { cardsToRetire, retireCards } from "../billing-cards";

const CUSTOMER = "cus_rt";
const SUB = "sub_rt";

/** The departing payer left two cards and a direct-debit method; the new payer's card is `pm_new`, and is the one charged. */
function afterHandOver(over: { subscription?: string | null } = {}) {
  const subscription = over.subscription === undefined ? SUB : over.subscription;
  return fakeStripeCards({
    customerId: CUSTOMER,
    subscriptionId: subscription,
    pms: [
      { id: "pm_old_card", fingerprint: "fp_old" },
      { id: "pm_old_card2", fingerprint: "fp_old2" },
      { id: "pm_old_sepa", fingerprint: null, type: "sepa_debit" },
      { id: "pm_new", fingerprint: "fp_new" },
    ],
    customerDefault: "pm_new",
    subscriptionDefault: null,
  });
}
const OLD = ["pm_old_card", "pm_old_card2", "pm_old_sepa"];
const attached = (f: ReturnType<typeof afterHandOver>) => [...f.state.pms.values()].filter((p) => p.attached).map((p) => p.id).sort();

describe("cardsToRetire: who the departing payer's methods are", () => {
  it("is every method on the customer except the new payer's card, of every type (a direct debit is one too)", async () => {
    const f = afterHandOver();
    expect((await cardsToRetire(f.stripe, CUSTOMER, "pm_new", true)).sort()).toEqual([...OLD].sort());
  });

  it("with no new card to keep, a LIVE subscription is never stripped: the list is empty", async () => {
    const f = afterHandOver();
    expect(await cardsToRetire(f.stripe, CUSTOMER, null, true)).toEqual([]);
  });

  it("with no new card to keep, a group with no live subscription loses every method, the customer's default included", async () => {
    const f = afterHandOver({ subscription: null });
    expect((await cardsToRetire(f.stripe, CUSTOMER, null, false)).sort()).toEqual([...OLD, "pm_new"].sort());
  });

  it("a customer with no methods gives an empty list (the empty case)", async () => {
    const f = fakeStripeCards({ customerId: CUSTOMER, subscriptionId: null, pms: [] });
    expect(await cardsToRetire(f.stripe, CUSTOMER, "pm_new", true)).toEqual([]);
  });

  it("a failed read throws: no list is better than a short one", async () => {
    const f = afterHandOver();
    f.failOn.add("customers.listPaymentMethods");
    await expect(cardsToRetire(f.stripe, CUSTOMER, "pm_new", true)).rejects.toMatchObject({ type: "StripeAPIError" });
  });
});

describe("retireCards", () => {
  const run = (f: ReturnType<typeof afterHandOver>, ids: readonly string[] = OLD) =>
    retireCards(f.stripe, { customerId: CUSTOMER, subscriptionId: f.state.sub?.id ?? null, paymentMethodIds: ids });

  it("detaches every listed method and nothing else: the new payer's card stays attached and charged", async () => {
    const f = afterHandOver();
    const res = await run(f);
    expect(res.detached.sort()).toEqual([...OLD].sort());
    expect(attached(f)).toEqual(["pm_new"]);
    expect(f.charged()).toBe("pm_new");
    expect(res.failed).toEqual([]);
  });

  it("a card the new payer saved AFTER the list was made is not on it, so it is never touched, however late the run", async () => {
    const f = afterHandOver();
    const list = await cardsToRetire(f.stripe, CUSTOMER, "pm_new", true);
    f.state.pms.set("pm_new_later", { id: "pm_new_later", fingerprint: "fp_later", attached: true, type: "card", created: 9_999, allow_redisplay: "always" });
    await run(f, list);
    expect(attached(f)).toEqual(["pm_new", "pm_new_later"]);
  });

  it("running it twice is safe: the second run finds them all gone, writes nothing, and reports no failure", async () => {
    const f = afterHandOver();
    await run(f);
    const writesAfterFirst = f.writes.length;
    const second = await run(f);
    expect(second.failed).toEqual([]);
    expect(second.gone.sort()).toEqual([...OLD].sort());
    expect(second.detached).toEqual([]);
    expect(f.writes.length, "no write at all the second time").toBe(writesAfterFirst);
    expect(attached(f)).toEqual(["pm_new"]);
  });

  it("an id Stripe never held counts as gone", async () => {
    const f = afterHandOver();
    const res = await run(f, ["pm_never_existed"]);
    expect(res.gone).toEqual(["pm_never_existed"]);
    expect(res.failed).toEqual([]);
  });

  it("one detach failing does not stop the others: it is reported, and a second run detaches it", async () => {
    const f = afterHandOver();
    f.failOnCall("paymentMethods.detach", 1);
    const res = await run(f);
    expect(res.failed.map((x) => x.id)).toEqual(["pm_old_card"]);
    expect(res.detached.sort()).toEqual(["pm_old_card2", "pm_old_sepa"]);
    expect(attached(f), "premise: exactly the failed one is left").toEqual(["pm_new", "pm_old_card"]);
    const again = await run(f);
    expect(again.failed).toEqual([]);
    expect(attached(f)).toEqual(["pm_new"]);
  });

  it("a detach that fails with an outage while the method is still attached is a failure, not 'gone' (Stripe's own answer decides)", async () => {
    const f = afterHandOver();
    f.failOn.add("paymentMethods.detach");
    f.failOn.add("paymentMethods.retrieve");
    const res = await run(f);
    expect(res.failed.map((x) => x.id).sort()).toEqual([...OLD].sort());
    expect(res.gone).toEqual([]);
  });

  it("a LIVE subscription never loses the card it is charged on, even if the list names it: it is kept and reported", async () => {
    const f = afterHandOver();
    const res = await run(f, [...OLD, "pm_new"]);
    expect(res.kept).toEqual(["pm_new"]);
    expect(f.state.pms.get("pm_new")!.attached).toBe(true);
    expect(f.charged()).toBe("pm_new");
  });

  it("the card the subscription itself is charged on is kept too, not only the customer's default", async () => {
    const f = afterHandOver();
    f.state.sub!.defaultPm = "pm_old_card";
    const res = await run(f);
    expect(res.kept).toEqual(["pm_old_card"]);
    expect(f.state.pms.get("pm_old_card")!.attached).toBe(true);
    expect(f.charged()).toBe("pm_old_card");
  });

  it("the customer's default is kept too while the subscription is charged on another card of its own: it is what is charged the moment that card goes", async () => {
    const f = afterHandOver();
    f.state.sub!.defaultPm = "pm_old_card2"; // the subscription's own default outranks the customer's
    expect(f.charged(), "premise: the card charged is the subscription's own, not the customer's default").toBe("pm_old_card2");
    const res = await run(f, [...OLD, "pm_new"]);
    expect(res.kept.sort(), "both defaults are kept, and nothing else of the list is").toEqual(["pm_new", "pm_old_card2"]);
    expect(res.detached.sort()).toEqual(["pm_old_card", "pm_old_sepa"]);
    expect(attached(f)).toEqual(["pm_new", "pm_old_card2"]);
  });

  it("a group with no subscription has nothing to charge, so the customer default goes as well", async () => {
    const f = afterHandOver({ subscription: null });
    const res = await run(f, [...OLD, "pm_new"]);
    expect(res.kept).toEqual([]);
    expect(attached(f)).toEqual([]);
  });

  it("when the charged card cannot be read nothing is detached and the run fails (a guess could strip the live card)", async () => {
    const f = afterHandOver();
    f.failOn.add("customers.retrieve");
    await expect(run(f)).rejects.toMatchObject({ type: "StripeAPIError" });
    expect(f.writes).toEqual([]);
    expect(attached(f)).toEqual(["pm_new", ...OLD].sort());
  });

  it("an empty list does nothing and reads nothing", async () => {
    const f = afterHandOver();
    const res = await run(f, []);
    expect(res).toEqual({ detached: [], gone: [], kept: [], failed: [] });
    expect(f.reads).toEqual([]);
    expect(f.writes).toEqual([]);
  });
});
