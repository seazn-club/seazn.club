// POST /q/<token>/stream/<fixtureId>/start: Go live (quick match streaming, Task 2). 201 `{ sessionId }`; a refusal is a 409 whose `code`
// the page words (quick-match-stream.ts `TOLD`, else `stream_unavailable`). Rate limited per quick match, inside the usecase.
import { baseUrl } from "@/lib/oauth";
import { startGuestStream } from "@/server/usecases/quick-match-stream";
import { defaultDeps } from "@/server/usecases/stream-sessions";
import { tvDoor } from "../../../tv-door";

export async function POST(req: Request, { params }: { params: Promise<{ token: string; fixtureId: string }> }) {
  return tvDoor(req, params, async (qm, p) => ({ status: 201, body: await startGuestStream(qm, p.fixtureId, () => defaultDeps(baseUrl(req))) }));
}
