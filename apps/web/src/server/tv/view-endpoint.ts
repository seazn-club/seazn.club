import "server-only";
// The answer to a hall TV screen's poll (`GET /api/tv/{code}/view`, hall TV court screens plan Task 6a; spec §5.4, §5.6, §6b, §6c).
//
// WHO CALLS IT. Every `/tv/{code}` screen: on a push nudge (orgs with `realtime`), on its poll (a screen without push: every 5 s while
// a match is live, every 10 s otherwise), at its venue's local midnight, and on a reconnect. No login: the code is the only key, and it is a LOOKUP key, not a credential, except that a court
// whose switch is on hands the caller a live scoring link, so this is a door worth limiting (below) and one that must say the same
// thing about everything that opens nothing.
//
// WHAT IT ANSWERS. `{ view, scoring, serverTime }`:
//  - `view` is `getCourtView` / `getWallView` for the code;
//  - `scoring` is `{ fixtureId, path }` for a COURT link whose view offers a match to score (`view.scoringQr.fixtureId`, which is
//    set only while the link's switch is on): the PATH of the live scoring link for that fixture (`getScoringQrUrl`, Task 3, which
//    re-checks everything under its own locks) next to the fixture id it was minted for, so a screen can never pair a path with a
//    different match than the one it is drawing. A fresh answer per poll is how the QR follows the court to its next match. Null
//    for a wall (it has no scoring QR), a switch that is off, a match that cannot be scored, and a server that cannot seal a link
//    (the 503 `DEVICE_LINK_KEK_MISSING`: the screen keeps its score, it only loses the QR; reported once, by id);
//  - `serverTime` is this server's clock, so a TV with a wrong clock still re-reads at the venue's midnight on time
//    (`view.nextRefreshAt` minus `serverTime` is the wait, never a difference against the TV's own clock).
//
// ONE NEUTRAL ANSWER. A code that opens nothing (unknown, malformed, revoked, regenerated, or pointing at a deleted or archived
// competition or court) answers the SAME view with a 200, whichever it is and whichever kind of screen asked, so nobody can tell a
// revoked code from one that never existed, or a live wall of an archived competition from either. The screen words its own
// "link replaced" from "was showing a view, now unavailable" (the view cannot tell replaced from unknown).
//
// LIMITS (owner ruling 2026-12-06: a 40-bit code unlocks a scoring credential when the QR is on, so this door is limited per
// client; and a hall's screens sit behind ONE address, so the limits are generous per address). Two buckets, both fail-open (a Redis
// blip must not blank a hall's screens: 2^40 codes cannot be walked at any rate this door is answered at):
//   `TV_VIEW_IP_LIMIT`   600 a minute per address over every code: the ceiling. A screen polling a live match is 12 a minute (6
//                        between matches), so 40 live screens still fit with their reconnect bursts (50 would take it all); a loop
//                        over made-up codes (or garbage) stops at it.
//   `TV_VIEW_CODE_LIMIT`  120 a minute per address and code: a screen's own poll (12 while live) plus the reads of a reconnect (a
//                        join read, a nudge read, a visibility resume, the midnight re-read) and a scorer's burst of nudges; a
//                        script hammering one code stops at it. Eight live TVs of one code behind one address (96) fit with their
//                        bursts (ten would take it all).
// The ceiling is spent FIRST, before the code is looked at; a string that is not shaped like a code is answered neutral right after
// and spends nothing else, so the buckets cannot grow with what a client invents.
//
// NO CACHE AND NO COALESCING, ON PURPOSE. A push screen re-reads only when nudged; an answer older than the nudge (a short TTL, or
// a read already in flight when the change landed, handed to the caller who came after it) would leave it showing the old score
// until the next nudge, with no timer to fix it. Each poll costs a court read plus the scoring check's own; the limits are what
// protect the database.
//
// Nothing secret is logged: the code, the scoring path and its token never reach a log line, only ids.
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { HttpError } from "@/lib/errors";
import { rateLimit, type RateLimitConfig } from "@/lib/rate-limit";
import { log } from "@/server/logger";
import { getCourtView, getWallView, unavailableCourtView, unavailableWallView, type CourtView, type WallView } from "./court-view";
import { isTvCodeShape, resolveTvCode, type TvLink } from "./links";
import { getScoringQrUrl } from "./scoring-qr";

