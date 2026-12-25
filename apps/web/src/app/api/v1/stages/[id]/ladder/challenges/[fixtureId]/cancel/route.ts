import { v1 } from "@/server/api-v1/http";
import { assertUuid, requireResourceAuth } from "@/server/api-v1/auth";
import { cancelLadderChallenge } from "@/server/usecases/stages";

type Ctx = { params: Promise<{ id: string; fixtureId: string }> };

/** The organiser cancels a challenge that has no result yet (RB7-D12). No body. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, fixtureId } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    assertUuid(fixtureId, "challenge");
    return cancelLadderChallenge(auth, id, fixtureId);
  });
}
