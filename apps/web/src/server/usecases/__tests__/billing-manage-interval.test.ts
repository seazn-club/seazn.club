// The interval switch (monthly ↔ annual) — `previewIntervalChange` /
// `applyIntervalChange`, which back GET /api/billing/interval/preview and
// POST /api/billing/interval.
//
// Originally Task 7 (Pro Plus tier), written against `previewPlanChange` /
// `applyPlanChange`. pro_plus is retired (entitlements v18, V393), so a real
// PLAN-to-PLAN switch was no longer reachable and those two functions plus
// their `/api/billing/plan` routes have been deleted. The mechanism they
// shared with the interval endpoints — `resolvePriceChange`: price lookup
// keyed by (planKey, TARGET interval), not by whatever the subscription is
// currently on; the plan ITEM picked by elimination, never `data[0]`; the
// refusal when the item is already on the requested price — is live, and is
// pinned here through the functions that actually ship. Stripe + db +
// downstream entitlement/analytics calls are mocked (no network, no
// DATABASE_URL needed).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { proPrice } from "@/lib/currency";
import { ORG_ADDON_FEATURE_KEY } from "@/lib/org-addons";

type SubFixture = {
  plan_key: string;
  status: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  current_period_end: string | null;
  trial_end: string | null;
  cancel_at_period_end: boolean;
  currency: string | null;
};

type PlanRow = {
  stripe_price_id_monthly: string | null;
  stripe_price_id_annual: string | null;
};

const db = vi.hoisted(() => ({
  sub: null as SubFixture | null,
  plans: {} as Record<string, PlanRow>,
}));
vi.mock("@/lib/db", () => ({
  sql: (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join(" ");
    if (text.includes("from subscriptions")) return Promise.resolve(db.sub ? [db.sub] : []);
    if (text.includes("from plans")) {
      const key = values[0] as string;
      const row = db.plans[key];
      return Promise.resolve(row ? [row] : []);
    }
    if (text.includes("from organizations")) return Promise.resolve([{ created_by: "user_1" }]);
    return Promise.resolve([]);
  },
}));

const stripeMock = vi.hoisted(() => ({
  retrieveSubscription: vi.fn(),
  createPreview: vi.fn(),
  updateSubscription: vi.fn(),
  // The rider's target price is resolved by lookup key (lib/org-addons).
  listPrices: vi.fn<(args: { lookup_keys: string[] }) => Promise<{ data: { id: string }[] }>>(),
  listPromotionCodes: vi.fn(),
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: stripeMock.retrieveSubscription,
      update: stripeMock.updateSubscription,
    },
    invoices: { createPreview: stripeMock.createPreview },
    prices: { list: stripeMock.listPrices },
    promotionCodes: { list: stripeMock.listPromotionCodes },
  }),
}));

vi.mock("@/lib/auth", () => ({
  getActiveOrgId: vi.fn(),
  requireOrgRole: vi.fn(),
  requireUser: vi.fn(),
}));

const billingMock = vi.hoisted(() => ({ syncSubscription: vi.fn() }));
vi.mock("@/lib/billing", () => ({
  syncSubscription: billingMock.syncSubscription,
}));

// V314: the change lands on the billing GROUP, so the cache drop is
// invalidateEntitlementsForOrgGroup — still called with the org id.
const entitlementsMock = vi.hoisted(() => ({
  invalidateOrgEntitlements: vi.fn(),
  invalidateEntitlementsForOrgGroup: vi.fn(),
}));
vi.mock("@/lib/entitlements", () => ({
  invalidateOrgEntitlements: entitlementsMock.invalidateOrgEntitlements,
  invalidateEntitlementsForOrgGroup: entitlementsMock.invalidateEntitlementsForOrgGroup,
}));

vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn() }));

import { applyIntervalChange, applyPromoCode, previewIntervalChange } from "../billing-manage";

const ORG_ID = "org_1";

function sub(over: Partial<SubFixture> = {}): SubFixture {
  return {
    plan_key: "pro",
    status: "active",
    stripe_customer_id: "cus_1",
    stripe_subscription_id: "sub_1",
    current_period_end: new Date(Date.now() + 15 * 86_400_000).toISOString(),
    trial_end: null,
    cancel_at_period_end: false,
    currency: "usd",
    ...over,
  };
}

/** The live price id `stripe:sync` minted for a lookup key. */
const livePriceFor = (lookupKey: string) => `price_live_${lookupKey}`;

