// POST /api/billing/checkout: what the route asks Stripe for. The session builder is tested where it lives
// (lib/__tests__/billing-checkout.test.ts); what is only testable HERE is what reaches it from the request and the database: the Pro price
// of the interval asked for, and `requireCard` for an organisation that holds an Event Pass (v3/07, D13).
//
// The price of an Event Pass does not count toward Pro (design 2026-12-06, Q1): a checkout after a pass purchase asks for the full Pro
// price, with no discount. That the subscription it starts leaves the customer's balance at nothing is
// server/usecases/__tests__/pro-checkout-after-pass.test.ts.
//
// Everything outside the route's own contract is mocked (auth, DB, Stripe, currency), the same idiom as
// api/admin/orgs/[id]/restore-trial's route test.
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUserMock = vi.fn<() => Promise<{ email: string }>>();
const requireBillingOwnerMock =
  vi.fn<() => Promise<{ orgId: string; subscriptionId: string }>>();
const billedQuantityMock = vi.fn<() => Promise<number>>();
vi.mock("@/lib/auth", () => ({ requireUser: () => requireUserMock() }));
// Billing groups: the checkout is the GROUP payer's and buys one seat per org.
vi.mock("@/server/usecases/billing-manage", () => ({
  requireBillingOwner: () => requireBillingOwnerMock(),
}));
vi.mock("@/lib/billing-group", () => ({ billedQuantity: () => billedQuantityMock() }));

/** The `plans` row of Pro, as the database holds it: one Stripe price per interval. */
const PRO_PRICES = { stripe_price_id_monthly: "price_pro_monthly", stripe_price_id_annual: "price_pro_annual" } as const;
/** The organisation's Event Passes (`competition_passes`): a paid one bought yesterday, or none. */
let passes: { stripe_payment_intent: string | null; purchased_at: Date }[] = [];

// Dispatched on the query TEXT rather than call order. The route also calls sql() as a plain function to interpolate the price column
// name; that call is answered synchronously (as postgres.js does) with a fragment naming the column, which the plans query reads.
const sqlMock = vi.fn(async (...args: unknown[]) => {
  const text = (args[0] as string[]).join(" ");
  if (text.includes("from plans")) {
    const column = (args[1] as { column: keyof typeof PRO_PRICES }).column;
    return [{ price_id: PRO_PRICES[column] }];
  }
  if (text.includes("from competition_passes")) return passes.length ? [{ one: 1 }] : [];
  if (text.includes("from subscriptions"))
    return [
      {
        stripe_customer_id: "cus_1",
        stripe_subscription_id: null,
        status: null,
        trial_used_at: null,
      },
    ];
  if (text.includes("from organizations")) return [{ slug: "riverside" }];
  return [];
});
vi.mock("@/lib/db", () => ({
  sql: (...args: unknown[]) => (typeof args[0] === "string" ? { column: args[0] } : sqlMock(...args)),
}));

const createSessionMock = vi.fn<(params: unknown) => Promise<{ client_secret: string }>>();
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ checkout: { sessions: { create: createSessionMock } } }),
}));

vi.mock("@/lib/currency-server", () => ({ preferredCurrency: async () => "gbp" }));
vi.mock("@/lib/oauth", () => ({ baseUrl: () => "https://app.test" }));

import { POST } from "../route";

const post = (interval: "monthly" | "annual" = "monthly") =>
  POST(
    new Request("http://test/api/billing/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan_key: "pro", interval }),
    }),
  );

/** The params the route handed buildEmbeddedCheckoutParams' output to Stripe. */
const sessionParams = () => createSessionMock.mock.calls[0][0] as Record<string, unknown>;

const paidPassYesterday = () => [{ stripe_payment_intent: "pi_pass_1", purchased_at: new Date(Date.now() - 86_400_000) }];

beforeEach(() => {
  requireUserMock.mockReset().mockResolvedValue({ email: "owner@test.local" });
  requireBillingOwnerMock.mockReset().mockResolvedValue({ orgId: "org-1", subscriptionId: "sub-1" });
  billedQuantityMock.mockReset().mockResolvedValue(1);
  createSessionMock.mockReset().mockResolvedValue({ client_secret: "cs_test_secret" });
  passes = [];
  sqlMock.mockClear();
});

describe("POST /api/billing/checkout after an Event Pass purchase", () => {
  for (const [interval, column] of [
    ["monthly", "stripe_price_id_monthly"],
    ["annual", "stripe_price_id_annual"],
  ] as const) {
    it(`asks for the full Pro price, ${interval}: Pro's own price, one seat, no discount`, async () => {
      passes = paidPassYesterday();

      const res = await post(interval);

      expect(res.status).toBe(200);
      const params = sessionParams();
      expect(params.line_items).toEqual([{ price: PRO_PRICES[column], quantity: 1 }]);
      expect(params.discounts).toBeUndefined();
      expect((params.subscription_data as Record<string, unknown>).discounts).toBeUndefined();
      // The other checkout rules are as they were: the 14-day trial, and a code the payer types in at Checkout.
      expect((params.subscription_data as { trial_period_days?: number }).trial_period_days).toBe(14);
      expect(params.allow_promotion_codes).toBe(true);
    });
  }
});

describe("POST /api/billing/checkout: a card for an organisation that holds a pass", () => {
  it("requires a card when the org holds a pass, even though a trial is on offer", async () => {
    passes = paidPassYesterday();

    await post();

    const params = sessionParams();
    // trial_used_at is null, so this org still gets its 14 days…
    expect((params.subscription_data as { trial_period_days?: number }).trial_period_days).toBe(14);
    // …but Stripe collects a card up front instead of "if_required".
    expect("payment_method_collection" in params).toBe(false);
  });

  it("keeps the no-card trial for an org that holds no pass", async () => {
    await post();
    expect(sessionParams().payment_method_collection).toBe("if_required");
  });
});
