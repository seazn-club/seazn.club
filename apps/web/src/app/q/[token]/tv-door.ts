// Hall TV court screens, plan Task 10 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md): the one door every guest "Show on a
// TV" route goes through (`/q/<token>/tv`, `/q/<token>/tv/<linkId>`, `.../regenerate`). It is a JSON door for the home's own script, never
// a form post (a screen's code is shown on the page, not redirected to), so:
//   1. a request the browser says is not from this site (`Sec-Fetch-Site` present and not `same-origin`) is a 403 before anything is
//      read or made: no CORS grant exists, so a cross-origin `fetch` is blocked anyway, and this closes the one request a page of
//      another site CAN send, a form post. (A request with no such header, a non-browser client, passes: it holds the token itself.)
//   2. the home token (`resolveQuickMatchToken`: trimmed as the home trims it; an unknown, changed, malformed or EXPIRED one answers
//      null) is the only credential. Null is one dead answer, a 404 that never says which, and nothing is read or written for it.
//   3. `run` does the usecase's work and answers a status and a JSON body (or none).
// Every answer is `private, no-store` with `Pragma: no-cache`: the ones that can carry a screen's code, a stream code or a signed address,
// and a refusal thrown on the way (the dead token's 404, a body's 400, a rate limit's 429) too, since a door may be a GET a cache would keep.
//
// The quick match streaming doors (`/q/<token>/stream` and under it) go through it too.
import { NextResponse } from "next/server";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { resolveQuickMatchToken } from "@/server/usecases/quick-match-home";
import type { QuickMatchRow } from "@/server/usecases/quick-match-row";

export const NO_STORE = { "Cache-Control": "private, no-store", Pragma: "no-cache" } as const;

/** What a door answers: a status and a JSON body, or no body at all. */
export type TvAnswer = { status: number; body?: unknown };

export function tvDoor<P extends { token: string }>(
  req: Request,
  params: Promise<P>,
  run: (qm: QuickMatchRow, p: P) => Promise<TvAnswer>,
): Promise<Response> {
  return handler(async () => {
    const site = req.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return new NextResponse(null, { status: 403, headers: NO_STORE });
    const p = await params;
    const qm = await resolveQuickMatchToken(p.token.trim());
    if (!qm) throw new HttpError(404, "quick match not found");
    const { status, body } = await run(qm, p);
    return body === undefined
      ? new NextResponse(null, { status, headers: NO_STORE })
      : NextResponse.json({ ok: true, data: body }, { status, headers: NO_STORE });
  }).then((res) => {
    for (const [name, value] of Object.entries(NO_STORE)) res.headers.set(name, value);
    return res;
  });
}