beforeEach(() => {
  vi.clearAllMocks();
  db.sub = null;
  db.plans = {
    pro: {
      stripe_price_id_monthly: "price_pro_m",
      stripe_price_id_annual: "price_pro_y",
    },
  };
  stripeMock.listPrices.mockImplementation(async (args) => ({
    data: [{ id: livePriceFor(args.lookup_keys[0]!) }],
  }));
});

describe("previewIntervalChange refusal (resolvePriceChange)", () => {
  it("refuses when the target plan+interval is already the live price", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
    });

    await expect(previewIntervalChange(ORG_ID, "monthly")).rejects.toMatchObject({
      status: 400,
      message: "You are already billed monthly.",
    });
    expect(stripeMock.createPreview).not.toHaveBeenCalled();
  });
});

/** Two previews are taken per change, and they must not be confused:
 *  the PRORATION one (no preview_mode) drives "due today"/credit, and the
 *  RECURRING one (preview_mode: "recurring") drives the renewal quote. Distinct
 *  totals here so each assertion proves which call it came from. */
function previewByMode(prorationTotal: number, recurringTotal: number) {
  return (params: { preview_mode?: string }) =>
    Promise.resolve({
      total: params.preview_mode === "recurring" ? recurringTotal : prorationTotal,
      currency: "usd",
      lines: { data: [{ period: { end: 1_800_000_000 } }] },
    });
}

describe("previewIntervalChange price-id selection", () => {
  it("looks the target price up under the TARGET interval, not the current one", async () => {
    // Current sub is on pro MONTHLY; the request targets pro ANNUAL. The
    // target price must come from the `plans` row read under the REQUESTED
    // interval, not from a naive reuse of the current Stripe item's price id.
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
    });
    stripeMock.createPreview.mockImplementation(previewByMode(2500, 5800));

    const preview = await previewIntervalChange(ORG_ID, "annual");

    expect(stripeMock.createPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription_details: expect.objectContaining({
          items: [{ id: "si_1", price: "price_pro_y", quantity: 1 }],
        }),
      }),
    );
    // V314: the renewal quote is Stripe's own recurring preview, NOT
    // proPrice(). Prices are tiers_mode: graduated now, so the flat helper
    // under-quotes every multi-org group — 5800 here is base + one extra org,
    // a number the flat lookup cannot produce.
    expect(preview.renewalAmountMinor).toBe(5800);
    expect(preview.renewalAmountMinor).not.toBe(proPrice("annual", "usd"));
    // …and the recurring preview is asked for the TARGET price, same as the
    // proration one.
    expect(stripeMock.createPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        preview_mode: "recurring",
        subscription_details: { items: [{ id: "si_1", price: "price_pro_y", quantity: 1 }] },
      }),
    );
  });

  it("reprices the PLAN item, not whichever item Stripe happens to list first", async () => {
    // #329: a group with an extra-organisation rider carries two items and
    // Stripe does not promise the order. `data[0]` would move the RIDER onto
    // the plan price and leave the plan itself on its old interval. The plan
    // item is identified by ELIMINATION (subscription-items.planItem), so the
    // rider is skipped wherever it sits — the rider's marker is read from the
    // add-on catalogue here rather than typed in, so a change of marker moves
    // this fixture with it.
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: {
        data: [
          {
            id: "si_org_rider",
            quantity: 2,
            price: { id: "price_org_addon" },
            metadata: { feature_key: ORG_ADDON_FEATURE_KEY },
          },
          { id: "si_plan", quantity: 3, price: { id: "price_pro_m" } },
        ],
      },
    });
    stripeMock.createPreview.mockImplementation(previewByMode(2500, 5800));

    await previewIntervalChange(ORG_ID, "annual");

    // The PLAN item takes the plan's price; the rider is NOT put on it — it
    // follows onto its own yearly SKU (below).
    expect(stripeMock.createPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription_details: expect.objectContaining({
          items: [
            { id: "si_plan", price: "price_pro_y", quantity: 3 },
            { id: "si_org_rider", price: livePriceFor(YEARLY_RIDER_KEY), quantity: 2 },
          ],
        }),
      }),
    );
  });

  it("quotes an annual → monthly switch from the recurring preview, credit from the proration one", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_y" } }] },
    });
    stripeMock.createPreview.mockImplementation(previewByMode(-1500, 2800));

    const preview = await previewIntervalChange(ORG_ID, "monthly");

    expect(stripeMock.createPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        subscription_details: expect.objectContaining({
          items: [{ id: "si_1", price: "price_pro_m", quantity: 1 }],
        }),
      }),
    );
    // Renewal from the recurring preview; credit still from the proration one.
    expect(preview.renewalAmountMinor).toBe(2800);
    expect(preview.renewalAmountMinor).not.toBe(proPrice("monthly", "usd"));
    expect(preview.creditMinor).toBe(1500);
  });

  it("degrades to a null renewal quote rather than failing the whole preview", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
    });
    stripeMock.createPreview.mockImplementation((params: { preview_mode?: string }) =>
      params.preview_mode === "recurring"
        ? Promise.reject(new Error("stripe down"))
        : Promise.resolve({
            total: 2500,
            currency: "usd",
            lines: { data: [{ period: { end: 1_800_000_000 } }] },
          }),
    );

    const preview = await previewIntervalChange(ORG_ID, "annual");

    // One line of the confirm dialog goes missing; "due today" still renders.
    expect(preview.renewalAmountMinor).toBeNull();
    expect(preview.dueTodayMinor).toBe(2500);
  });
});

