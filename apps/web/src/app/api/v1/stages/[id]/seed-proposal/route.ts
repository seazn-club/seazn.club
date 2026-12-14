import { v1, reply, parseOptionalBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { ComputeSeedProposal } from "@/server/api-v1/schemas";
import { computeSeedProposal } from "@/server/usecases/stages";

type Ctx = { params: Promise<{ id: string }> };

/** Compute (or recompute) a DRAFT seed proposal for a `progression.timing: "setup"`-declared
 *  stage (D4a design doc — propose + confirm, never fully automatic). Optional body `{ keep_same_slate }`. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    const body = await parseOptionalBody(req, ComputeSeedProposal);
    return reply(201, await computeSeedProposal(auth, id, { refreshSameSlate: body.keep_same_slate === true }));
  });
}
