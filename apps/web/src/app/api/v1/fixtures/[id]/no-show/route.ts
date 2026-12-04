import { v1, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { NoShowRequest } from "@/server/api-v1/schemas";
import { recordAmericanoNoShow } from "@/server/usecases/americano-off-script";

type Ctx = { params: Promise<{ id: string }> };

/** W7a app PR A T7 (RB7-O13, O1): record the persons absent from an americano or mexicano match - their absence rows replace the
 *  match's set and the match is forfeited as a walkover by the pair holding them (by both pairs when both hold one), in one
 *  transaction. The fixture's write door (the organiser's: an owner or admin, or a `manage`-scoped key). Refusals: 400 (an empty list,
 *  a person named twice, more than four), 422 NO_SHOW_NOT_AMERICANO, 409 NO_SHOW_ALREADY_SETTLED, 409 NO_SHOW_WITHDRAWAL_RUNNING, 422
 *  NO_SHOW_PERSON_NOT_SEATED, and the engine's own refusal of the walkover (usecases/americano-off-script.ts). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "fixture", id, "write");
    const body = await parseBody(req, NoShowRequest);
    return recordAmericanoNoShow(auth, id, body.absent);
  });
}
