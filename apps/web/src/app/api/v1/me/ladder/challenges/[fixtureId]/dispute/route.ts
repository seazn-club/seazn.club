import { assertUuid } from "@/server/api-v1/auth";
import { parseBody, v1 } from "@/server/api-v1/http";
import { LadderDispute } from "@/server/api-v1/schemas";
import { requireThemselves } from "@/server/api-v1/themselves";
import { disputeResult } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ fixtureId: string }> };

/** The other side says the reported result is wrong, with a note if they like: the organiser decides it (RB7-D11). The body names the score they were
 *  shown. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const userId = await requireThemselves();
    const { fixtureId } = await params;
    assertUuid(fixtureId, "challenge");
    const { score, note } = await parseBody(req, LadderDispute);
    return disputeResult(userId, fixtureId, score, note || null);
  });
}
