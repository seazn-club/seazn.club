import "server-only";
// The sale switches (discount switch spec 2026-12-13): one `platform_settings` row per product, `discount.<product>`,
// each `{ percent, on, couponId, changedAt, changedBy }`. Same shape as lib/platform-settings.ts's fee: a bespoke
// cache-aside read (short TTL, schema-namespaced key, invalidated on every write), a strict decode of the jsonb value,
// and an upsert that records `updated_by`. That file is deliberately left alone; the fee path stays byte-identical.
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { cacheGet, cacheSet, cacheDel } from "@/lib/cache";
import { logStaffAction } from "@/lib/admin";
import { createDiscountCoupon } from "@/lib/discount-coupon";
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

/** The `staff_audit_log.action` of every change `setDiscount` makes. */
const DISCOUNT_AUDIT_ACTION = "discount_set";

/** The settings key of a product. */
function settingKey(product: DiscountProduct): string {
  return `discount.${product}`;
}

/**
 * Cache key, namespaced by DB_SCHEMA and read at call time, for the reasons platform-settings.ts gives (#336): two
 * schemas sharing one Redis must never share one entry, and a test has to be able to flip DB_SCHEMA mid-run.
 */
function cacheKey(): string {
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

/**
 * Staff write. The order is the whole contract: validate the product, then (switching ON) create the coupon, then, in one
 * transaction, lock the product, write the row AND its `discount_set` staff-log row, then drop the cache.
 *
 *  - A Stripe failure throws before the transaction, so the stored setting is exactly what it was, and it is never `on`
 *    without a coupon id. A coupon created for a write that then failed is orphaned in Stripe; that is harmless, since
 *    nothing names it.
 *  - The staff-log row is written on the SAME transaction as the upsert, so a failed log write rolls the change back and
 *    a sale is never live without its record. A change that wrote nothing (off on an already-off product) writes no log
 *    row either.
 *  - Switching on ALWAYS creates a coupon, even at the same percent: a coupon is immutable, so a new percent is a new
 *    coupon and the old one is left where it is.
 *  - Switching off keeps the last `percent` and `couponId` and flips `on`. It creates nothing. Off on a product that is
 *    already off rewrites nothing; off with nothing stored is a 409.
 *  - The percent is validated where the coupon is made (`createDiscountCoupon`), before any Stripe call; an off ignores
 *    whatever percent it is handed.
 *
 * Two writers on one product serialise on a transaction advisory lock keyed on the product, so each reads (and reports
 * as `before`) the row it actually replaces. A `select ... for update` would not do that: it locks nothing when the row
 * does not exist yet, and two first-ever writers would both read null. The Stripe call is outside the transaction: no
 * network under a lock.
 */
export async function setDiscount(args: {
  product: DiscountProduct;
  on: boolean;
  percent?: number;
  actorId: string;
}): Promise<{ before: DiscountSetting | null; after: DiscountSetting }> {
  const { product, on, percent, actorId } = args;
  // The key is built from `product`, so a value outside the list would write an arbitrary platform_settings row.
  if (!(DISCOUNT_PRODUCTS as readonly string[]).includes(product)) {
    throw new HttpError(422, `Unknown discount product: ${String(product)}`);
  }
  const key = settingKey(product);
  // `?? NaN`: an absent percent on an ON is refused by createDiscountCoupon's own band check, like any other bad one.
  const couponId = on ? await createDiscountCoupon(product, percent ?? Number.NaN) : null;

  const result = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"discount:" + product}))`;
    const [row] = await tx<{ value: unknown }[]>`select value from platform_settings where key = ${key}`;
    const before = decodeDiscount(row?.value);
    let after: DiscountSetting;
    if (on) {
      after = { percent: percent as number, on: true, couponId: couponId as string, changedAt: new Date().toISOString(), changedBy: actorId };
    } else {
      if (!before) throw new HttpError(409, `The ${product} discount is already off: there is nothing to turn off`);
      if (!before.on) return { before, after: before, wrote: false };
      after = { ...before, on: false, changedAt: new Date().toISOString(), changedBy: actorId };
    }
    await tx`
      insert into platform_settings (key, value, updated_by)
      values (${key}, ${tx.json({ ...after })}, ${actorId})
      on conflict (key) do update
        set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`;
    await logStaffAction(actorId, DISCOUNT_AUDIT_ACTION, "platform", key, {
      product,
      on: after.on,
      oldPercent: before?.percent ?? null,
      newPercent: after.percent,
      oldOn: before?.on ?? false,
      couponId: after.couponId,
    }, tx);
    return { before, after, wrote: true };
  });

  if (result.wrote) await cacheDel(cacheKey());
  return { before: result.before, after: result.after };
}

/**
 * The last `limit` changes to one product's switch, newest first, from the staff log (the `discount_set` rows
 * `setDiscount` writes in the same transaction as each change): when, who, and the detail it recorded. `limit` is
 * truncated to a whole number and clamped to 1-50; a non-finite one falls back to 3.
 */
export async function recentDiscountChanges(
  product: DiscountProduct,
  limit = 3,
): Promise<{ at: string; actorEmail: string; detail: unknown }[]> {
  const n = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.trunc(limit))) : 3;
  const rows = await sql<{ created_at: Date; email: string; detail: unknown }[]>`
    select l.created_at, u.email, l.detail
    from staff_audit_log l
    join users u on u.id = l.actor_id
    where l.action = ${DISCOUNT_AUDIT_ACTION} and l.target_id = ${settingKey(product)}
    order by l.created_at desc, l.chain_seq desc nulls last
    limit ${n}`;
  return rows.map((r) => ({ at: new Date(r.created_at).toISOString(), actorEmail: r.email, detail: r.detail }));
}
