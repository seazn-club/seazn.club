import { requireStaff } from "@/lib/admin";
import { HttpError } from "@/lib/errors";
import { homePromoSchema, saveHomePromo } from "@/lib/home-promo-settings";
import { handler } from "@/lib/http";

/**
 * PUT /api/admin/settings/home-promo — store the home page promotion. Any staff member: unlike the fee and the sale switches next door
 * (superadmin only), it changes no price.
 */
export async function PUT(req: Request) {
  return handler(async () => {
    const staff = await requireStaff();
    const parsed = homePromoSchema.safeParse(await req.json());
    if (!parsed.success) throw new HttpError(422, parsed.error.issues[0]!.message);
    await saveHomePromo(parsed.data, staff.id);
    return { home_promo: parsed.data };
  });
}
