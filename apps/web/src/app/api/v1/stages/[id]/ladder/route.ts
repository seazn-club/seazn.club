import { v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { organiserLadder } from "@/server/usecases/ladder";

type Ctx = { params: Promise<{ id: string }> };

/** The ladder as its organiser works on it: rungs, who may challenge whom and why not, open challenges, who has left, the settings. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "read");
    return organiserLadder(auth, id);
  });
}
