import { requireStaff } from "@/lib/admin";
import { handler, HttpError } from "@/lib/http";
import { HANDOVER_TIDY_ID_PREFIX, markHandoverTidyDone } from "@/server/usecases/billing-group-handover";

type Ctx = { params: Promise<{ id: string }> };

/** `handover_tidy:<uuid>`: the ledger id of a hand-over tidy-up (never a Stripe event id). */
const TIDY_ID = new RegExp(`^${HANDOVER_TIDY_ID_PREFIX}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`, "i");

/** POST /api/admin/billing-events/{id}/done - staff finished a PARKED hand-over tidy-up by hand in Stripe and mark it done: the row is
 *  stamped, leaves the console's list, and who and when go on the audit log (`markHandoverTidyDone`). A Stripe event is not this route's
 *  (its button is Process now), and neither is a tidy-up the sweep is still retrying or one already done. */
export async function POST(_req: Request, { params }: Ctx) {
  return handler(async () => {
    const staff = await requireStaff();
    // The id carries a colon, so the client sends it percent-encoded; a plain id decodes to itself.
    const id = decodeURIComponent((await params).id);
    if (!TIDY_ID.test(id)) throw new HttpError(400, "Not a hand-over tidy-up id");
    if (!(await markHandoverTidyDone(id, staff.id))) {
      throw new HttpError(404, "This tidy-up is not parked, or it is already done");
    }
    return { id };
  });
}
