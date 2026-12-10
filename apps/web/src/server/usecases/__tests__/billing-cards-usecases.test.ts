// The saved-card rules through the REAL usecases the billing page calls (getBillingOverview, setDefaultPaymentMethod,
// removePaymentMethod), not only through the orchestrators in billing-cards.test.ts: a rule that is unit-green but never reached from the
// page is an inert seam (prod, 2026-12: the same card listed twice, a "default" that was not the card charged, and a saved card that
// Checkout never offered).
//
// A stateful fake of Stripe (_fake-stripe-cards.ts) models what the sandbox was MEASURED to do, so every expectation reads the fake's own
// rule for the card charged, never the calls the code made. Real Postgres for the billing group; skipped without DATABASE_URL.
//
// Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeStripeCards, type FakeInit } from "./_fake-stripe-cards";

const h = vi.hoisted(() => ({
  stripe: null as unknown,
  user: { id: "u_pat", display_name: "Pat Payer", email: "pat.payer@example.com" },
}));
vi.mock("@/lib/stripe", async (io) => ({
  ...(await io<typeof import("@/lib/stripe")>()),
  getStripe: () => h.stripe,
}));
vi.mock("@/lib/auth", () => ({
  getActiveOrgId: vi.fn(),
  requireOrgRole: vi.fn(),
  requireUser: vi.fn(async () => h.user),
  getCurrentUser: vi.fn(async () => null),
}));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn() }));
vi.mock("@/lib/entitlements", () => ({
  invalidateOrgEntitlements: vi.fn(),
  invalidateGroupEntitlements: vi.fn(),
  invalidateEntitlementsForOrgGroup: vi.fn(),
}));

import { sql } from "@/lib/db";
import { cleanUpSponsorOrgs } from "./_money-fixtures";
import { seedBillingGroup } from "./_billing-lifecycle-fixtures";
import { getBillingOverview, removePaymentMethod, setDefaultPaymentMethod } from "../billing-manage";
import { cardsForCustomer } from "../admin-plan";

const HAS_DB = !!process.env.DATABASE_URL;
const made = { orgIds: [] as string[], userIds: [] as string[] };

afterAll(async () => {
  if (!HAS_DB) return;
  await cleanUpSponsorOrgs(made.orgIds, made.userIds);
  await sql.end({ timeout: 2 }).catch(() => undefined);
});

beforeEach(() => {
  h.stripe = null;
});

/**
 * A billing group on a fake Stripe customer. The fake carries what the overview reads beyond cards (invoices, tax ids, the plan item), so
 * a failure inside the overview cannot hide behind its own catch (which renders the page as "no customer"): every test below asserts the
 * overview is NOT null.
 */
async function group(init: Omit<FakeInit, "customerId" | "subscriptionId">, extra: Record<string, unknown> = {}) {
  const g = await seedBillingGroup({ status: "active", prefix: "bcu", hasPaymentMethod: true });
  made.orgIds.push(g.orgId);
  made.userIds.push(g.ownerId);
  const fake = fakeStripeCards({ ...init, customerId: `cus_bcu_${g.groupId.slice(0, 8)}`, subscriptionId: g.stripeSubId });
  await sql`update subscriptions set stripe_customer_id = ${fake.customerId} where id = ${g.groupId}`;
  const s = fake.stripe as unknown as {
    customers: Record<string, unknown>;
    subscriptions: { retrieve: (id: string) => Promise<Record<string, unknown>>; update: unknown };
  };
  h.stripe = {
    ...s,
    customers: { ...s.customers, listTaxIds: async () => ({ data: [] }) },
    invoices: { list: async () => ({ data: [] }) },
    subscriptions: {
      update: s.subscriptions.update,
      retrieve: async (id: string) => ({ ...(await s.subscriptions.retrieve(id)), discounts: [], items: { data: [{ price: { id: "price_bcu" } }] } }),
    },
    ...extra,
  };
  return { g, fake };
}

