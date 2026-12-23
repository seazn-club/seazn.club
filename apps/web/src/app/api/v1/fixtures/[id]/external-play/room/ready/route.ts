import { reply, v1 } from "@/server/api-v1/http";
import { RoomReady } from "@/server/api-v1/schemas";
import { matchRoomIdentity } from "@/server/api-v1/match-room-identity";
import { pressReady, reportReadyTimeUp } from "@/server/usecases/external-play/room-ready";

type Ctx = { params: Promise<{ id: string }> };

/** One player's own answer: it varies by the session cookie and can carry their camera token (the room route's reasoning). */
const PRIVATE = { "Cache-Control": "private, no-store" };

/** POST /api/v1/fixtures/{id}/external-play/room/ready - a drawn knockout match goes on with extra game `game_no`: the player is
 *  ready for it, or the time to say so is over. Answers what a seat claim answers. Every identity failure is the room's 404. */
export async function POST(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const body = RoomReady.parse(await req.json().catch(() => ({})));
    const who = await matchRoomIdentity(req, { viewer: true });
    const { snapshot, seat, create } =
      body.kind === "ready"
        ? await pressReady(who, id, { gameNo: body.game_no, heldParticipantId: body.heldParticipantId ?? undefined })
        : await reportReadyTimeUp(who, id, { gameNo: body.game_no });
    return reply(200, { snapshot, seat, create }, PRIVATE);
  });
}
