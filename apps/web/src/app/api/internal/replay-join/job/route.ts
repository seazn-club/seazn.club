import { sql } from "@/lib/db";
import { handler } from "@/lib/http";
import { SEAZN_REPLAY_CALL_TIMEOUT_MS } from "@/server/relay/config";
import { relayDrivers } from "@/server/relay/drivers";
import { replayJoinJob } from "@/server/usecases/replay-join-job";
import { isCurrentJoinKey } from "@/server/usecases/seazn-replay-join";
import { processPlaybackTokenCache } from "@/server/video/cf-playback";
import { replayDriver } from "@/server/video/replay-driver";

export const dynamic = "force-dynamic";

/** GET /api/internal/replay-join/job — a replay join job trades its bearer token for its download links and upload ticket
 *  (Stage A Task 8, fix round 1, I4; usecases/replay-join-job.ts). Plain text, never cached; one 401 for every refusal. */
export async function GET(req: Request) {
  return handler(async () => {
    const body = await replayJoinJob(
      req.headers.get("authorization"),
      {
        ingest: relayDrivers().ingest, tokenCache: processPlaybackTokenCache(), replay: replayDriver(),
        isCurrentJob: (sid, jobKey) => isCurrentJoinKey(sql, sid, jobKey), timeoutMs: SEAZN_REPLAY_CALL_TIMEOUT_MS,
      },
      new Date(),
    );
    return new Response(body, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
  });
}
