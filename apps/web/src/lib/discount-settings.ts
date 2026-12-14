import "server-only";
// The sale switches' WRITE side (discount switch spec 2026-12-13): `setDiscount` (coupon mint, row, staff-log row, cache drop in one
// ordered sequence) and `recentDiscountChanges` (the card's history). The row's shape, its strict decode and the cache-aside READ
// live in lib/discount-read.ts, which checkout and the pages import without pulling lib/admin or the coupon mint; every name this
// file used to define is re-exported below, so importers are unchanged.
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { cacheDel } from "@/lib/cache";
import { logStaffAction } from "@/lib/admin";
import { createDiscountCoupon } from "@/lib/discount-coupon";
import { DISCOUNT_MONTHS_DEFAULT, DISCOUNT_PRODUCTS, type DiscountProduct } from "@/lib/discount-products";
import { cacheKey, decodeDiscount, settingKey, type DiscountSetting } from "@/lib/discount-read";

export { __discountsCacheKeyForTests, activeDiscounts, decodeDiscount, readDiscounts, type DiscountSetting } from "@/lib/discount-read";

/** The `staff_audit_log.action` of every change `setDiscount` makes. */
const DISCOUNT_AUDIT_ACTION = "discount_set";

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
 *  - `months` is Pro's alone (the sale's length, 1 to 12). Switching Pro ON without one stores `DISCOUNT_MONTHS_DEFAULT`; a
 *    changed length is a new coupon like a changed percent; switching OFF keeps the last `months` like it keeps `percent`. It is
 *    validated where the coupon is made too, and given for another product it is a 422 before any Stripe call or write.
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
  months?: number;
  actorId: string;
}): Promise<{ before: DiscountSetting | null; after: DiscountSetting }> {
  const { product, on, percent, months, actorId } = args;
  // The key is built from `product`, so a value outside the list would write an arbitrary platform_settings row.
  if (!(DISCOUNT_PRODUCTS as readonly string[]).includes(product)) {
    throw new HttpError(422, `Unknown discount product: ${String(product)}`);
  }
  // Months belong to Pro. Refused here, on an off as well, so a stray `months` never reaches a pack's or the pass's row.
  if (months !== undefined && product !== "pro") {
    throw new HttpError(422, `Only the Pro sale has a length in months; ${product} is a single payment`);
  }
  const key = settingKey(product);
  // Pro on with no months is the one-month default, stored so the row says what the coupon was minted with.
  const proMonths = product === "pro" ? (months ?? DISCOUNT_MONTHS_DEFAULT) : undefined;
  // `?? NaN`: an absent percent on an ON is refused by createDiscountCoupon's own band check, like any other bad one.
  const couponId = on ? await createDiscountCoupon(product, percent ?? Number.NaN, proMonths) : null;

  const result = await sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${"discount:" + product}))`;
    const [row] = await tx<{ value: unknown }[]>`select value from platform_settings where key = ${key}`;
    const before = decodeDiscount(row?.value);
    let after: DiscountSetting;
    if (on) {
      after = {
        percent: percent as number,
        on: true,
        couponId: couponId as string,
        changedAt: new Date().toISOString(),
        changedBy: actorId,
        ...(proMonths === undefined ? {} : { months: proMonths }),
      };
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
      // Pro's length, old and new (a legacy row with none reads as the default). The packs and the pass have none, so no key.
      ...(product === "pro"
        ? { oldMonths: before ? (before.months ?? DISCOUNT_MONTHS_DEFAULT) : null, newMonths: after.months ?? DISCOUNT_MONTHS_DEFAULT }
        : {}),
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
