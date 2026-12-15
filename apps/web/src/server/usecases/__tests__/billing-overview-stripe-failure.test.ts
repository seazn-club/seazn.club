// W8/F5 (partial): a Stripe outage on /settings/billing must not be SILENT.
//
// `getBillingOverview` is best-effort by design — it swallows a failed live
// Stripe read and returns null, and the page then renders as if the org had no
// Stripe customer at all. That behaviour is deliberate and UNCHANGED here; what
// was missing is any trace of it. An outage looked, in the logs, exactly like a
// community org visiting the page.
//
// The pair below is the point: the fetch-failed `return null` logs, and the
// legitimate "this org has no Stripe customer" `return null` — a different
// early return, ABOVE the try — stays quiet. A log line hoisted out of the
// catch would satisfy the first test and fail the second.
//
// Real Postgres required; skipped without DATABASE_URL. Stripe is mocked (the
// suite never has a key). Seeds are run-unique (randomUUID) and torn down in
// afterAll.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const stripeMock = vi.hoisted(() => ({
  retrieveCustomer: vi.fn(),
  listPaymentMethods: vi.fn(),
  listInvoices: vi.fn(),
  listTaxIds: vi.fn(),
  retrieveSubscription: vi.fn(),
  createPreview: vi.fn(),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    customers: {
      retrieve: stripeMock.retrieveCustomer,
      listPaymentMethods: stripeMock.listPaymentMethods,
      listTaxIds: stripeMock.listTaxIds,
    },
    invoices: { list: stripeMock.listInvoices, createPreview: stripeMock.createPreview },
    subscriptions: { retrieve: stripeMock.retrieveSubscription },
  }),
}));

// Whole-module mock rather than vi.spyOn: `log` is a module-scope pino
// singleton, and a spy on it outlives the test unless the file restores it —
// a later "we logged it" assertion then passes on an EARLIER test's call.
const logMock = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
  fatal: vi.fn(),
  trace: vi.fn(),
}));
vi.mock("@/server/logger", () => ({ log: logMock }));

import { sql } from "@/lib/db";
import { getBillingOverview } from "../billing-manage";

const HAS_DB = !!process.env.DATABASE_URL;
const orgIds: string[] = [];
const userIds: string[] = [];

/** An org whose subscription row carries (or does not carry) a Stripe customer, and optionally a Stripe subscription. */
async function seedOrg(customerId: string | null, subscriptionId: string | null = null, status = "active"): Promise<string> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: ownerId }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`f5-${suffix}@test.local`}, 'F5 Owner', true) returning id`;
  userIds.push(ownerId);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by)
    values (${"F5 Org " + suffix}, ${"f5-org-" + suffix}, ${ownerId}) returning id`;
  orgIds.push(orgId);
  await sql`
    with s as (
      insert into subscriptions
        (owner_user_id, plan_key, status, stripe_customer_id, stripe_subscription_id)
      values (${ownerId}, 'pro', ${status}, ${customerId}, ${subscriptionId})
      returning id
    )
    update organizations o set subscription_id = s.id from s where o.id = ${orgId}`;
  return orgId;
}

