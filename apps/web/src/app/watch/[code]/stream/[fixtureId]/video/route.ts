// GET /watch/<code>/stream/<fixtureId>/video: the live video or the replay, for the player on the watch page. The body is the one every
// video route answers (`PublicFixtureVideo`), signed addresses included. It spends the viewers' per-address limit.
import { publicPollRateLimit } from "@/server/usecases/public";
import { guestFixtureVideo } from "@/server/usecases/quick-match-stream";
import { watchDoor } from "../../../watch-door";

export async function GET(req: Request, { params }: { params: Promise<{ code: string; fixtureId: string }> }) {
  return watchDoor(req, params, async (qm, p) => {
    await publicPollRateLimit(req);
    return { status: 200, body: await guestFixtureVideo(qm, p.fixtureId, new Date()) };
  });
}
