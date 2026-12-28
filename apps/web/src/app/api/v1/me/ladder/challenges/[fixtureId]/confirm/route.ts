import { assertUuid } from "@/server/api-v1/auth";
import { v1 } from "@/server/api-v1/http";
import { requireThemselves } from "@/server/api-v1/themselves";
import { confirmResult } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ fixtureId: string }> };

/** The other side confirms the reported result, and it is the match's (RB7-D10). No body. */
export async function POST(_req: Request, { params }: Ctx) {
  return v1(async () => {
    const userId = await requireThemselves();
    const { fixtureId } = await params;
    assertUuid(fixtureId, "challenge");
    return confirmResult(userId, fixtureId);
  });
}
