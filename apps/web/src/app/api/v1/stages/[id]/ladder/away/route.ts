import { parseBody, v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { LadderAway } from "@/server/api-v1/schemas";
import { setLadderAway } from "@/server/usecases/stages";

type Ctx = { params: Promise<{ id: string }> };

/** The organiser marks a player Away, which cancels their open challenges, or back (RB7-D19). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    return setLadderAway(auth, id, await parseBody(req, LadderAway));
  });
}