// The first-payment discount in the confirm panel (plan-billing-redesign PR 6, Task 9, F4). The panel's line reads `discountPercent`, so the
// REAL producer is driven here: a subscription carrying a 35 percent sale coupon (the measured shape of lib/__tests__/billing-manage.test.ts),
// and a previewed invoice that does, or does not, carry the discount (a 128.99 list invoice reads 83.84, with 45.15 off).
describe("previewIntervalChange carries the sale's percent when the previewed invoice carries the discount", () => {
  const SALE = [
    { id: "di_5", source: { type: "coupon", coupon: { id: "co_5", name: "Pro sale", percent_off: 35, duration: "once" } }, promotion_code: null },
  ];
  const withSale = (over: Record<string, unknown> = {}) => {
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      discounts: SALE,
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
      ...over,
    });
  };
  const invoice = (total: number, discount: number) => ({
    total,
    subtotal: 12_899,
    currency: "usd",
    total_discount_amounts: discount > 0 ? [{ amount: discount }] : [],
    lines: { data: [{ amount: 12_899, period: { end: 1_800_000_000 }, pricing: { price_details: { price: "price_pro_y" } } }] },
  });

  it("asks Stripe for the subscription with its discount expanded, and says 35 when the proration invoice carries it", async () => {
    db.sub = sub({ plan_key: "pro" });
    withSale();
    stripeMock.createPreview.mockImplementation(() => Promise.resolve(invoice(8_384, 4_515)));
    const preview = await previewIntervalChange(ORG_ID, "annual");
    expect(stripeMock.retrieveSubscription).toHaveBeenCalledWith("sub_1", { expand: ["discounts.source.coupon", "discounts.promotion_code"] });
    expect(preview.discountPercent).toBe(35);
    expect(preview.discountFirstPaymentOnly, "a once coupon is the first payment's").toBe(true);
    expect(preview.dueTodayMinor).toBe(8_384);
  });

  it("a forever coupon is 35 percent but NOT a first-payment discount, so the panel cannot call it one", async () => {
    db.sub = sub({ plan_key: "pro" });
    withSale({
      discounts: [{ id: "di_8", source: { type: "coupon", coupon: { id: "co_8", name: "Partner", percent_off: 35, duration: "forever" } }, promotion_code: null }],
    });
    stripeMock.createPreview.mockImplementation(() => Promise.resolve(invoice(8_384, 4_515)));
    const preview = await previewIntervalChange(ORG_ID, "annual");
    expect(preview.discountPercent).toBe(35);
    expect(preview.discountFirstPaymentOnly).toBe(false);
  });

  it("says nothing when the previewed invoice carries no discount, even though one is attached", async () => {
    db.sub = sub({ plan_key: "pro" });
    withSale();
    stripeMock.createPreview.mockImplementation(() => Promise.resolve(invoice(12_899, 0)));
    expect((await previewIntervalChange(ORG_ID, "annual")).discountPercent).toBeNull();
  });

  it("a trialing group: the first charge after the trial is the recurring quote, and it names the discount it carries", async () => {
    db.sub = sub({ plan_key: "pro", status: "trialing", trial_end: "2026-12-28T00:00:00.000Z" });
    withSale({ status: "trialing" });
    stripeMock.createPreview.mockImplementation(() => Promise.resolve(invoice(8_384, 4_515)));
    const preview = await previewIntervalChange(ORG_ID, "annual");
    expect(preview.trialing).toBe(true);
    expect(preview.renewalAmountMinor).toBe(8_384);
    expect(preview.discountPercent).toBe(35);
    expect(preview.discountFirstPaymentOnly).toBe(true);
  });
});