/** What Checkout leaves behind: the billing page's copy of a card (older, `always`), Checkout's own copy of the SAME card (newer,
 *  `limited`, the subscription's own default), and a second, different card. */
const CHECKOUT_SHAPE: Omit<FakeInit, "customerId" | "subscriptionId"> = {
  pms: [
    { id: "pm_page", fingerprint: "fp_visa", created: 100, allow_redisplay: "always" },
    { id: "pm_checkout", fingerprint: "fp_visa", created: 200, allow_redisplay: "limited" },
    { id: "pm_mc", fingerprint: "fp_mc", created: 150, allow_redisplay: "always" },
  ],
  customerDefault: null,
  subscriptionDefault: "pm_checkout",
};

describe.skipIf(!HAS_DB)("getBillingOverview: the page shows each card once and badges the card that is charged", () => {
  it("lists a card saved twice ONCE, badges Checkout's copy because Stripe charges it, and moves the authority to the customer default", async () => {
    const { g, fake } = await group(CHECKOUT_SHAPE);
    expect(fake.charged(), "premise: Stripe charges the subscription's own default").toBe("pm_checkout");
    expect(fake.state.customer.defaultPm, "premise: the customer has no default").toBeNull();

    const overview = await getBillingOverview(g.orgId);

    expect(overview, "the overview rendered (a failure inside it renders as null)").not.toBeNull();
    const rows = overview!.paymentMethods;
    expect(rows).toHaveLength(2);
    const visa = rows.find((r) => r.copyIds.includes("pm_page"))!;
    expect(visa.id, "the shown copy is the charged one").toBe("pm_checkout");
    expect(visa.copyIds.slice().sort()).toEqual(["pm_checkout", "pm_page"]);
    expect(visa.isDefault).toBe(true);
    expect(rows.find((r) => r.id === "pm_mc")!.isDefault).toBe(false);
    expect(rows[0]!.isDefault, "the default row leads").toBe(true);
    // Healed in passing: the same card is charged, and the customer default is now the one authority.
    expect(fake.charged()).toBe("pm_checkout");
    expect(fake.state.customer.defaultPm).toBe("pm_checkout");
    expect(fake.state.sub!.defaultPm).toBeNull();
  });

  it("a second view writes nothing (the heal is a one-off)", async () => {
    const { g, fake } = await group(CHECKOUT_SHAPE);
    await getBillingOverview(g.orgId);
    const before = fake.writes.length;
    expect(before, "premise: the first view healed").toBeGreaterThan(0);
    const again = await getBillingOverview(g.orgId);
    expect(again).not.toBeNull();
    expect(fake.writes.length).toBe(before);
  });

  it("a card the billing page saved (the customer default, no subscription default of its own) is badged, and nothing is written", async () => {
    const { g, fake } = await group({ ...CHECKOUT_SHAPE, customerDefault: "pm_mc", subscriptionDefault: null });
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.paymentMethods.filter((r) => r.isDefault).map((r) => r.id)).toEqual(["pm_mc"]);
    expect(fake.writes).toEqual([]);
  });

  it("a Stripe failure while healing does not blank the page, and the badge still names the card that is charged", async () => {
    const { g, fake } = await group(CHECKOUT_SHAPE);
    fake.failOn.add("subscriptions.update");
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.paymentMethods.filter((r) => r.isDefault).map((r) => r.id)).toEqual(["pm_checkout"]);
    expect(fake.charged()).toBe("pm_checkout");
  });

  it("a CANCELED subscription charges nothing: its own default card is not the badge, and nothing is healed", async () => {
    const { g, fake } = await group({ ...CHECKOUT_SHAPE, customerDefault: "pm_mc", subscriptionStatus: "canceled" });
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.paymentMethods.filter((r) => r.isDefault).map((r) => r.id)).toEqual(["pm_mc"]);
    expect(fake.writes).toEqual([]);
  });

  it("a subscription default whose card was detached is not the badge: the customer default is", async () => {
    const { g, fake } = await group({
      pms: [
        { id: "pm_gone", fingerprint: "fp_gone", attached: false },
        { id: "pm_mc", fingerprint: "fp_mc", allow_redisplay: "always" },
      ],
      customerDefault: "pm_mc",
      subscriptionDefault: "pm_gone",
    });
    expect(fake.charged(), "premise: a detached card is not charged").toBe("pm_mc");
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.paymentMethods.map((r) => [r.id, r.isDefault])).toEqual([["pm_mc", true]]);
  });
});

