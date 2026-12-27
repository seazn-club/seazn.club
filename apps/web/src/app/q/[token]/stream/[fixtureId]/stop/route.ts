// POST /q/<token>/stream/<fixtureId>/stop `{ sessionId }`: end the match's stream (quick match streaming, Task 2). It names the stream the
// page was showing, so a Stop that arrives late never ends the next one. 204, and 204 again for one already ended.
// The limit is Stop's own and is spent inside the usecase, on a running stream of this match only.
import { z } from "zod";
import { HttpError } from "@/lib/errors";
import { baseUrl } from "@/lib/oauth";
import { stopGuestStream } from "@/server/usecases/quick-match-stream";
import { defaultDeps } from "@/server/usecases/stream-sessions";
import { tvDoor } from "../../../tv-door";

const Body = z.strictObject({ sessionId: z.uuid() });

export async function POST(req: Request, { params }: { params: Promise<{ token: string; fixtureId: string }> }) {
  return tvDoor(req, params, async (qm, p) => {
    const { sessionId } = Body.parse(await req.json().catch(() => {
      throw new HttpError(400, "the body must be JSON");
    }));
    await stopGuestStream(qm, p.fixtureId, sessionId, () => defaultDeps(baseUrl(req)));
    return { status: 204 };
  });
}
