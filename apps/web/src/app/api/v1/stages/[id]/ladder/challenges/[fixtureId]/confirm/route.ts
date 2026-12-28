import { assertUuid, requireResourceAuth } from "@/server/api-v1/auth";
import { parseBody, v1 } from "@/server/api-v1/http";
import { LadderResultConfirm } from "@/server/api-v1/schemas";
import { confirmResultAsOrganiser } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ id: string; fixtureId: string }> };

/** The organiser confirms the result a player reported, disputed or not (RB7-D11, D12). The body is the score they were shown. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id, fixtureId } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    assertUuid(fixtureId, "challenge");
    return confirmResultAsOrganiser(auth, id, fixtureId, (await parseBody(req, LadderResultConfirm)).score);
  });
}