describe.skipIf(!HAS_DB)("getBillingOverview: every card is listed, not the first page of them", () => {
  it("shows twelve different cards as twelve rows (Stripe's own page is ten)", async () => {
    const pms = Array.from({ length: 12 }, (_, i) => ({ id: `pm_many_${i}`, fingerprint: `fp_many_${i}`, created: 1_000 + i }));
    const { g } = await group({ pms, customerDefault: "pm_many_0", subscriptionDefault: null });
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.paymentMethods).toHaveLength(12);
  });

  it("the admin console lists all twelve too, and Remove finds the twelfth card (and its copy) beyond Stripe's first page", async () => {
    const pms = [
      ...Array.from({ length: 12 }, (_, i) => ({ id: `pm_many_${i}`, fingerprint: `fp_many_${i}`, created: 1_000 + i })),
      { id: "pm_many_11_copy", fingerprint: "fp_many_11", created: 900 },
    ];
    const { g, fake } = await group({ pms, customerDefault: "pm_many_0", subscriptionDefault: null });
    expect(await cardsForCustomer(fake.customerId, fake.state.sub!.id)).toHaveLength(12);
    await removePaymentMethod(g.orgId, "pm_many_11");
    const left = [...fake.state.pms.values()].filter((p) => p.attached).map((p) => p.id);
    expect(left).toHaveLength(11);
    expect(left, "both copies of the twelfth card are gone").not.toContain("pm_many_11");
    expect(left).not.toContain("pm_many_11_copy");
  });
});