// What the client reads to choose a sentence (lib/billing-error.ts `billingErrorKey`): the refusal's machine code, by literal, since the
// wire string is the contract and a rename of the constant must not move this test with it.
describe("refusals that name their own sentence", () => {
  it("an interval switch whose pinned proration no longer fits is 400 interval_preview_expired", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
    });
    stripeMock.updateSubscription.mockRejectedValue(
      Object.assign(new Error("proration_date is outside the current period"), { type: "StripeInvalidRequestError" }),
    );
    await expect(applyIntervalChange(ORG_ID, "annual", 1_770_000_000)).rejects.toMatchObject({
      status: 400,
      code: "interval_preview_expired",
    });
  });

  // I3 (final review): a code REPLACES the subscription's discounts, so one over a live sale would silently drop the sale. The server refuses, whatever
  // the page offered.
  it("a promo code over a discount already on the subscription is refused 409 promo_discount_active, and nothing is looked up or changed", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({ discounts: [{ id: "di_sale" }] });
    await expect(applyPromoCode(ORG_ID, "TENOFF")).rejects.toMatchObject({ status: 409, code: "promo_discount_active" });
    expect(stripeMock.listPromotionCodes).not.toHaveBeenCalled();
    expect(stripeMock.updateSubscription).not.toHaveBeenCalled();
  });

  it("a promo code on a subscription with no discount is applied as the subscription's discount", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({ discounts: [] });
    stripeMock.listPromotionCodes.mockResolvedValue({ data: [{ id: "promo_ten" }] });
    stripeMock.updateSubscription.mockResolvedValue({ discounts: [] });
    await applyPromoCode(ORG_ID, "TENOFF");
    expect(stripeMock.updateSubscription).toHaveBeenCalledTimes(1);
    expect(stripeMock.updateSubscription.mock.calls[0]![1]).toMatchObject({ discounts: [{ promotion_code: "promo_ten" }] });
  });

  it("a promo code Stripe does not know is 400 promo_invalid", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({ discounts: [] });
    stripeMock.listPromotionCodes.mockResolvedValue({ data: [] });
    await expect(applyPromoCode(ORG_ID, "NOPE")).rejects.toMatchObject({ status: 400, code: "promo_invalid" });
    expect(stripeMock.listPromotionCodes).toHaveBeenCalledTimes(1);
  });
});

describe("applyIntervalChange", () => {
  it("invalidates cached entitlements after syncSubscription — the price changes here", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
    });
    const updated = {
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_y" } }] },
      latest_invoice: null,
    };
    stripeMock.updateSubscription.mockResolvedValue(updated);

    const result = await applyIntervalChange(ORG_ID, "annual", 1_770_000_000);

    expect(billingMock.syncSubscription).toHaveBeenCalledWith(ORG_ID, updated);
    expect(entitlementsMock.invalidateEntitlementsForOrgGroup).toHaveBeenCalledWith(ORG_ID);
    expect(result).toEqual({ requires_action: false });
  });

  it("hands the client secret back when the change needs SCA/3DS (requires_action)", async () => {
    // SCA makes 3DS the normal path for European cards and Indian card mandates
    // require it. When Stripe leaves the interval-change invoice OPEN pending
    // confirmation, applyIntervalChange must return the confirmation
    // client_secret so the client can complete 3DS — a silent
    // { requires_action: false } would look to the buyer like "I clicked
    // upgrade and nothing happened" while Stripe holds an unconfirmed
    // PaymentIntent. Only the false branch was covered before (the test
    // above). (issue #205)
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_m" } }] },
    });
    const updated = {
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_1", quantity: 1, price: { id: "price_pro_y" } }] },
      latest_invoice: {
        status: "open",
        confirmation_secret: { client_secret: "pi_3ds_secret_abc" },
      },
    };
    stripeMock.updateSubscription.mockResolvedValue(updated);

    const result = await applyIntervalChange(ORG_ID, "annual", 1_770_000_000);

    expect(result).toEqual({ requires_action: true, client_secret: "pi_3ds_secret_abc" });
    // The change is still synced and the group cache still dropped BEFORE 3DS
    // is handed back — the confirmation completes an already-applied change.
    expect(billingMock.syncSubscription).toHaveBeenCalledWith(ORG_ID, updated);
    expect(entitlementsMock.invalidateEntitlementsForOrgGroup).toHaveBeenCalledWith(ORG_ID);
  });
});

