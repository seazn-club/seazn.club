// The Sales table's one happy path: paid amounts come from Stripe objects, each
// product lands in its own row, currencies stay apart, another deployment's
// objects are skipped, and "keep" leaves out tax, refunds and Stripe's charge.
// Stripe and the cache are faked; every list is an async iterable, as the SDK's
// auto-pagination is.
import { describe, expect, it, vi } from "vitest";

const lists = vi.hoisted(() => ({
  charges: [] as unknown[],
  sessions: [] as unknown[],
  invoices: [] as unknown[],
}));
vi.mock("@/lib/stripe", () => {
  const iter = (items: () => unknown[]) => () => ({
    async *[Symbol.asyncIterator]() {
      yield* items();
    },
  });
  return {
    getStripe: () => ({
      charges: { list: iter(() => lists.charges) },
      checkout: { sessions: { list: iter(() => lists.sessions) } },
      invoices: { list: iter(() => lists.invoices) },
    }),
  };
});
vi.mock("@/lib/cache", () => ({ cacheGet: async () => null, cacheSet: async () => undefined }));
vi.mock("@/lib/stripe-env", () => ({ SEAZN_ENV_KEY: "seazn_env", seaznEnvName: () => "stg" }));

import { platformSales } from "../platform-sales";

const range = { from: new Date("2026-01-01T00:00:00Z"), to: new Date("2026-02-01T00:00:00Z") };
const inRange = Math.floor(Date.parse("2026-01-10T00:00:00Z") / 1000);

const charge = (intent: string, fee: number, refunded = 0, applicationFee: number | null = null) => ({
  paid: true,
  created: inRange,
  currency: "gbp",
  payment_intent: intent,
  amount_refunded: refunded,
  application_fee_amount: applicationFee,
  balance_transaction: { currency: "gbp", fee, exchange_rate: null },
});

const session = (
  intent: string,
  metadata: Record<string, string>,
  money: { subtotal: number; discount: number; tax: number; total: number },
  currency = "gbp",
) => ({
  mode: "payment",
  payment_status: "paid",
  currency,
  metadata,
  payment_intent: intent,
  amount_subtotal: money.subtotal,
  amount_total: money.total,
  total_details: { amount_discount: money.discount, amount_tax: money.tax },
});

describe("platformSales", () => {
  it("rolls real Stripe payments up per product and currency", async () => {
    lists.charges = [
      charge("pi_ai", 50),
      charge("pi_pass", 80, 2400), // fully refunded
      charge("pi_pro", 60),
      charge("pi_reg", 90, 0, 300), // an organiser's payment: destination charge
    ];
    lists.sessions = [
      // 1000 list, 200 off, 160 tax: 960 paid.
      session("pi_ai", { kind: "credit_pack", seazn_env: "stg" }, { subtotal: 1000, discount: 200, tax: 160, total: 960 }),
      // Same account, another deployment: not ours.
      session("pi_x", { kind: "credit_pack", seazn_env: "local" }, { subtotal: 9999, discount: 0, tax: 0, total: 9999 }),
      // Event Pass: no kind, and refunded in full, so its tax goes back too.
      session("pi_pass", { pass_key: "pass", competition_id: "c1" }, { subtotal: 2000, discount: 0, tax: 400, total: 2400 }),
      // Another currency never joins the gbp row.
      session("pi_usd", { kind: "stream_credits" }, { subtotal: 500, discount: 0, tax: 0, total: 500 }, "usd"),
      session("pi_size", { kind: "size_pack" }, { subtotal: 700, discount: 0, tax: 0, total: 700 }),
      // An organiser's registration checkout is not a platform sale.
      session("pi_reg", { registration_id: "r1" }, { subtotal: 5000, discount: 0, tax: 0, total: 5000 }),
    ];
    lists.invoices = [
      {
        currency: "gbp",
        parent: { subscription_details: { metadata: { seazn_env: "stg" } } },
        subtotal: 1500,
        total: 1440,
        total_excluding_tax: 1200,
        total_discount_amounts: [{ amount: 300 }],
        amount_paid: 1440,
        payments: { data: [{ payment: { payment_intent: "pi_pro" } }] },
      },
      // Not a subscription invoice.
      { currency: "gbp", parent: null, subtotal: 1, total: 1, total_excluding_tax: 1, total_discount_amounts: [], amount_paid: 1 },
    ];

    const rows = await platformSales(range, {
      gbp: { "2026-01": { gross: 300, refunded: 0, net: 300, count: 1 } },
    });

    const row = (product: string, currency: string) => rows.find((r) => r.product === product && r.currency === currency);
    expect(rows.map((r) => `${r.product}:${r.currency}`)).toEqual([
      "pro:gbp",
      "event_pass:gbp",
      "ai_credits:gbp",
      "seazn_credits:usd",
      "chess_sizes:gbp",
      "organiser_fee:gbp",
    ]);
    // 960 paid - 160 tax - 50 Stripe = 750.
    expect(row("ai_credits", "gbp")).toEqual({
      product: "ai_credits", currency: "gbp",
      full: 1000, discount: 200, tax: 160, paid: 960, refunded: 0, stripe_fee: 50, keep: 750, count: 1,
    });
    // 1440 paid - 240 tax - 60 Stripe = 1140.
    expect(row("pro", "gbp")).toMatchObject({ full: 1500, discount: 300, tax: 240, paid: 1440, stripe_fee: 60, keep: 1140 });
    // Fully refunded: nothing kept but Stripe's charge, which is not returned.
    expect(row("event_pass", "gbp")).toMatchObject({ paid: 2400, refunded: 2400, tax: 0, stripe_fee: 80, keep: -80 });
    expect(row("seazn_credits", "usd")).toMatchObject({ paid: 500, keep: 500 });
    // Our 300 fee, less the 90 Stripe took on the organiser's payment.
    expect(row("organiser_fee", "gbp")).toMatchObject({ full: 300, paid: 300, stripe_fee: 90, keep: 210, count: 1 });
  });
});
