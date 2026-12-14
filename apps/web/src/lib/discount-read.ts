import "server-only";
// The READ side of the sale switches (discount switch spec 2026-12-13): the stored row's shape, its strict decode, and the
// cache-aside read that checkout and the pages use. Split from lib/discount-settings.ts (Task 2) so that lib/billing.ts, the
// checkout routes and every buyer surface can read a switch without importing the WRITE side, which pulls lib/admin (and,
// through it, lib/auth, credits and revshare) and the Stripe coupon mint. This module's imports are the database, the cache
// and the zero-import product list: nothing that could form a cycle with billing. A verbatim move; the writer re-exports
// every name it used to define, so no importer changed.
//
// One `platform_settings` row per product, `discount.<product>`, each `{ percent, on, couponId, changedAt, changedBy }`. Same shape
// as lib/platform-settings.ts's fee: a bespoke cache-aside read (short TTL, schema-namespaced key, invalidated on every write)
// and a strict decode of the jsonb value. That file is deliberately left alone; the fee path stays byte-identical.
import { sql } from "@/lib/db";
import { cacheGet, cacheSet } from "@/lib/cache";
import { DISCOUNT_PRODUCTS, isDiscountPercent, type DiscountProduct } from "@/lib/discount-products";

export interface DiscountSetting {
  /** A whole number from 5 to 90. Kept when the switch goes off, so the card can offer the last sale again. */
  percent: number;
  on: boolean;
  /** The Stripe coupon checkout applies while `on`. Always present: a switch is never on without one. */
  couponId: string;
  /** ISO timestamp of the last change. */
  changedAt: string;
  /** The staff user id behind the last change. */
  changedBy: string;
}

const CACHE_KEY_PREFIX = "platform:discounts:v1";
const TTL_SECONDS = 300;

/** The settings key of a product. Exported for the writer (lib/discount-settings.ts), which stores under the same key. */
export function settingKey(product: DiscountProduct): string {
  return `discount.${product}`;
}

/**
 * Cache key, namespaced by DB_SCHEMA and read at call time, for the reasons platform-settings.ts gives (#336): two
 * schemas sharing one Redis must never share one entry, and a test has to be able to flip DB_SCHEMA mid-run. Exported for the
 * writer, which drops this entry on every change.
 */
export function cacheKey(): string {
  return `${CACHE_KEY_PREFIX}:${process.env.DB_SCHEMA ?? "seazn_club"}`;
}

/** @internal — exported for tests. */
export function __discountsCacheKeyForTests(): string {
  return cacheKey();
}

/**
 * Read a `platform_settings` jsonb value as a sale setting, or `null` when it cannot be read as one (absent, wrong type,
 * or any field wrong). `null` means OFF, always: the same fail-closed rule as `decodeFeePercent`, for the same reason.
 * The column is jsonb, so a hand-edited row can hold `null`, `false`, `""`, a string percent, or `on: true` with no
 * coupon; none of those may read as a product on sale, and none may crash the page that reads them. Every field is
 * checked, including the audit pair: a row that is not exactly what `setDiscount` writes is not a row it wrote.
 */
export function decodeDiscount(value: unknown): DiscountSetting | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!isDiscountPercent(v.percent)) return null;
  if (typeof v.on !== "boolean") return null;
  if (typeof v.couponId !== "string" || v.couponId === "") return null;
  if (typeof v.changedAt !== "string" || typeof v.changedBy !== "string") return null;
  return { percent: v.percent, on: v.on, couponId: v.couponId, changedAt: v.changedAt, changedBy: v.changedBy };
}

function decodeAll(source: (product: DiscountProduct) => unknown): Record<DiscountProduct, DiscountSetting | null> {
  return Object.fromEntries(DISCOUNT_PRODUCTS.map((p) => [p, decodeDiscount(source(p))])) as Record<
    DiscountProduct,
    DiscountSetting | null
  >;
}

/**
 * Every product's setting, `null` for one that is absent or unreadable. Cache-aside, 300 s. A cache hit is decoded again
 * on the way out: the entry is only ever written from a decoded value, but an older build or another process may have
 * written it, and a read that fails closed costs nothing.
 */
export async function readDiscounts(): Promise<Record<DiscountProduct, DiscountSetting | null>> {
  const cached = await cacheGet<Record<string, unknown>>(cacheKey());
  if (cached && typeof cached === "object") return decodeAll((p) => cached[p]);
  const rows = await sql<{ key: string; value: unknown }[]>`
    select key, value from platform_settings where key in ${sql(DISCOUNT_PRODUCTS.map(settingKey))}`;
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const all = decodeAll((p) => byKey.get(settingKey(p)));
  await cacheSet(cacheKey(), all, TTL_SECONDS);
  return all;
}

/** What checkout applies: only the products that are ON, as `{ percent, couponId }`. */
export async function activeDiscounts(): Promise<Record<DiscountProduct, { percent: number; couponId: string } | null>> {
  const all = await readDiscounts();
  return Object.fromEntries(
    DISCOUNT_PRODUCTS.map((p) => {
      const s = all[p];
      return [p, s?.on ? { percent: s.percent, couponId: s.couponId } : null];
    }),
  ) as Record<DiscountProduct, { percent: number; couponId: string } | null>;
}
