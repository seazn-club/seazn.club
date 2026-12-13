// `GET /api/tv/{code}/view`: the poll behind every hall TV screen (hall TV court screens, Task 6a). PUBLIC, no login: the screen code
// is the only key. What it answers, how it is limited and why every answer is `no-store` is in `server/tv/view-endpoint.ts`; this
// file is the HTTP shell (the `/api/v1` envelope, the no-store header, the 429's Retry-After, and the screen's `?lang=`, the one input
// that is not the code: a slideshow's words are written into its data, so the poll asks in the language its page was drawn in) and
// nothing else.
import { v1 } from "@/server/api-v1/http";
import { tvViewAnswer } from "@/server/tv/view-endpoint";

type Ctx = { params: Promise<{ code: string }> };

export async function GET(req: Request, { params }: Ctx) {
  // The first `lang`, as the page reads it; whether it names a language the product ships is `server/tv/tv-locale.ts`'s to say.
  const lang = new URL(req.url).searchParams.get("lang") ?? undefined;
  const res = await v1(async () => tvViewAnswer(req, (await params).code, undefined, { lang }));
  // Set on EVERY answer, the 429 and a 500 included: a screen must never be handed an older answer, nor a cached refusal, by an edge.
  res.headers.set("Cache-Control", "no-store");
  return res;
}
