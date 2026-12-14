// The last guard in `createDiscountCoupon`: a product that resolves to NO Stripe product must never reach
// `coupons.create`, because a coupon with an empty `applies_to.products` discounts everything. Every real product
// declares at least one price, so the empty case is reached here by emptying the match-credit pack table.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDiscountStripe } from "@/lib/__tests__/_discount-test-kit";

vi.mock("@/lib/stripe", async () => {
  const { fakeDiscountStripe: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { getStripe: () => fake.stripe };
});
vi.mock("@/lib/stream-credit-packs", () => ({ STREAM_CREDIT_PACKS: [] }));

import { createDiscountCoupon, discountLookupKeys } from "@/lib/discount-coupon";

beforeEach(() => {
  // Stripe has plenty of prices; the product just names none of them.
  fakeDiscountStripe.reset(["seazn_pro_monthly", "seazn_pro_annual", "seazn_event_pass", "seazn_stream_pack_1"]);
});

describe("createDiscountCoupon with a product that declares no prices", () => {
  it("is refused with a 502 and no coupon is created", async () => {
    expect(discountLookupKeys("stream_credit_packs")).toEqual([]);
    await expect(createDiscountCoupon("stream_credit_packs", 50)).rejects.toMatchObject({ status: 502 });
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
  });

  it("leaves the other products working, so the refusal above is the guard and not a broken harness", async () => {
    expect(await createDiscountCoupon("event_pass", 50)).toBe("co_fake_1");
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(1);
  });
});
