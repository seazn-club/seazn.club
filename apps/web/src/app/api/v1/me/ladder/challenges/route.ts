import { parseBody, reply, v1 } from "@/server/api-v1/http";
import { MyLadderChallengeRequest } from "@/server/api-v1/schemas";
import { requireThemselves } from "@/server/api-v1/themselves";
import { challengeAsPlayer } from "@/server/usecases/ladder-selfserve";

/** A player challenges somebody above them (RB7-D7). Never a staff view of the account: it would be the player's word. */
export async function POST(req: Request) {
  return v1(async () => {
    const userId = await requireThemselves();
    return reply(201, await challengeAsPlayer(userId, await parseBody(req, MyLadderChallengeRequest)));
  });
}
