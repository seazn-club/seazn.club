import { assertUuid } from "@/server/api-v1/auth";
import { v1 } from "@/server/api-v1/http";
import { requireThemselves } from "@/server/api-v1/themselves";
import { acceptChallenge } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ fixtureId: string }> };

/** The player challenged accepts (RB7-D8). No body. */
export async function POST(_req: Request, { params }: Ctx) {
  return v1(async () => {
    const userId = await requireThemselves();
    const { fixtureId } = await params;
    assertUuid(fixtureId, "challenge");
    return acceptChallenge(userId, fixtureId);
  });
}