// An extra-organisation rider bills on the plan's cycle.
// So an interval switch moves the rider onto the other cadence's SKU in the
// SAME Stripe call as the plan — one update, one proration invoice, never a
// window in which a yearly plan carries a monthly rider. The lookup keys are
// the spec's.
const MONTHLY_RIDER_KEY = "seazn_extra_org_pro_monthly";
const YEARLY_RIDER_KEY = "seazn_extra_org_pro_annual";

/** A live subscription: the plan item on `planPriceId` and one rider on
 *  `riderLookupKey`, `riderQty` places. */
function liveWithRider(planPriceId: string, riderLookupKey: string, riderQty: number) {
  return {
    status: "active",
    currency: "usd",
    items: {
      data: [
        { id: "si_plan", quantity: 3, price: { id: planPriceId } },
        {
          id: "si_rider",
          quantity: riderQty,
          price: { id: livePriceFor(riderLookupKey), lookup_key: riderLookupKey },
          metadata: { feature_key: ORG_ADDON_FEATURE_KEY },
        },
      ],
    },
  };
}

describe("interval switch with an extra-organisation rider", () => {
  it("monthly→yearly with a rider sends ONE subscriptions.update whose items carry the plan item AND the rider on seazn_extra_org_pro_annual with its quantity", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue(liveWithRider("price_pro_m", MONTHLY_RIDER_KEY, 2));
    stripeMock.updateSubscription.mockResolvedValue({ status: "active", items: { data: [] }, latest_invoice: null });

    await applyIntervalChange(ORG_ID, "annual", 1_770_000_000);

    expect(stripeMock.listPrices).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: [YEARLY_RIDER_KEY] }),
    );
    expect(stripeMock.updateSubscription).toHaveBeenCalledTimes(1);
    expect(stripeMock.updateSubscription).toHaveBeenCalledWith(
      "sub_1",
      expect.objectContaining({
        items: [
          { id: "si_plan", price: "price_pro_y", quantity: 3 },
          // Quantity RESTATED: a price change resets an item's quantity to 1
          // unless it is sent, which would take a 2-place rider down to 1.
          { id: "si_rider", price: livePriceFor(YEARLY_RIDER_KEY), quantity: 2 },
        ],
        proration_behavior: "always_invoice",
        proration_date: 1_770_000_000,
      }),
    );
  });

  it("the preview params carry the same rider item — the proration AND the renewal quote", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue(liveWithRider("price_pro_m", MONTHLY_RIDER_KEY, 2));
    stripeMock.createPreview.mockImplementation(previewByMode(9100, 25697));

    const preview = await previewIntervalChange(ORG_ID, "annual");

    const items = [
      { id: "si_plan", price: "price_pro_y", quantity: 3 },
      { id: "si_rider", price: livePriceFor(YEARLY_RIDER_KEY), quantity: 2 },
    ];
    const calls = stripeMock.createPreview.mock.calls.map((c) => c[0] as { preview_mode?: string; subscription_details: { items: unknown } });
    expect(calls).toHaveLength(2);
    const proration = calls.find((c) => c.preview_mode !== "recurring")!;
    const recurring = calls.find((c) => c.preview_mode === "recurring")!;
    expect(proration.subscription_details.items).toEqual(items);
    expect(recurring.subscription_details.items).toEqual(items);
    expect(preview.renewalAmountMinor).toBe(25697);
  });

  it("yearly→monthly moves it back onto seazn_extra_org_pro_monthly", async () => {
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue(liveWithRider("price_pro_y", YEARLY_RIDER_KEY, 4));
    stripeMock.updateSubscription.mockResolvedValue({ status: "active", items: { data: [] }, latest_invoice: null });

    await applyIntervalChange(ORG_ID, "monthly", 1_770_000_000);

    expect(stripeMock.listPrices).toHaveBeenCalledWith(
      expect.objectContaining({ lookup_keys: [MONTHLY_RIDER_KEY] }),
    );
    expect(stripeMock.updateSubscription).toHaveBeenCalledTimes(1);
    expect(stripeMock.updateSubscription.mock.calls[0]![1]).toMatchObject({
      items: [
        { id: "si_plan", price: "price_pro_m", quantity: 3 },
        { id: "si_rider", price: livePriceFor(MONTHLY_RIDER_KEY), quantity: 4 },
      ],
    });
  });

  it("a switch with no rider sends the plan item alone and resolves no rider price", async () => {
    // The empty case: most groups carry no rider, and must not pay a
    // `prices.list` for one or grow an item they never had.
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue({
      status: "active",
      currency: "usd",
      items: { data: [{ id: "si_plan", quantity: 3, price: { id: "price_pro_m" } }] },
    });
    stripeMock.updateSubscription.mockResolvedValue({ status: "active", items: { data: [] }, latest_invoice: null });

    await applyIntervalChange(ORG_ID, "annual", 1_770_000_000);

    expect(stripeMock.listPrices).not.toHaveBeenCalled();
    expect(stripeMock.updateSubscription.mock.calls[0]![1]).toMatchObject({
      items: [{ id: "si_plan", price: "price_pro_y", quantity: 3 }],
    });
  });

  it("an unsynced rider catalog refuses the switch BEFORE anything is sent to Stripe", async () => {
    // The rider's yearly price is resolved first. If the account has none, the
    // plan must not be switched alone and leave the rider on the old cadence.
    db.sub = sub({ plan_key: "pro" });
    stripeMock.retrieveSubscription.mockResolvedValue(liveWithRider("price_pro_m", MONTHLY_RIDER_KEY, 2));
    stripeMock.listPrices.mockResolvedValue({ data: [] });

    await expect(applyIntervalChange(ORG_ID, "annual", 1_770_000_000)).rejects.toMatchObject({
      status: 503,
    });
    await expect(previewIntervalChange(ORG_ID, "annual")).rejects.toMatchObject({ status: 503 });
    expect(stripeMock.updateSubscription).not.toHaveBeenCalled();
    expect(stripeMock.createPreview).not.toHaveBeenCalled();
  });

  it("two rider items are refused by name, not sent into an update Stripe would reject", async () => {
    // Stripe will not hold two items on one price. Two riders (a concurrent
    // double-create) would both be moved onto the ONE yearly price; Stripe's
    // rejection would then read to the customer as "the preview expired".
    db.sub = sub({ plan_key: "pro" });
    const live = liveWithRider("price_pro_m", MONTHLY_RIDER_KEY, 1);
    live.items.data.push({
      id: "si_rider_2",
      quantity: 1,
      price: { id: "price_superseded", lookup_key: null as unknown as string },
      metadata: { feature_key: ORG_ADDON_FEATURE_KEY },
    });
    stripeMock.retrieveSubscription.mockResolvedValue(live);

    await expect(applyIntervalChange(ORG_ID, "annual", 1_770_000_000)).rejects.toMatchObject({
      status: 409,
    });
    expect(stripeMock.updateSubscription).not.toHaveBeenCalled();
  });

  it("a PLAN item with no quantity is refused rather than reset to one organisation", async () => {
    // A price swap resets an item to quantity 1 unless it is restated, which
    // would bill a 3-organisation group for one from the switch on — on a yearly
    // bill, for up to a year before a renewal true-up could notice.
    db.sub = sub({ plan_key: "pro" });
    const live = liveWithRider("price_pro_m", MONTHLY_RIDER_KEY, 2);
    delete (live.items.data[0] as { quantity?: number }).quantity;
    stripeMock.retrieveSubscription.mockResolvedValue(live);

    await expect(applyIntervalChange(ORG_ID, "annual", 1_770_000_000)).rejects.toMatchObject({
      status: 500,
    });
    await expect(previewIntervalChange(ORG_ID, "annual")).rejects.toMatchObject({ status: 500 });
    expect(stripeMock.updateSubscription).not.toHaveBeenCalled();
    expect(stripeMock.createPreview).not.toHaveBeenCalled();
  });

  it("a rider with no quantity is refused rather than re-priced to an unknown size", async () => {
    // Without a quantity to restate, Stripe would reset the rider to 1 place.
    db.sub = sub({ plan_key: "pro" });
    const live = liveWithRider("price_pro_m", MONTHLY_RIDER_KEY, 2);
    delete (live.items.data[1] as { quantity?: number }).quantity;
    stripeMock.retrieveSubscription.mockResolvedValue(live);

    await expect(applyIntervalChange(ORG_ID, "annual", 1_770_000_000)).rejects.toMatchObject({
      status: 500,
    });
    expect(stripeMock.updateSubscription).not.toHaveBeenCalled();
  });
});
