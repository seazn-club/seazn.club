import { z } from "zod";
import { requireSuperadmin } from "@/lib/admin";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { requestOrgId } from "@/server/usecases/billing-manage";
import { staffSetExtraOrgPlaces } from "@/server/usecases/extra-orgs";

// Shape only. The numeric bound lives in the usecase (MAX_EXTRA_ORGS) and is NOT
// restated here: two copies of the edge could disagree, and a Zod failure would
// answer with a different status from the usecase's own refusal. The reason is
// the /admin route's (`/api/admin/orgs/[id]/extra-org-places`): it lands in the
// audit row and the org's Adjustments log.
const schema = z
  .object({
    count: z.number(),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

/**
 * POST /api/billing/extra-orgs — set the extra organisation places (+1
 * orgs.max_owned each, GROUP-WIDE) on the bill the ACTIVE organisation bills
 * through. `count` is the TOTAL the bill should hold, not a delta; 0 removes them.
 *
 * STAFF ONLY: extra
 * organisation places are arranged by our team, so the customer's self-serve
 * purchase is gone. A superadmin's change, with a reason, through the same
 * usecase as /admin (`staffSetExtraOrgPlaces`: its audit row, the payer's
 * email, the paid mark). Every other caller — the bill's own payer included —
 * is refused 401 (`handler` maps requireSuperadmin's AuthError to 401) BEFORE
 * the body is read and before any Stripe call.
 *
 * WHICH organisation: the one the request names (`x-seazn-org`), else the
 * `seazn_org` cookie's (`requestOrgId`, v17 gap #334) — 400 when neither names
 * a known one, and 400 means that and nothing else here. A body this route
 * cannot take is 422, never 400. The usecase refuses what it must (404 no org,
 * 409 not live / no rider / card declined, 422 count, 423 floor).
 */
export async function POST(req: Request) {
  return handler(async () => {
    const staff = await requireSuperadmin();
    let body: z.infer<typeof schema>;
    try {
      body = schema.parse(await req.json());
    } catch {
      // ANY failure in this block is a malformed request body: `schema.parse`
      // throws ZodError for a wrong-typed, missing or unknown field, and
      // `req.json()` throws SyntaxError for a truncated or non-JSON body.
      // Catching everything is safe because this block does nothing but parse
      // input. 422 rather than `handler`'s 400 for a ZodError, because on this
      // endpoint 400 is reserved for "reselect an organisation".
      throw new HttpError(422, "The body must be { count: number, reason: string (3-500 characters) }.");
    }
    const orgId = await requestOrgId();
    return staffSetExtraOrgPlaces({ staffUserId: staff.id, orgId, count: body.count, reason: body.reason });
  });
}
