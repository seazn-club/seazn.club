import { v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { listPoolCandidates } from "@/server/usecases/registration-assign";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Unplaced solo sign-ups in division `id` eligible to be grouped into an
 * organiser-formed team. Write auth (not read): feeds a mutating action and
 * exposes registrant statuses.
 */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "division", id, "write");
    return listPoolCandidates(auth, id);
  });
}
