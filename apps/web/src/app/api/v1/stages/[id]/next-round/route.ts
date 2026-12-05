import { v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { drawNextMexicanoRound } from "@/server/usecases/stages";

type Ctx = { params: Promise<{ id: string }> };

/** W7a Task 10 (RB7-M5..M7): the mexicano "Draw next round" door - round N + 1, once every court of round N is terminal. No body.
 *  409 MEXICANO_ROUND_OPEN `{stage_id, round, courts}` while a court is still open (a second press for the same round included); 422
 *  STAGE_NOT_MEXICANO on any other stage; 422 STAGE_NOT_READY (`mexicano_not_drawn` before round 1, `americano_too_few_players` `{players}`,
 *  `americano_no_courts`). */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    return drawNextMexicanoRound(auth, id);
  });
}
