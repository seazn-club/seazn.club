import { requireSuperadmin } from "@/lib/admin";
import { handler } from "@/lib/http";
import { staffSetExtraOrgPlaces } from "@/server/usecases/extra-orgs";
import { z } from "zod";

const schema = z
  .object({
    /** The number of extra organisation places the bill should hold; the usecase bounds it (0..MAX_EXTRA_ORGS, 422). */
    count: z.number().int(),
    /** Why: lands in the audit row and the org's Adjustments log. */
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

/**
 * Staff sets the extra organisation places on the billing group this org bills through. Superadmin: it can charge the payer's card. Authorised BEFORE the body is read, so a caller who may
 * not use it learns nothing about the body. The usecase refuses what it must (404 no org, 409 not live / no rider, 422 count, 423
 * floor, 409 card_declined) and answers what it did.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handler(async () => {
    const { id } = await params;
    const staff = await requireSuperadmin();
    const { count, reason } = schema.parse(await req.json());
    return staffSetExtraOrgPlaces({ staffUserId: staff.id, orgId: id, count, reason });
  });
}
