import "server-only";
// The READ side of the sale switches (discount switch spec 2026-12-13): the stored row's shape, its strict decode, and the
// reads of it: the cache-aside read the pages use (`readDiscounts`) and the uncached read checkout uses (`readDiscountsFresh`, through
// `activeDiscounts({ fresh: true })`, so a switched-off sale cannot be re-poisoned into the cache and applied). Split from lib/discount-settings.ts (Task 2) so that lib/billing.ts, the
// checkout routes and every buyer surface can read a switch without importing the WRITE side, which pulls lib/admin (and,
// through it, lib/auth, credits and revshare) and the Stripe coupon mint. This module's imports are the database, the cache
// and the zero-import product list: nothing that could form a cycle with billing. A verbatim move; the writer re-exports
// every name it used to define, so no importer changed.
//
// One `platform_settings` row per product, `discount.<product>`, each `{ percent, on, couponId, changedAt, changedBy }` (and, on Pro's only,
// `months`, the sale's length: a legacy row without it reads as one month; and, once the coupon is found deleted in Stripe,
// `couponMissingAt`, written by lib/discount-coupon-missing.ts and cleared by the next switch-on, which writes a fresh row). Same shape
// as lib/platform-settings.ts's fee: a bespoke cache-aside read (short TTL, schema-namespaced key, invalidated on every write)
// and a strict decode of the jsonb value. That file is deliberately left alone; the fee path stays byte-identical.
import { sql } from "@/lib/db";
import { cacheGet, cacheSet } from "@/lib/cache";
import { discountsCacheKey } from "@/lib/discount-cache-key";
import {
  DISCOUNT_MONTHS_DEFAULT,
  DISCOUNT_PRODUCTS,
  isDiscountMonths,
  isDiscountPercent,
  type DiscountProduct,
} from "@/lib/discount-products";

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
  /**
   * How many months the Pro sale lasts (1 to 12): the STAFF SETTING behind the Pro coupon's `duration_in_months`, not a fact read
   * off a Stripe subscription (that is `DiscountSummary.months` in lib/billing-manage.ts). Absent on a legacy `discount.pro` row
   * (written before the field existed, read as `DISCOUNT_MONTHS_DEFAULT`) and always absent on the packs and the pass.
   */
  months?: number;
  /**
   * ISO timestamp of the moment Stripe was found not to have `couponId` any more (a coupon deleted in the dashboard). Set once, by
   * `markSaleCouponMissing`, and only ever cleared by switching the sale ON again, which mints a new coupon and writes a new row. A
   * marked setting still decodes (the /admin card shows it), but `activeDiscounts` reads it as OFF: a sale whose coupon is gone must not
   * be quoted to a buyer, because the checkout would charge the list price.
   */
  couponMissingAt?: string;
}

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
  return discountsCacheKey(process.env.DB_SCHEMA);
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
  // `months` may be absent (a legacy or non-Pro row), but a PRESENT one that is not a valid length is not a row `setDiscount`
  // wrote: the whole row reads as OFF, the same fail-closed rule as every other field.
  if (v.months !== undefined && !isDiscountMonths(v.months)) return null;
  // The same rule for the dead-coupon mark: absent is a healthy sale, a present one has to be the string `markSaleCouponMissing` wrote.
  if (v.couponMissingAt !== undefined && (typeof v.couponMissingAt !== "string" || v.couponMissingAt === "")) return null;
  return {
    percent: v.percent,
    on: v.on,
    couponId: v.couponId,
    changedAt: v.changedAt,
    changedBy: v.changedBy,
    ...(v.months === undefined ? {} : { months: v.months }),
    ...(v.couponMissingAt === undefined ? {} : { couponMissingAt: v.couponMissingAt }),
  };
}

function decodeAll(source: (product: DiscountProduct) => unknown): Record<DiscountProduct, DiscountSetting | null> {
  return Object.fromEntries(DISCOUNT_PRODUCTS.map((p) => [p, decodeDiscount(source(p))])) as Record<
    DiscountProduct,
    DiscountSetting | null
  >;
}

/** Every `discount.*` row from the database, decoded. The one place the rows are read; the cached and the fresh read both go through it. */
async function readRowsDecoded(): Promise<Record<DiscountProduct, DiscountSetting | null>> {
  const rows = await sql<{ key: string; value: unknown }[]>`
    select key, value from platform_settings where key in ${sql(DISCOUNT_PRODUCTS.map(settingKey))}`;
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return decodeAll((p) => byKey.get(settingKey(p)));
}

/**
 * Every product's setting, `null` for one that is absent or unreadable. Cache-aside, 300 s. A cache hit is decoded again
 * on the way out: the entry is only ever written from a decoded value, but an older build or another process may have
 * written it, and a read that fails closed costs nothing.
 *
 * This read is for PAGES. Checkout reads `readDiscountsFresh` (through `activeDiscounts({ fresh: true })`): cache-aside has a race that
 * a write's invalidation cannot close, where a read that missed before the write stores its stale value AFTER the write dropped the entry,
 * and the stale sale then outlives a switch-off for up to the TTL.
 */
export async function readDiscounts(): Promise<Record<DiscountProduct, DiscountSetting | null>> {
  const cached = await cacheGet<Record<string, unknown>>(cacheKey());
  if (cached && typeof cached === "object") return decodeAll((p) => cached[p]);
  const all = await readRowsDecoded();
  await cacheSet(cacheKey(), all, TTL_SECONDS);
  return all;
}

/**
 * The same setting read from the database alone: it does not read the cache, and it does not write it (a fresh read that wrote the
 * entry back would be the re-poisoning writer itself). What checkout needs, so a sale that was switched off stops applying at once.
 */
export async function readDiscountsFresh(): Promise<Record<DiscountProduct, DiscountSetting | null>> {
  return readRowsDecoded();
}

/** What checkout applies, per product. Pro also carries the sale's length in months; the packs and the pass are single payments. */
export interface ActiveDiscounts {
  pro: { percent: number; couponId: string; months: number } | null;
  stream_credit_packs: { percent: number; couponId: string } | null;
  event_pass: { percent: number; couponId: string } | null;
}

/**
 * What a buyer surface or checkout applies: only the products that are ON and whose coupon still exists, as `{ percent, couponId }`, and
 * Pro with its `months` (a legacy row with none reads as `DISCOUNT_MONTHS_DEFAULT`, so a sale switched on before months existed keeps
 * selling its one month). A product marked `couponMissingAt` reads as OFF, here and for every caller: quoting a sale whose coupon Stripe
 * no longer has would advertise a discount the checkout cannot give.
 *
 * `fresh: true` reads the database instead of the 5-minute cache (`readDiscountsFresh`), and is what checkout passes; the pages keep the
 * cache.
 */
export async function activeDiscounts(opts?: { fresh?: boolean }): Promise<ActiveDiscounts> {
  const all = opts?.fresh ? await readDiscountsFresh() : await readDiscounts();
  const on = (p: DiscountProduct) => (all[p]?.on && !all[p]?.couponMissingAt ? all[p] : null);
  const pro = on("pro");
  const packs = on("stream_credit_packs");
  const pass = on("event_pass");
  return {
    pro: pro ? { percent: pro.percent, couponId: pro.couponId, months: pro.months ?? DISCOUNT_MONTHS_DEFAULT } : null,
    stream_credit_packs: packs ? { percent: packs.percent, couponId: packs.couponId } : null,
    event_pass: pass ? { percent: pass.percent, couponId: pass.couponId } : null,
  };
}