describe.skipIf(!HAS_DB)("cardsForCustomer (the admin console's list): the same badge and the same single row per card", () => {
  it("badges the card Stripe charges (Checkout's), lists the twice-saved card once", async () => {
    const { fake } = await group(CHECKOUT_SHAPE);
    const rows = await cardsForCustomer(fake.customerId, fake.state.sub!.id);
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.isDefault).map((r) => r.id)).toEqual(["pm_checkout"]);
    expect(rows.find((r) => r.id === "pm_checkout")!.copyIds.slice().sort()).toEqual(["pm_checkout", "pm_page"]);
  });

  it("with no subscription id it names the customer's default, and a subscription Stripe cannot read does not hide the cards", async () => {
    const { fake } = await group({ ...CHECKOUT_SHAPE, customerDefault: "pm_mc" });
    expect((await cardsForCustomer(fake.customerId)).filter((r) => r.isDefault).map((r) => r.id)).toEqual(["pm_mc"]);
    fake.failOn.add("subscriptions.retrieve");
    const rows = await cardsForCustomer(fake.customerId, fake.state.sub!.id);
    expect(rows, "the cards are still listed").toHaveLength(2);
    expect(rows.filter((r) => r.isDefault).map((r) => r.id)).toEqual(["pm_mc"]);
  });

  it("is empty for an organisation with no Stripe customer", async () => {
    expect(await cardsForCustomer(null)).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("setDefaultPaymentMethod: the card chosen is the card charged", () => {
  it("Make default on another card moves the customer default and clears Checkout's card from the subscription", async () => {
    const { g, fake } = await group(CHECKOUT_SHAPE);
    expect(fake.charged(), "premise").toBe("pm_checkout");
    await setDefaultPaymentMethod(g.orgId, { paymentMethodId: "pm_mc" });
    expect(fake.charged()).toBe("pm_mc");
    expect(fake.state.customer.defaultPm).toBe("pm_mc");
    expect(fake.state.sub!.defaultPm).toBeNull();
    expect(fake.writes.some((w) => w.startsWith("paymentMethods.update")), "choosing an existing card is not a consent").toBe(false);
  });

  it("a card added through the form is marked saved for later purchases, gets the payer's name and email, and becomes the card charged", async () => {
    const { g, fake } = await group(
      { ...CHECKOUT_SHAPE, pms: [...CHECKOUT_SHAPE.pms, { id: "pm_new", fingerprint: "fp_new", billing_details: { address: { country: "GB" } } }] },
      { setupIntents: { retrieve: async () => ({ customer: "", status: "succeeded", payment_method: "pm_new" }) } },
    );
    // The setup intent names the group's customer.
    (h.stripe as { setupIntents: { retrieve: () => Promise<unknown> } }).setupIntents.retrieve = async () => ({ customer: fake.customerId, status: "succeeded", payment_method: "pm_new" });
    await setDefaultPaymentMethod(g.orgId, { setupIntentId: "seti_1" });
    const pm = fake.state.pms.get("pm_new")!;
    expect(pm.allow_redisplay).toBe("always");
    expect(pm.billing_details).toMatchObject({ name: h.user.display_name, email: h.user.email, address: { country: "GB" } });
    expect(fake.charged()).toBe("pm_new");
    expect(fake.state.sub!.defaultPm).toBeNull();
  });

  it("failing to mark the new card never undoes the person's choice", async () => {
    const { g, fake } = await group(
      { ...CHECKOUT_SHAPE, pms: [...CHECKOUT_SHAPE.pms, { id: "pm_new", fingerprint: "fp_new" }] },
    );
    (h.stripe as Record<string, unknown>).setupIntents = { retrieve: async () => ({ customer: fake.customerId, status: "succeeded", payment_method: "pm_new" }) };
    fake.failOn.add("paymentMethods.update");
    await setDefaultPaymentMethod(g.orgId, { setupIntentId: "seti_1" });
    expect(fake.charged()).toBe("pm_new");
  });
});

describe.skipIf(!HAS_DB)("removePaymentMethod: the card that is charged stays, every copy of any other goes", () => {
  it("refuses the card Stripe actually charges (Checkout's), though the customer default is another card", async () => {
    const { g, fake } = await group({ ...CHECKOUT_SHAPE, customerDefault: "pm_mc" });
    expect(fake.charged(), "premise: the subscription's own default outranks the customer's").toBe("pm_checkout");
    await expect(removePaymentMethod(g.orgId, "pm_checkout")).rejects.toThrow("Make another card the default before removing this one.");
    await expect(removePaymentMethod(g.orgId, "pm_page"), "the other copy of the charged card is refused too").rejects.toThrow("Make another card the default");
    expect(fake.writes).toEqual([]);
  });

  it("refuses the customer's default too while the subscription's own default is another card (the default is never silently removed)", async () => {
    const { g, fake } = await group({ ...CHECKOUT_SHAPE, customerDefault: "pm_mc" });
    await expect(removePaymentMethod(g.orgId, "pm_mc")).rejects.toThrow("Make another card the default before removing this one.");
    expect(fake.writes).toEqual([]);
  });

  it("removes every copy of a card that is not charged, and keeps has_payment_method while another card remains", async () => {
    const { g, fake } = await group({ ...CHECKOUT_SHAPE, customerDefault: "pm_mc", subscriptionDefault: null });
    await removePaymentMethod(g.orgId, "pm_checkout");
    expect([...fake.state.pms.values()].filter((p) => p.attached).map((p) => p.id)).toEqual(["pm_mc"]);
    const [row] = await sql<{ has_payment_method: boolean }[]>`select has_payment_method from subscriptions where id = ${g.groupId}`;
    expect(row!.has_payment_method).toBe(true);
  });
});

// A card read that fails must cost the card section and nothing else: the page used to render as "no customer" at all.
describe.skipIf(!HAS_DB)("getBillingOverview: a failed card read blanks the cards and nothing else", () => {
  const mirror = async (groupId: string) =>
    (await sql<{ has_payment_method: boolean }[]>`select has_payment_method from subscriptions where id = ${groupId}`)[0]!.has_payment_method;
  const INVOICE = { id: "in_cards_1", number: "SZN-0001", created: Math.floor(Date.now() / 1000), total: 1900, currency: "usd", status: "paid", hosted_invoice_url: null, invoice_pdf: null };
  /** A group with a billing name and one invoice, so "the rest of the page" is something the assertions can read. */
  const withTheRest = () => group({ ...CHECKOUT_SHAPE, customer: { name: "Bea Billing" } }, { invoices: { list: async () => ({ data: [INVOICE] }) } });

  it("premise: with the cards readable the same group shows its cards, its invoice and its billing name", async () => {
    const { g } = await withTheRest();
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.cardsUnavailable).toBe(false);
    expect(overview!.paymentMethods, "Checkout's card and the other saved card").toHaveLength(2);
    expect(overview!.invoices.map((i) => i.id)).toEqual(["in_cards_1"]);
    expect(overview!.billingName).toBe("Bea Billing");
  });

  it("the card list fails: the overview is still there with its invoice and billing name, the cards are marked unavailable, nothing is written and the mirror stays", async () => {
    const { g, fake } = await withTheRest();
    expect(await mirror(g.groupId), "premise: the group has a card on file").toBe(true);
    fake.failOn.add("customers.listPaymentMethods");

    const overview = await getBillingOverview(g.orgId);

    expect(overview, "not null: that would render as no customer at all").not.toBeNull();
    expect(overview!.cardsUnavailable).toBe(true);
    expect(overview!.paymentMethods).toEqual([]);
    expect(overview!.invoices.map((i) => i.id)).toEqual(["in_cards_1"]);
    expect(overview!.billingName).toBe("Bea Billing");
    expect(fake.writes, "no heal on a list that was never read").toEqual([]);
    expect(await mirror(g.groupId), "an unread list is not 'no cards': the mirror is not flipped").toBe(true);
  });

  it("Stripe cannot say whether the subscription's own default card is still attached: the same, no card is guessed", async () => {
    const { g, fake } = await group({
      pms: [{ id: "pm_mc", fingerprint: "fp_mc", allow_redisplay: "always" }, { id: "pm_other", fingerprint: "fp_other", attached: false }],
      customerDefault: "pm_mc",
      subscriptionDefault: "pm_other",
      customer: { name: "Bea Billing" },
    });
    fake.failOn.add("paymentMethods.retrieve");

    const overview = await getBillingOverview(g.orgId);

    expect(overview).not.toBeNull();
    expect(overview!.cardsUnavailable).toBe(true);
    expect(overview!.paymentMethods).toEqual([]);
    expect(overview!.billingName).toBe("Bea Billing");
    expect(fake.writes).toEqual([]);
    expect(await mirror(g.groupId)).toBe(true);
  });

  it("the next view after the outage shows the cards again (a retry is just a second read)", async () => {
    const { g, fake } = await withTheRest();
    fake.failOnCall("customers.listPaymentMethods", 1);
    expect((await getBillingOverview(g.orgId))!.cardsUnavailable, "premise: the first read failed").toBe(true);

    const again = await getBillingOverview(g.orgId);

    expect(again!.cardsUnavailable).toBe(false);
    expect(again!.paymentMethods.map((r) => r.id).sort()).toEqual(["pm_checkout", "pm_mc"]);
  });

  it("empty: a customer with no cards at all is NOT 'unavailable' (the page must still say there is no card)", async () => {
    const { g } = await group({ pms: [], customerDefault: null, subscriptionDefault: null });
    const overview = await getBillingOverview(g.orgId);
    expect(overview).not.toBeNull();
    expect(overview!.cardsUnavailable).toBe(false);
    expect(overview!.paymentMethods).toEqual([]);
    expect(await mirror(g.groupId), "a read list that is empty does move the mirror").toBe(false);
  });
});
