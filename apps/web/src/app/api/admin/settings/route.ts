import { requireSuperadmin, logStaffAction } from "@/lib/admin";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { platformFeeDefault, setPlatformFeeDefault } from "@/lib/platform-settings";
import { DISCOUNT_PRODUCTS } from "@/lib/discount-products";
import { readDiscounts, setDiscount } from "@/lib/discount-settings";
import { z } from "zod";

/** GET /api/admin/settings — platform-wide knobs (superadmin): the fee default and the three sale switches. */
export async function GET() {
  return handler(async () => {
    await requireSuperadmin();
    return { platform_fee_percent: await platformFeeDefault(), discounts: await readDiscounts() };
  });
}

// One body, two arms, each strict: a fee write OR one discount change, never both and never a stray key. The percent
// and the months are only typed here (numbers); their bands, whether an `on: false` needs a percent, and that months are
// Pro's alone, are `setDiscount`'s to decide.
const feeArm = z.object({
  platform_fee_percent: z.number().min(0).max(100),
}).strict();

const discountArm = z.object({
  discount: z.object({
    product: z.enum(DISCOUNT_PRODUCTS),
    on: z.boolean(),
    percent: z.number().optional(),
    months: z.number().optional(),
  }).strict(),
}).strict();

const putSchema = z.union([feeArm, discountArm]);

/**
 * PUT /api/admin/settings (superadmin) — either update the platform fee default (`{ platform_fee_percent }`) or switch a
 * product's sale (`{ discount: { product, on, percent?, months? } }`, months for Pro only). A body that names `discount` and does not fit the second
 * arm is a 422; every other bad body keeps the 400 the fee arm always answered.
 */
export async function PUT(req: Request) {
  return handler(async () => {
    const staff = await requireSuperadmin();
    const body: unknown = await req.json();
    const parsed = putSchema.safeParse(body);
    if (!parsed.success) {
      if (typeof body === "object" && body !== null && "discount" in body) {
        throw new HttpError(422, "Invalid discount change: send { discount: { product, on, percent?, months? } } on its own");
      }
      throw parsed.error;
    }

    if ("platform_fee_percent" in parsed.data) {
      const { platform_fee_percent } = parsed.data;
      await setPlatformFeeDefault(platform_fee_percent, staff.id);
      await logStaffAction(staff.id, "platform_fee_default_set", "platform", "platform_fee_percent", {
        platform_fee_percent,
      });
      return { platform_fee_percent: await platformFeeDefault() };
    }

    const { product, on, percent, months } = parsed.data.discount;
    // `setDiscount` writes the `discount_set` staff-log row itself, on the same transaction as the change: a Stripe
    // refusal or a failed log write leaves neither the setting nor a log row, and an off on an already-off product (a
    // change that wrote nothing) logs nothing.
    await setDiscount({ product, on, percent, months, actorId: staff.id });
    return { discounts: await readDiscounts() };
  });
}
