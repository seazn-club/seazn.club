import "server-only";
// The "Sales" table on /admin/revenue: what was really paid for each thing the
// platform sells (never list prices), one row per product and currency. Minor
// units are never summed across currencies.
//
// It reads the `stripe` schema the Supabase Stripe Sync Engine keeps up to
// date, not Stripe itself: one query, however many sales there are. The sync
// carries no balance transactions, so Stripe's own charge is not known here
// and "keep" is before it.
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { cacheGet, cacheSet } from "@/lib/cache";
import { seaznEnvName } from "@/lib/stripe-env";
import type { PlatformRevenue } from "./platform-revenue";
import { salesQuery, stripeSyncBehind, stripeSynced } from "./platform-sales-query";

const TTL_SECONDS = 300;

export const SALES_PRODUCTS = [
  "pro",
  "event_pass",
  "ai_credits",
  "seazn_credits",
  "chess_sizes",
  "organiser_fee",
] as const;
export type SalesProduct = (typeof SALES_PRODUCTS)[number];

export interface SalesRow {
  product: SalesProduct;
  currency: string;
  /** Price before discount and tax. */
  full: number;
  discount: number;
  /** Tax collected and not refunded. Never part of `keep`. */
  tax: number;
  /** Money that reached Stripe for these sales, tax included. */
  paid: number;
  refunded: number;
  /** paid - refunded - tax, before Stripe's own charge. */
  keep: number;
  count: number;
}

export interface PlatformSales {
  sales: SalesRow[];
  /** The sync has not caught up with Stripe: the figures may be low. */
  syncBehind: boolean;
}

const order = (product: string) => SALES_PRODUCTS.indexOf(product as SalesProduct);

/** `organiserFees` is platformRevenue's application-fee rollup for the same
 *  range: our fee on organisers' payments, the one row not read from the sync
 *  (it has no application-fee table, so it cannot see a fee refund). */
export async function platformSales(
  range: { from: Date; to: Date },
  organiserFees: PlatformRevenue["byMonth"],
): Promise<PlatformSales> {
  const key = `platform:sales:v3:${range.from.toISOString()}:${range.to.toISOString()}`;
  const cached = await cacheGet<PlatformSales>(key);
  if (cached) return cached;

  if (!(await stripeSynced(sql))) {
    throw new HttpError(503, "Stripe data is not synced to this database");
  }
  const sold = await salesQuery(
    sql,
    { gte: Math.floor(range.from.getTime() / 1000), lt: Math.floor(range.to.getTime() / 1000) },
    seaznEnvName(),
  );
  const rows: SalesRow[] = sold.map((r) => {
    // A product the query knows and this list does not must not vanish from
    // the table: a missing row reads as "nothing sold".
    if (order(r.product) < 0) throw new Error(`Sales query returned an unknown product: ${r.product}`);
    return { ...r, product: r.product as SalesProduct, keep: r.paid - r.refunded - r.tax };
  });

  for (const [currency, months] of Object.entries(organiserFees)) {
    const row: SalesRow = {
      product: "organiser_fee", currency, full: 0, discount: 0, tax: 0, paid: 0, refunded: 0, keep: 0, count: 0,
    };
    for (const bucket of Object.values(months)) {
      row.full += bucket.gross;
      row.paid += bucket.gross;
      row.refunded += bucket.refunded;
      row.keep += bucket.net;
      row.count += bucket.count;
    }
    rows.push(row);
  }

  rows.sort((a, b) => order(a.product) - order(b.product) || a.currency.localeCompare(b.currency));
  const result: PlatformSales = { sales: rows, syncBehind: await stripeSyncBehind(sql) };
  await cacheSet(key, result, TTL_SECONDS);
  return result;
}