// `failClosed: false` is written out, not left to the default: this door must stay OPEN when the limiter cannot count (the header says why).
export const TV_VIEW_IP_LIMIT: RateLimitConfig = { max: 600, windowSeconds: 60, failClosed: false };
export const TV_VIEW_CODE_LIMIT: RateLimitConfig = { max: 120, windowSeconds: 60, failClosed: false };

/** The one JSON of a link that opens nothing: both screens' unavailable views in one object, so a court's hook and a wall's both
 *  take it as their own. `CourtView & WallView` is exactly this object: their `state`s meet in "unavailable". */
export type TvUnavailableView = CourtView & WallView;
export type TvScoring = { fixtureId: string; path: string };
export type TvViewAnswer = {
  view: CourtView | WallView | TvUnavailableView;
  scoring: TvScoring | null;
  /** ISO, this server's clock when the view was read. */
  serverTime: string;
};

const neutral = (): TvUnavailableView => ({ ...unavailableCourtView(), ...unavailableWallView(), state: "unavailable" });

/** What a code opens, after the limits: the answer a screen is given and the link behind it (null when the code opens nothing: unknown,
 *  malformed, revoked, regenerated, a link whose competition or court is gone, or, until it is drawn, a slideshow's).
 *  The ONE reader of "what does this code show", so the
 *  poll (`tvViewAnswer`) and the page's first paint (`tv-page.ts`) cannot disagree. A code that is not shaped like one opens nothing
 *  without a query. */
export async function readTvAnswer(code: string, now: Date = new Date()): Promise<{ answer: TvViewAnswer; link: TvLink | null }> {
  const serverTime = now.toISOString();
  const nothing = { answer: { view: neutral(), scoring: null, serverTime }, link: null };
  if (!isTvCodeShape(code)) return nothing;
  const link = await resolveTvCode(code);
  if (link === null) return nothing;
  // A slideshow screen has no view yet (slideshow plan 2026-12-08, Task 7): it opens nothing, and is never read as a court's.
  if (link.kind === "slideshow") return nothing;
  if (link.kind === "wall") {
    const wall = await getWallView(code, now);
    return wall.state === "unavailable" ? nothing : { answer: { view: wall, scoring: null, serverTime }, link };
  }
  const view = await getCourtView(code, now);
  if (view.state === "unavailable") return nothing;
  const fixtureId = view.scoringQr.fixtureId;
  if (fixtureId === null) return { answer: { view, scoring: null, serverTime }, link };
  try {
    const path = await getScoringQrUrl(link, fixtureId, now);
    return { answer: { view, scoring: path === null ? null : { fixtureId, path }, serverTime }, link };
  } catch (err) {
    // A server that cannot seal a scoring link loses the QR, never the screen. Anything else is not ours to hide.
    if (err instanceof HttpError && err.code === "DEVICE_LINK_KEK_MISSING") {
      log.error({ tvLinkId: link.id, fixtureId }, "tv view: the scoring link could not be sealed, so the screen carries no QR");
      return { answer: { view, scoring: null, serverTime }, link };
    }
    throw err;
  }
}

/** The screen's view for `code`, after the limits. Throws the limiter's 429 (with Retry-After) when a bucket is spent. `now` is the
 *  clock the view is read at (tests); the route passes nothing. */
export async function tvViewAnswer(req: Request, code: string, now: Date = new Date()): Promise<TvViewAnswer> {
  const ip = limiterSubject(clientIp(req.headers));
  await rateLimit(`tvview:ip:${ip}`, TV_VIEW_IP_LIMIT);
  // A string that is not shaped like a code spends nothing more (it is answered neutral without a lookup, in `readTvAnswer`).
  if (isTvCodeShape(code)) await rateLimit(`tvview:code:${ip}:${code}`, TV_VIEW_CODE_LIMIT);
  return (await readTvAnswer(code, now)).answer;
}
