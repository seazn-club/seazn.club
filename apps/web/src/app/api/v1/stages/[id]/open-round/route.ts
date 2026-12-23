import { v1, parseBody } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { InviteProgressQuery, OpenRoundInput } from "@/server/api-v1/schemas";
import { HttpError } from "@/lib/errors";
import { inviteProgress, openRound } from "@/server/usecases/external-play";

type Ctx = { params: Promise<{ id: string }> };

/** How far the round's invites have got: what Match Day shows while they go out. The open's own readers only: it names players and what
 *  became of their emails, so a viewer is refused as the open refuses one, and it is never an API-key route. */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    const { roundNo } = InviteProgressQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
    return inviteProgress(auth, { stageId: id, roundNo });
  });
}

/** D12 — the organiser opens one round of an online-play stage: stamps it and
 *  invites its players. Never an API-key route (key-scopes NEVER_KEY_ROUTES):
 *  the stamp names the user who opened it, and a `pay` (Online Chess credits
 *  "Pay and open") names the same user as the payer. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    const { roundNo, pay } = await parseBody(req, OpenRoundInput);
    // Defence in depth behind the never-key listing: no user, no stamp author.
    if (!auth.userId) throw new HttpError(403, "Opening a round needs a signed-in organiser", "OPEN_ROUND_FORBIDDEN");
    return openRound({ stageId: id, roundNo, actorUserId: auth.userId, ...(pay !== undefined ? { pay } : {}) });
  });
}
