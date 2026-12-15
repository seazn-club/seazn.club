import "server-only";
// The durable mark for a sale whose Stripe coupon no longer exists (billing redesign PR 6, Task 4). Its OWN module, and it must stay
// one: `lib/discount-checkout.ts` imports it, and `lib/billing.ts` imports `discount-checkout`, so importing the write side
// (`lib/discount-settings.ts`, which pulls lib/admin, and through it auth, credits and revshare) from here would undo the
// `discount-read.ts` read/write split that header describes. The imports below are the database, the cache and the read module's own
// key helpers, and nothing else.
import { sql } from "@/lib/db";
import { cacheDel } from "@/lib/cache";
import type { DiscountProduct } from "@/lib/discount-products";
import { cacheKey, settingKey } from "@/lib/discount-read";

/**
 * Record, on the product's `discount.<product>` row, that Stripe answered "No such coupon" for `couponId`. Returns true ONLY for the
 * call that changed the row, so exactly one caller across every instance gets to alert staff (the UPDATE is one statement, and a
 * second one finds the field already there and matches nothing).
 *
 * The coupon id is part of the match: a stale id from an older sale (an instance that read the row before staff switched the sale off
 * and on again) names a coupon the row no longer holds, so it marks nothing and returns false. A fresh switch-on writes a new row
 * without the field, which is what clears it.
 *
 * The cache entry is dropped after a true call, so the pages stop quoting the sale within one read instead of up to 300 s later. The drop
 * is NOT awaited: the caller is a buyer's checkout about to open its full-price session, and the cache client has no command timeout, so
 * a Redis that stalls without dropping the connection would hang that buyer. The UPDATE is awaited (the once-per-id alert depends on its
 * answer); the drop is fire-and-forget, and one that never lands leaves the TTL as the bound, the lesser fault named in `openWithSaleCoupon`.
 */
export async function markSaleCouponMissing(product: DiscountProduct, couponId: string): Promise<boolean> {
  const rows = await sql<{ key: string }[]>`
    update platform_settings
       set value = value || jsonb_build_object('couponMissingAt', now()), updated_at = now()
     where key = ${settingKey(product)}
       and value->>'couponId' = ${couponId}
       and not (value ? 'couponMissingAt')
    returning key`;
  if (rows.length === 0) return false;
  void cacheDel(cacheKey()).catch(() => {
    /* fail open: the 300 s TTL bounds a page quoting a dead sale */
  });
  return true;
}
