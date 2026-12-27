// GET /q/<token>/stream?fixture=<id>: the quick match home's streaming card (quick match streaming, Task 2). Answers `GuestStream`: is
// streaming offered, how many free streams are left, the one running, the phone of the match named (of the streaming match when none is),
// and the match to play. The page polls it, and that poll moves the running stream along. Everyone watching polls it, so it spends the
// viewers' per-address limit, as the video does: 300 a minute, and one open page asks for 14 (12 states, 2 videos), so twenty people behind
// one address fit. The order of the checks is `tvDoor`'s.
import { baseUrl } from "@/lib/oauth";
import { publicPollRateLimit } from "@/server/usecases/public";
import { readGuestStream } from "@/server/usecases/quick-match-stream";
import { defaultDeps } from "@/server/usecases/stream-sessions";
import { tvDoor } from "../tv-door";

export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  return tvDoor(req, params, async (qm) => {
    await publicPollRateLimit(req);
    const fixtureId = new URL(req.url).searchParams.get("fixture") || null;
    return { status: 200, body: await readGuestStream(qm, fixtureId, () => defaultDeps(baseUrl(req))) };
  });
}
