// `GET /api/tv/{code}/view`: the poll behind every hall TV screen (hall TV court screens, Task 6a). PUBLIC, no login: the screen code
// is the only key. What it answers, how it is limited and why every answer is `no-store` is in `server/tv/view-endpoint.ts`; this
// file is the HTTP shell (the `/api/v1` envelope, the no-store header, the 429's Retry-After) and nothing else.
import { v1 } from "@/server/api-v1/http";
import { tvViewAnswer } from "@/server/tv/view-endpoint";

type Ctx = { params: Promise<{ code: string }> };

export async function GET(req: Request, { params }: Ctx) {
  const res = await v1(async () => tvViewAnswer(req, (await params).code));
  // Set on EVERY answer, the 429 and a 500 included: a screen must never be handed an older answer, nor a cached refusal, by an edge.
  res.headers.set("Cache-Control", "no-store");
  return res;
}
