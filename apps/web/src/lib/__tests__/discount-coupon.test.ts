// The bare Stripe coupon the sale switch mints (discount switch, Task 1). Stripe is a fake: nothing here reaches the network.
import { beforeEach, describe, expect, it, vi } from "vitest";
import stripePlans from "@/config/stripe-plans.json";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { PASS_KEYS as PASS_RUNGS_SOLD } from "@/lib/currency";
import { SEAZN_ENV_KEY, seaznEnvName } from "@/lib/stripe-env";
import { DISCOUNT_PRODUCTS, DISCOUNT_PRODUCT_LABEL, type DiscountProduct } from "@/lib/discount-products";
import { fakeDiscountStripe, fakeProductFor } from "@/lib/__tests__/_discount-test-kit";

vi.mock("@/lib/stripe", async () => {
  const { fakeDiscountStripe: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { getStripe: () => fake.stripe };
});

import { createDiscountCoupon, discountCouponParams, discountLookupKeys } from "@/lib/discount-coupon";

// The declarations the lookup keys must come from, read here from the catalogue files rather than typed in.
const PRO = stripePlans.plans.find((p) => p.key === "pro")!;
const PASS = stripePlans.passes.find((p) => p.key === "event_pass")!;
const PACK_KEYS = STREAM_CREDIT_PACKS.map((p) => p.lookupKey);
const PRO_KEYS = [PRO.prices.monthly.lookup_key, PRO.prices.annual.lookup_key];
const PASS_KEYS = [PASS.price.lookup_key];
const ALL_KEYS = [...PACK_KEYS, ...PRO_KEYS, ...PASS_KEYS];

beforeEach(() => {
  fakeDiscountStripe.reset(ALL_KEYS);
});

describe("discountCouponParams", () => {
  it("an Event Pass coupon is one-use, scoped to the pass product, tagged with the product and the environment", () => {
    expect(discountCouponParams("event_pass", 50, ["prod_pass"], 1)).toEqual({
      percent_off: 50,
      duration: "once",
      applies_to: { products: ["prod_pass"] },
      name: "Seazn sale 50%: Event Pass",
      metadata: { seazn_discount: "event_pass", [SEAZN_ENV_KEY]: seaznEnvName() },
    });
  });

  it("Pro repeats for the months it is given; the packs and the pass are once, whatever the months", () => {
    expect(discountCouponParams("pro", 50, ["prod_pro"], 1)).toMatchObject({ duration: "repeating", duration_in_months: 1 });
    expect(discountCouponParams("pro", 35, ["prod_pro"], 3)).toMatchObject({ duration: "repeating", duration_in_months: 3 });
    for (const product of ["stream_credit_packs", "event_pass"] as const) {
      const params = discountCouponParams(product, 50, ["prod_x"], 1);
      expect(params.duration, product).toBe("once");
      expect("duration_in_months" in params, `${product} carries no month count`).toBe(false);
    }
  });

  it("names the sale after the percent and the product label, for every product", () => {
    expect(DISCOUNT_PRODUCTS).toHaveLength(3);
    for (const product of DISCOUNT_PRODUCTS) {
      const params = discountCouponParams(product, 35, ["prod_x"], 1);
      expect(params.name).toBe(`Seazn sale 35%: ${DISCOUNT_PRODUCT_LABEL[product]}`);
      expect(params.percent_off).toBe(35);
      expect(params.metadata).toMatchObject({ seazn_discount: product });
      // A discount with no promotion code cannot be redeemed by a buyer; the shape here has no `code` to carry one.
      expect(params).not.toHaveProperty("code");
    }
  });
});

describe("discountLookupKeys", () => {
  it("reads each product's prices from the catalogue declarations", () => {
    expect(PACK_KEYS).toHaveLength(3);
    expect(PRO_KEYS).toHaveLength(2);
    expect(discountLookupKeys("stream_credit_packs")).toEqual(PACK_KEYS);
    expect(discountLookupKeys("pro")).toEqual(PRO_KEYS);
    expect(discountLookupKeys("event_pass")).toEqual(PASS_KEYS);
  });

  // Task 3c: every Event Pass surface quotes the sale at the ladder's floor and the pass checkout applies THIS coupon, so a rung the ladder can
  // sell that the coupon does not cover would show a sale the buyer is not given. Read from the sold-rung list, not typed here.
  it("covers every Event Pass rung the ladder sells, so a shown sale price is a charged one", () => {
    const covered = new Set(discountLookupKeys("event_pass"));
    let checked = 0;
    for (const rung of PASS_RUNGS_SOLD) {
      const declared = stripePlans.passes.find((p) => p.key === rung);
      expect(declared, `${rung}: a sold rung has a declaration in stripe-plans.json`).toBeDefined();
      expect(covered.has(declared!.price.lookup_key), `${rung}: ${declared!.price.lookup_key} is a price the sale coupon covers`).toBe(true);
      checked++;
    }
    expect(checked, "anti-vacuity: the sold-rung list is read, not empty").toBeGreaterThan(0);
  });

  it("never lists an AI credit pack price", () => {
    const aiKeys = (stripePlans.packs ?? []).map((p) => p.price.lookup_key);
    expect(aiKeys).toHaveLength(4);
    for (const product of DISCOUNT_PRODUCTS) {
      for (const k of discountLookupKeys(product)) expect(aiKeys.includes(k), `${product} lists ${k}`).toBe(false);
    }
  });
});

describe("createDiscountCoupon", () => {
  it("asks Stripe for exactly the product's prices and returns the coupon id", async () => {
    const id = await createDiscountCoupon("stream_credit_packs", 40);
    expect(id).toBe("co_fake_1");
    expect(fakeDiscountStripe.list).toHaveBeenCalledTimes(1);
    expect(fakeDiscountStripe.list.mock.calls[0][0].lookup_keys).toEqual(PACK_KEYS);
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(1);
  });

  it("scopes the coupon to the product ids and de-duplicates a product two prices share", async () => {
    // Two of the three packs sit on one Stripe product; the third on its own.
    fakeDiscountStripe.products.set(PACK_KEYS[0], "prod_shared");
    fakeDiscountStripe.products.set(PACK_KEYS[1], "prod_shared");
    fakeDiscountStripe.products.set(PACK_KEYS[2], "prod_other");
    await createDiscountCoupon("stream_credit_packs", 40);
    const [params] = fakeDiscountStripe.createParams();
    expect((params.applies_to as { products: string[] }).products.sort()).toEqual(["prod_other", "prod_shared"]);
    expect(params).toMatchObject({ percent_off: 40, duration: "once" });
  });

  it("Pro's monthly and annual prices resolve to the one product they share, listed once", async () => {
    await createDiscountCoupon("pro", 25);
    const [params] = fakeDiscountStripe.createParams();
    expect(params.applies_to).toEqual({ products: [fakeProductFor(PRO_KEYS[0])] });
    expect(params).toMatchObject({ duration: "repeating", duration_in_months: 1, percent_off: 25 });
  });

  it("Pro's coupon repeats for the months it is minted with, one month when none is given", async () => {
    await createDiscountCoupon("pro", 35, 3);
    await createDiscountCoupon("pro", 35);
    const [three, dflt] = fakeDiscountStripe.createParams();
    expect(three).toMatchObject({ duration: "repeating", duration_in_months: 3, percent_off: 35 });
    expect(dflt).toMatchObject({ duration: "repeating", duration_in_months: 1 });
  });

  it("mints one coupon per call, each with its own id and no update or delete of an earlier one", async () => {
    const first = await createDiscountCoupon("event_pass", 50);
    const second = await createDiscountCoupon("event_pass", 40);
    expect(second).not.toBe(first);
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(2);
    expect(fakeDiscountStripe.update).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.del).not.toHaveBeenCalled();
  });

  it("refuses, naming the missing lookup key, when Stripe has no price for one of the product's keys", async () => {
    // The guard: an empty or short `applies_to.products` would ship a coupon that discounts MORE than the product.
    let checked = 0;
    for (const product of DISCOUNT_PRODUCTS) {
      const keys = discountLookupKeys(product);
      expect(keys.length).toBeGreaterThan(0);
      for (const missing of keys) {
        checked += 1;
        fakeDiscountStripe.reset(ALL_KEYS);
        fakeDiscountStripe.products.delete(missing);
        await expect(createDiscountCoupon(product, 50), `${product} without ${missing}`).rejects.toMatchObject({
          status: 502,
          message: expect.stringContaining(missing),
        });
        expect(fakeDiscountStripe.create, `${product} without ${missing}: no coupon may be created`).not.toHaveBeenCalled();
      }
    }
    // Anti-vacuity: one case per price the three products declare, 3 packs + Pro's monthly and annual + the pass.
    expect(checked).toBe(6);
  });

  it("refuses, and creates nothing, when Stripe has no price at all (the empty product list)", async () => {
    fakeDiscountStripe.reset([]);
    for (const product of DISCOUNT_PRODUCTS as readonly DiscountProduct[]) {
      await expect(createDiscountCoupon(product, 50)).rejects.toMatchObject({ status: 502 });
    }
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
  });

  it("turns a Stripe failure on either call into a 502 rather than leaking the SDK error", async () => {
    fakeDiscountStripe.failList = new Error("stripe is down");
    await expect(createDiscountCoupon("pro", 50)).rejects.toMatchObject({ status: 502 });
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();

    fakeDiscountStripe.reset(ALL_KEYS);
    fakeDiscountStripe.failCreate = new Error("coupon rejected");
    await expect(createDiscountCoupon("pro", 50)).rejects.toMatchObject({ status: 502 });
  });

  it("refuses a percent outside the band before any Stripe call", async () => {
    for (const bad of [4, 91, 0, 100, 49.5]) {
      await expect(createDiscountCoupon("event_pass", bad), `percent ${bad}`).rejects.toMatchObject({ status: 422 });
    }
    expect(fakeDiscountStripe.list).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
  });
});
