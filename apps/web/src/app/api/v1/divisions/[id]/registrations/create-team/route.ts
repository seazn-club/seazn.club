import { v1, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { CreateTeamFromPool } from "@/server/api-v1/schemas";
import { createTeamFromPool } from "@/server/usecases/registration-assign";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Organiser action: form a new confirmed team entry in division `id` out of
 * selected pooled solo sign-ups.
 */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "division", id, "write");
    const input = await parseBody(req, CreateTeamFromPool);
    return createTeamFromPool(auth, id, input);
  });
}
