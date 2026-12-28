// GET /watch/<code>/stream: what the watch page shows now (`WatchedStream`): waiting, live, a replay, and whose match it is. The open page
// asks this on its own schedule (`watchPollMs`). As the quick match page's state does, the read of a running stream moves that stream
// along, and many people reading at once ask the video provider at most once a window. It spends the viewers' per-address limit.
import { baseUrl } from "@/lib/oauth";
import { publicPollRateLimit } from "@/server/usecases/public";
import { readWatchedStream } from "@/server/usecases/quick-match-watch";
import { defaultDeps } from "@/server/usecases/stream-sessions";
import { watchDoor } from "../watch-door";

export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return watchDoor(req, params, async (qm) => {
    await publicPollRateLimit(req);
    return { status: 200, body: await readWatchedStream(qm, () => defaultDeps(baseUrl(req))) };
  });
}
