import { assertUuid } from "@/server/api-v1/auth";
import { parseBody, v1 } from "@/server/api-v1/http";
import { LadderResultConfirm } from "@/server/api-v1/schemas";
import { requireThemselves } from "@/server/api-v1/themselves";
import { confirmResult } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ fixtureId: string }> };

/** The other side confirms the reported result, and it is the match's (RB7-D10). The body is the score they were shown. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const userId = await requireThemselves();
    const { fixtureId } = await params;
    assertUuid(fixtureId, "challenge");
    return confirmResult(userId, fixtureId, (await parseBody(req, LadderResultConfirm)).score);
  });
}
