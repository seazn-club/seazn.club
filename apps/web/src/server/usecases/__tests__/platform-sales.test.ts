// The Sales table's one happy path: rows read from the synced `stripe` schema
// become product rows, our fee on organisers' payments joins them from the
// application-fee rollup, currencies stay apart, and "keep" leaves out refunds
// and tax. The query itself is faked here (CI has no synced schema); its SQL is
// proven by running it against a database that has the sync.
import { describe, expect, it, vi } from "vitest";
import type { SalesQueryRow } from "../platform-sales-query";

const sync = vi.hoisted(() => ({ rows: [] as SalesQueryRow[], args: [] as unknown[] }));
vi.mock("../platform-sales-query", () => ({
  stripeSynced: async () => true,
  stripeSyncBehind: async () => true,
  salesQuery: async (_sql: unknown, range: unknown, env: unknown) => {
    sync.args = [range, env];
    return sync.rows;
  },
}));
vi.mock("@/lib/db", () => ({ sql: {} }));
vi.mock("@/lib/cache", () => ({ cacheGet: async () => null, cacheSet: async () => undefined }));
vi.mock("@/lib/stripe-env", () => ({ seaznEnvName: () => "stg" }));

import { platformSales } from "../platform-sales";

const range = { from: new Date("2026-01-01T00:00:00Z"), to: new Date("2026-02-01T00:00:00Z") };

describe("platformSales", () => {
  it("turns synced Stripe rows and our organiser fees into Sales rows", async () => {
    sync.rows = [
      { product: "seazn_credits", currency: "usd", full: 500, discount: 0, tax: 0, paid: 500, refunded: 0, count: 1 },
      // 1000 list, 200 off, 160 tax: 960 paid.
      { product: "ai_credits", currency: "gbp", full: 1000, discount: 200, tax: 160, paid: 960, refunded: 0, count: 1 },
      // Refunded in full: the query has already handed its tax back.
      { product: "event_pass", currency: "gbp", full: 2000, discount: 0, tax: 0, paid: 2400, refunded: 2400, count: 1 },
      { product: "pro", currency: "gbp", full: 1500, discount: 300, tax: 240, paid: 1440, refunded: 0, count: 2 },
      // A size pack bought before it stopped being sold: its own row, not folded into another product.
      { product: "size_packs", currency: "gbp", full: 900, discount: 0, tax: 0, paid: 900, refunded: 0, count: 1 },
    ];

    const { sales: rows, syncBehind } = await platformSales(range, {
      gbp: {
        "2026-01": { gross: 300, refunded: 50, net: 250, count: 2 },
        "2026-02": { gross: 100, refunded: 0, net: 100, count: 1 },
      },
    });

    // The query is asked for the range in unix seconds, for this deployment.
    expect(sync.args).toEqual([
      { gte: Date.UTC(2026, 0, 1) / 1000, lt: Date.UTC(2026, 1, 1) / 1000 },
      "stg",
    ]);
    expect(syncBehind).toBe(true);
    expect(rows.map((r) => `${r.product}:${r.currency}`)).toEqual([
      "pro:gbp",
      "event_pass:gbp",
      "ai_credits:gbp",
      "seazn_credits:usd",
      "size_packs:gbp",
      "organiser_fee:gbp",
    ]);
    const row = (product: string) => rows.find((r) => r.product === product);
    // 960 paid - 160 tax = 800.
    expect(row("ai_credits")).toEqual({
      product: "ai_credits", currency: "gbp", full: 1000, discount: 200, tax: 160, paid: 960, refunded: 0, keep: 800, count: 1,
    });
    expect(row("pro")).toMatchObject({ paid: 1440, tax: 240, keep: 1200, count: 2 });
    expect(row("event_pass")).toMatchObject({ paid: 2400, refunded: 2400, keep: 0 });
    expect(row("size_packs")).toMatchObject({ paid: 900, keep: 900, count: 1 });
    // Both months of our fee: 400 taken, 50 refunded.
    expect(row("organiser_fee")).toMatchObject({ full: 400, paid: 400, refunded: 50, keep: 350, count: 3 });
  });
});
