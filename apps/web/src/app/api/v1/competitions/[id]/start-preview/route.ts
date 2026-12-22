import { v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { previewCompetitionStart } from "@/server/usecases/competition-start";

type Ctx = { params: Promise<{ id: string }> };

/** GET /competitions/{id}/start-preview — what POST /competitions/{id}/start would do now: every division ready, blocked
 *  (with the refusal its own /start would answer) or already started. Writes nothing: each division's Start is rehearsed
 *  on a transaction that is rolled back (`rehearseStartDivision`).
 *
 *  Write permission, like the start it previews: the rehearsal takes the same division locks and runs the same writes
 *  before rolling them back, so it is not a reader's door. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "competition", id, "write");
    return previewCompetitionStart(auth, id);
  });
}
