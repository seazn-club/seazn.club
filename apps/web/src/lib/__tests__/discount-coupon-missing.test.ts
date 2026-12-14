// A sale whose coupon was deleted in the Stripe dashboard (billing redesign PR 6, Task 4), and checkout's uncached read of the setting.
// Real Postgres for the `discount.*` rows (skipped without DATABASE_URL, as discount-settings.test.ts); the Redis cache is the kit's
// in-memory fake, so a poisoned entry can be planted and a cache drop observed. No call reaches Stripe: the "open a session" function is
// a stand-in that answers Stripe's own measured "No such coupon" error.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { buildEmbeddedCheckoutParams } from "@/lib/billing";
import { DISCOUNT_PRODUCTS, type DiscountProduct } from "@/lib/discount-products";
import { fakeDiscountCache, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

vi.mock("@/lib/cache", async (importOriginal) => {
  const { fakeDiscountCache: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { ...(await importOriginal<typeof import("@/lib/cache")>()), ...fake.module() };
});
const sentry = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: sentry.capture }));
vi.mock("@/server/logger", () => ({ log: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

import { cacheKey, activeDiscounts, readDiscounts, readDiscountsFresh } from "@/lib/discount-read";
import { markSaleCouponMissing } from "@/lib/discount-coupon-missing";
import { forgetDeadSaleCouponsForTests, openWithSaleCoupon, saleCouponId, withSaleDiscount } from "@/lib/discount-checkout";

const HAS_DB = !!process.env.DATABASE_URL;

type Params = Stripe.Checkout.SessionCreateParams;

const row = (over: Record<string, unknown> = {}) => ({
  percent: 35,
  on: true,
  couponId: "co_live",
  changedAt: "2026-12-14T10:00:00.000Z",
  changedBy: "11111111-1111-1111-1111-111111111111",
  ...over,
});

/** Write a `discount.<product>` row behind the app's back, as the e2e SQL helpers do. */
const put = (product: DiscountProduct, value: unknown) =>
  sql`insert into platform_settings (key, value) values (${`discount.${product}`}, ${sql.json(value as never)})
      on conflict (key) do update set value = excluded.value`;

const raw = async (product: DiscountProduct) => {
  const [r] = await sql<{ value: Record<string, unknown> }[]>`select value from platform_settings where key = ${`discount.${product}`}`;
  return r?.value ?? null;
};

/** The error Stripe answered for a Checkout Session naming a coupon that does not exist, measured against the sandbox on 2026-12-14. */
const noSuchCoupon = (id: string) =>
  Object.assign(new Error(`No such coupon: '${id}'`), {
    type: "StripeInvalidRequestError",
    code: "resource_missing",
    param: "discounts[0][coupon]",
    statusCode: 400,
  });

const session = (id: string) => ({ id, client_secret: `secret_${id}` }) as Stripe.Checkout.Session;

const checkoutBase = {
  priceId: "price_123",
  orgId: "org-abc",
  returnUrl: "https://app.test/settings/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}",
  trialDays: 14,
};

describe.skipIf(!HAS_DB)("sale read correctness (database)", () => {
  let releaseLock: () => Promise<void>;

  beforeAll(async () => {
    releaseLock = await lockDiscountRows();
  });

  beforeEach(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
    fakeDiscountCache.reset();
    sentry.capture.mockReset();
    forgetDeadSaleCouponsForTests();
  });

  afterAll(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
    await releaseLock();
    const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
    const client = globalForDb._sql;
    globalForDb._sql = undefined;
    await client?.end();
  });

  it("Review Focus 4: a poisoned cache entry says Pro is ON while the row is OFF; checkout reads the row, so no discount and the code box stays", async () => {
    await put("pro", row({ on: false }));
    fakeDiscountCache.seed(cacheKey(), { stream_credit_packs: null, event_pass: null, pro: row({ on: true }) });

    // PREMISE: the cached read really is poisoned (this is what a page would render from), so the assertions below prove something.
    expect((await activeDiscounts()).pro).toMatchObject({ couponId: "co_live" });

    // The fresh read goes to the database and touches the cache neither way (no get, no set, no del).
    fakeDiscountCache.log.length = 0;
    expect((await readDiscountsFresh()).pro).toMatchObject({ on: false });
    expect(fakeDiscountCache.log, "a fresh read neither reads nor writes the cache").toEqual([]);
    expect(fakeDiscountCache.has(cacheKey()), "and leaves the poisoned entry where it was").toBe(true);

    expect(await saleCouponId("pro")).toBeNull();
    const off = buildEmbeddedCheckoutParams({ ...checkoutBase, discountCouponId: await saleCouponId("pro") });
    expect("discounts" in off).toBe(false);
    expect(off.allow_promotion_codes).toBe(true);

    // The positive pair: the same product with its row ON hands back the coupon, and the session carries it in place of the code box.
    await put("pro", row({ on: true }));
    expect(await saleCouponId("pro")).toBe("co_live");
    const on = buildEmbeddedCheckoutParams({ ...checkoutBase, discountCouponId: await saleCouponId("pro") });
    expect(on.discounts).toEqual([{ coupon: "co_live" }]);
    expect("allow_promotion_codes" in on).toBe(false);
  });

  it("a row with couponMissingAt reads as OFF to buyers and checkout (every product), while readDiscounts still returns it for the admin card", async () => {
    const markedAt = "2026-12-14T11:00:00.000Z";
    let checked = 0;
    for (const product of DISCOUNT_PRODUCTS) {
      await put(product, row({ couponMissingAt: markedAt }));
      fakeDiscountCache.reset();
      expect((await readDiscounts())[product], `${product}: the admin card still sees the marked row`).toMatchObject({ on: true, couponMissingAt: markedAt });
      expect((await activeDiscounts())[product], `${product}: cached read`).toBeNull();
      expect((await activeDiscounts({ fresh: true }))[product], `${product}: fresh read`).toBeNull();
      expect(await saleCouponId(product), `${product}: checkout`).toBeNull();

      // The positive pair: the same row without the marker is on sale.
      await put(product, row());
      fakeDiscountCache.reset();
      expect(await saleCouponId(product), `${product}: unmarked`).toBe("co_live");
      checked++;
    }
    expect(checked, "premise: every product was swept").toBe(DISCOUNT_PRODUCTS.length);
    expect(checked).toBe(3);
  });

  it("markSaleCouponMissing: the first call marks the row and says so, the second says no; a different coupon id marks nothing; the cache drops only after a true call", async () => {
    await put("pro", row({ couponId: "co_current", months: 3 }));
    const before = await raw("pro");

    // A stale id from an older sale must not mark the new sale: false, row byte-equal, cache entry untouched.
    fakeDiscountCache.seed(cacheKey(), { pro: row() });
    expect(await markSaleCouponMissing("pro", "co_older_sale")).toBe(false);
    expect(await raw("pro")).toEqual(before);
    expect(fakeDiscountCache.has(cacheKey()), "a false call drops nothing").toBe(true);

    // The call that names the stored coupon changes the row, and the cache entry is dropped after it.
    expect(await markSaleCouponMissing("pro", "co_current")).toBe(true);
    const marked = await raw("pro");
    expect(typeof marked?.couponMissingAt).toBe("string");
    expect(Number.isNaN(Date.parse(marked?.couponMissingAt as string)), "an ISO timestamp").toBe(false);
    const { couponMissingAt: _stamp, ...rest } = marked as Record<string, unknown>;
    expect(_stamp).toBeDefined();
    expect(rest, "nothing else on the row moved").toEqual(before);
    expect(fakeDiscountCache.has(cacheKey()), "a true call drops the cache entry").toBe(false);
    expect((await readDiscounts()).pro).toMatchObject({ couponId: "co_current", couponMissingAt: marked?.couponMissingAt });

    // The second call finds it already marked: false, the stamp does not move, and the refilled cache entry stays.
    fakeDiscountCache.seed(cacheKey(), { pro: row() });
    expect(await markSaleCouponMissing("pro", "co_current")).toBe(false);
    expect((await raw("pro"))?.couponMissingAt).toBe(marked?.couponMissingAt);
    expect(fakeDiscountCache.has(cacheKey())).toBe(true);
  });

  it("openWithSaleCoupon on a dead coupon alerts once per coupon id across instances: the second instance finds the row already marked", async () => {
    await put("pro", row({ couponId: "co_dead" }));
    const open = vi.fn(async (p: Params) => {
      if (p.discounts) throw noSuchCoupon("co_dead");
      return session("cs_retry");
    });
    const build = (c: string | null) => withSaleDiscount({ ui_mode: "embedded_page", mode: "subscription", allow_promotion_codes: true } as Params, c);

    // Instance one: the doomed request, the retry at the full price, the row is marked, one alert.
    expect((await openWithSaleCoupon("pro", "co_dead", build, open)).id).toBe("cs_retry");
    expect(open).toHaveBeenCalledTimes(2);
    expect(sentry.capture).toHaveBeenCalledTimes(1);
    expect((await raw("pro"))?.couponMissingAt).toBeDefined();

    // Instance two (a fresh process: it has not seen the coupon die, and read the sale before the mark): the same error, the same retry, no second alert.
    forgetDeadSaleCouponsForTests();
    expect((await openWithSaleCoupon("pro", "co_dead", build, open)).id).toBe("cs_retry");
    expect(open).toHaveBeenCalledTimes(4);
    expect(sentry.capture, "one alert per coupon id, however many instances saw it die").toHaveBeenCalledTimes(1);

    // And from now on the sale is no longer quoted: checkout reads the marked row as OFF.
    expect(await saleCouponId("pro")).toBeNull();
  });
});
