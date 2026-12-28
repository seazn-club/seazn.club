import { assertUuid, requireResourceAuth } from "@/server/api-v1/auth";
import { v1 } from "@/server/api-v1/http";
import { acceptChallengeAsOrganiser } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ id: string; fixtureId: string }> };

/** The organiser accepts a challenge for the player challenged (RB7-D12). No body. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, fixtureId } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    assertUuid(fixtureId, "challenge");
    return acceptChallengeAsOrganiser(auth, id, fixtureId);
  });
}