/** Everything the live read fetches, all healthy. */
function stripeAllOk(customerId: string) {
  stripeMock.retrieveCustomer.mockResolvedValue({
    id: customerId,
    deleted: false,
    balance: 0,
    name: null,
    address: null,
    invoice_settings: { default_payment_method: null },
  });
  stripeMock.listPaymentMethods.mockResolvedValue({ data: [] });
  stripeMock.listInvoices.mockResolvedValue({ data: [] });
  stripeMock.listTaxIds.mockResolvedValue({ data: [] });
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterAll(async () => {
  if (!HAS_DB) return;
  // Two SEPARATE guards, not one: `seedOrg` inserts a user BEFORE the org, so a
  // throw in between leaves userIds non-empty and orgIds empty. Nesting the user
  // cleanup inside `if (orgIds.length)` would leak that row permanently.
  if (orgIds.length) {
    await sql`update organizations set subscription_id = null where id = any(${orgIds})`;
    await sql`delete from organizations where id = any(${orgIds})`;
  }
  if (userIds.length) {
    await sql`delete from subscriptions where owner_user_id = any(${userIds})`;
    await sql`delete from users where id = any(${userIds})`;
  }
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("getBillingOverview: a Stripe outage is logged, not silent", () => {
  it("logs the failed live read — with the org it happened to — and still returns null", async () => {
    const customerId = `cus_f5_${randomUUID().slice(0, 8)}`;
    const orgId = await seedOrg(customerId);
    stripeAllOk(customerId);
    const outage = new Error("Stripe is unreachable");
    stripeMock.retrieveCustomer.mockRejectedValue(outage);

    // The page's contract is unchanged: it still degrades to the no-customer
    // render rather than throwing.
    expect(await getBillingOverview(orgId)).toBeNull();

    expect(logMock.error).toHaveBeenCalledTimes(1);
    const [fields, message] = logMock.error.mock.calls[0];
    expect(fields).toMatchObject({ err: outage, orgId });
    expect(message).toBe("getBillingOverview: Stripe fetch failed, rendering as no-customer");
  });

  it("stays quiet for an org that simply has no Stripe customer", async () => {
    // The OTHER `return null` — an early return above the try. It is not a
    // failure and must not read as one in the logs, or the new line is noise
    // on every community org's billing page visit.
    const orgId = await seedOrg(null);

    expect(await getBillingOverview(orgId)).toBeNull();

    expect(logMock.error).not.toHaveBeenCalled();
  });
});

// The next invoice on the billing page (Plan & Billing redesign, Task 1). Stripe's own upcoming invoice is the only source of the "next
// charge" figures: the overview carries it as `upcoming`, read for the subscription, and a failed read costs only that field.
describe.skipIf(!HAS_DB)("getBillingOverview: the upcoming invoice", () => {
  const UPCOMING = {
    total: 8384,
    subtotal: 12899,
    currency: "usd",
    total_discount_amounts: [{ amount: 4515 }],
    // A subscription's own line, as a dahlia preview shapes it: the overview carries what the plan RECURS at from the lines (final review I1).
    lines: {
      data: [
        { amount: 12899, parent: { type: "subscription_item_details", subscription_item_details: { proration: false } } },
      ],
      has_more: false,
    },
  };

  /** A healthy live read for a customer that has one card, a name and an invoice, so "unchanged" has something to be unchanged. */
  function stripeHealthy(customerId: string, subscriptionId: string) {
    stripeAllOk(customerId);
    stripeMock.retrieveCustomer.mockResolvedValue({
      id: customerId,
      deleted: false,
      balance: 0,
      name: "Bea Billing",
      address: null,
      invoice_settings: { default_payment_method: "pm_1" },
    });
    stripeMock.listPaymentMethods.mockResolvedValue({
      data: [{ id: "pm_1", type: "card", card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030, fingerprint: "fp_1" } }],
    });
    stripeMock.listInvoices.mockResolvedValue({
      data: [{ id: "in_1", number: "N-0001", created: 1_700_000_000, total: 12899, currency: "usd", status: "paid" }],
    });
    stripeMock.retrieveSubscription.mockResolvedValue({
      id: subscriptionId,
      status: "active",
      discounts: [],
      items: { data: [{ price: { id: "price_pro" } }] },
    });
  }

  it("carries Stripe's upcoming invoice for the subscription, asked for by customer and subscription", async () => {
    const customerId = `cus_up_${randomUUID().slice(0, 8)}`;
    const subscriptionId = `sub_up_${randomUUID().slice(0, 8)}`;
    const orgId = await seedOrg(customerId, subscriptionId);
    stripeHealthy(customerId, subscriptionId);
    stripeMock.createPreview.mockResolvedValue(UPCOMING);

    const overview = await getBillingOverview(orgId);

    expect(overview).not.toBeNull();
    expect(overview!.upcoming).toEqual({
      amountMinor: UPCOMING.total,
      listMinor: UPCOMING.subtotal,
      recurringMinor: UPCOMING.lines.data[0]!.amount,
      exTaxMinor: UPCOMING.total,
      taxMinor: 0,
      discountMinor: UPCOMING.total_discount_amounts[0]!.amount,
      currency: UPCOMING.currency,
    });
    // Stripe's contract for "the next invoice of this subscription" is the top-level `subscription`, not `subscription_details`.
    expect(stripeMock.createPreview).toHaveBeenCalledTimes(1);
    expect(stripeMock.createPreview).toHaveBeenCalledWith({ customer: customerId, subscription: subscriptionId });
  });

  it("loses only the upcoming invoice when the preview fails: the cards, invoices and billing details are unchanged", async () => {
    const customerId = `cus_up_${randomUUID().slice(0, 8)}`;
    const subscriptionId = `sub_up_${randomUUID().slice(0, 8)}`;
    const orgId = await seedOrg(customerId, subscriptionId);
    stripeHealthy(customerId, subscriptionId);
    stripeMock.createPreview.mockResolvedValue(UPCOMING);
    const healthy = await getBillingOverview(orgId);

    stripeMock.createPreview.mockRejectedValue(new Error("Stripe preview is down"));
    const degraded = await getBillingOverview(orgId);

    // Anti-vacuity: the healthy read really carried a card, an invoice, a billing name and an upcoming invoice to lose.
    expect(healthy!.paymentMethods).toHaveLength(1);
    expect(healthy!.invoices).toHaveLength(1);
    expect(healthy!.billingName).toBe("Bea Billing");
    expect(healthy!.upcoming).toBeTruthy();

    expect(degraded).not.toBeNull();
    expect(degraded!.upcoming).toBeNull();
    expect({ ...degraded!, upcoming: null }).toEqual({ ...healthy!, upcoming: null });
    // The failure is logged against the org, as a warning: it is not the page-level outage.
    expect(logMock.error).not.toHaveBeenCalled();
    expect(logMock.warn).toHaveBeenCalledWith(expect.objectContaining({ orgId }), expect.stringContaining("upcoming invoice"));
  });

  it("asks nothing for a cancelled subscription that still carries its Stripe id", async () => {
    // A departed payer's row keeps the dead id for good; asking Stripe about it is a doomed call and a warning on every visit.
    const customerId = `cus_up_${randomUUID().slice(0, 8)}`;
    const subscriptionId = `sub_up_${randomUUID().slice(0, 8)}`;
    const orgId = await seedOrg(customerId, subscriptionId, "canceled");
    stripeHealthy(customerId, subscriptionId);
    stripeMock.createPreview.mockResolvedValue(UPCOMING);

    const overview = await getBillingOverview(orgId);

    expect(overview).not.toBeNull();
    expect(overview!.upcoming).toBeNull();
    expect(stripeMock.createPreview).not.toHaveBeenCalled();
  });

  it("asks nothing and carries no upcoming invoice for an organisation with no Stripe subscription", async () => {
    const customerId = `cus_up_${randomUUID().slice(0, 8)}`;
    const orgId = await seedOrg(customerId);
    stripeAllOk(customerId);

    const overview = await getBillingOverview(orgId);

    expect(overview).not.toBeNull();
    expect(overview!.upcoming).toBeNull();
    expect(stripeMock.createPreview).not.toHaveBeenCalled();
  });
});
