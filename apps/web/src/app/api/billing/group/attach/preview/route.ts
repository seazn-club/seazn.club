import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { handler } from "@/lib/http";
import { previewAttachCharge, subscriptionIsOwnedBy } from "@/server/usecases/billing-groups";

const schema = z.object({ subscription_id: z.string().uuid() });

/**
 * POST /api/billing/group/attach/preview — the exact prorated amount attaching
 * one more org would bill, and WHEN (`timing`: `now` on a yearly bill, charged
 * at the click; `next_invoice` on a monthly one), or null for a free move
 * (non-live group, a trial, a slot already paid for, a paid extra place). The
 * panel and the create-org form state it before the click, so the price is an
 * exact figure with its timing, not "half your plan's rate".
 *
 * Payer-gated: previewing a charge reveals a group's live billing shape, which
 * belongs to whoever pays for it.
 */
export async function POST(req: Request) {
  return handler(async () => {
    const user = await requireUser();
    const { subscription_id } = schema.parse(await req.json());
    await subscriptionIsOwnedBy(subscription_id, user.id);
    return { preview: await previewAttachCharge(subscription_id) };
  });
}
