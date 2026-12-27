import { parseBody, v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { LadderPlace } from "@/server/api-v1/schemas";
import { placeOnLadder } from "@/server/usecases/stages";

type Ctx = { params: Promise<{ id: string }> };

/** The organiser puts a player on a rung, until they have a result there (RB7-D23, D25). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    return placeOnLadder(auth, id, await parseBody(req, LadderPlace));
  });
}
