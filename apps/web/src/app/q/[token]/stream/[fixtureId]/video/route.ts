// GET /q/<token>/stream/<fixtureId>/video: the match's live or replay for the player (quick match streaming, Task 2), the body the public
// and the organiser's video routes answer (`PublicFixtureVideo`), signed addresses included. A quick match is private, so the public route
// has nothing for it. Every viewer's page polls this, so it spends the viewers' own per-address limit.
import { guestFixtureVideo } from "@/server/usecases/quick-match-stream";
import { publicPollRateLimit } from "@/server/usecases/public";
import { tvDoor } from "../../../tv-door";

export async function GET(req: Request, { params }: { params: Promise<{ token: string; fixtureId: string }> }) {
  return tvDoor(req, params, async (qm, p) => {
    await publicPollRateLimit(req);
    return { status: 200, body: await guestFixtureVideo(qm, p.fixtureId, new Date()) };
  });
}
