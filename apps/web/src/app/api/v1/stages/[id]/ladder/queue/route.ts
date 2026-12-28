import { requireResourceAuth } from "@/server/api-v1/auth";
import { v1 } from "@/server/api-v1/http";
import { ladderQueue } from "@/server/usecases/ladder-selfserve";

type Ctx = { params: Promise<{ id: string }> };

/** What the ladder waits on its organiser for: disputed results, and accepted matches not played in time (RB7-D11, D17). */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    return ladderQueue(await requireResourceAuth(req, "stage", id, "read"), id);
  });
}
