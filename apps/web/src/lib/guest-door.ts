// The one door every guest JSON route goes through: the ones a quick match's home token opens (`/q/<token>/tv`, `/q/<token>/stream` and
// under them, `app/q/[token]/tv-door.ts`) and the ones its watch code opens (`/watch/<code>/stream`, `app/watch/[code]/watch-door.ts`).
// Each is a door for its own page's script, never a form post, so:
//   1. a request the browser says is not from this site (`Sec-Fetch-Site` present and not `same-origin`) is a 403 before anything is
//      read or made: no CORS grant exists, so a cross-origin `fetch` is blocked anyway, and this closes the one request a page of
//      another site CAN send, a form post. (A request with no such header, a non-browser client, passes: it holds the secret itself.)
//   2. `open` turns the address into what it opens, and that is the only credential. Null is one dead answer, a 404 that never says why,
//      and nothing is read or written for it.
//   3. `run` does the usecase's work and answers a status and a JSON body (or none).
// Every answer is `private, no-store` with `Pragma: no-cache`: the ones that can carry a screen's code, a stream code or a signed address,
// and a refusal thrown on the way (the dead link's 404, a body's 400, a rate limit's 429) too, since a door may be a GET a cache would keep.
import { NextResponse } from "next/server";
import { HttpError } from "@/lib/errors";
import { handler } from "@/lib/http";

export const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" } as const;

/** What a door answers: a status and a JSON body, or no body at all. */
export type DoorAnswer = { status: number; body?: unknown };

export function guestDoor<P, Opened>(
  req: Request,
  params: Promise<P>,
  { open, dead, run }: {
    open: (p: P) => Promise<Opened | null>;
    dead: () => HttpError;
    run: (opened: Opened, p: P) => Promise<DoorAnswer>;
  },
): Promise<Response> {
  return handler(async () => {
    const site = req.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return new NextResponse(null, { status: 403, headers: NO_STORE });
    const p = await params;
    const opened = await open(p);
    if (opened === null) throw dead();
    const { status, body } = await run(opened, p);
    return body === undefined
      ? new NextResponse(null, { status, headers: NO_STORE })
      : NextResponse.json({ ok: true, data: body }, { status, headers: NO_STORE });
  }).then((res) => {
    for (const [name, value] of Object.entries(NO_STORE)) res.headers.set(name, value);
    return res;
  });
}
