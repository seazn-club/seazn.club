import "server-only";
// What `/tv/{code}` is handed when it renders (hall TV court screens, plan Task 7; spec §5.3, §5.4, §6b): the screen's FIRST paint, or why
// it has none. The page itself (`app/tv/[code]/page.tsx`) is a thin shell over this, so the door can be tested without Next.
//
// ONE DOOR. What a code opens is `readTvAnswer` (`view-endpoint.ts`), the same function the poll's endpoint answers from: the page's
// first paint and the screen's next read cannot disagree about which court, which match or which scoring path.
//
// THE LIMITS (owner ruling 2026-12-06: a 40-bit code unlocks a scoring credential while the QR is on, so the page is limited per client
// like the poll). Two buckets of the page's OWN, so a hall rebooting its screens never spends what those screens' polls need, nor the
// other way round; both fail-open (a Redis blip must not blank a hall, and 2^40 codes cannot be walked at these rates):
//   `TV_PAGE_IP_LIMIT`   300 a minute per address over every code, the ceiling: a hall of 60 screens rebooting at once is 60 loads,
//                        and a loop over made-up codes stops here. Spent FIRST, before the code is looked at.
//   `TV_PAGE_CODE_LIMIT`  30 a minute per address and code: a TV that reloads in a loop (a crash-looping browser) is stopped long before
//                        it matters, three screens of one code behind one address fit many times over. Only a string shaped like a
//                        code spends it, so the buckets cannot grow with what a client invents.
// A LIMITED visit reads nothing: no lookup, no scoring mint. It answers `throttled`, which the page draws as a screen that re-reads on
// its own (the live module's idle poll), so a screen that was only too eager comes back to its board with no reload.
//
// WHAT IT NEVER CARRIES. An unavailable answer and a throttled one hold none of the organisation's data: not the organisation, the
// competition, the court, nor any name. The locale of a throttled visit is the one the visitor asked for (`?lang=`) or English, since no
// organisation was read to take its default from.
//
// THE LOCALE. A hall TV has no visitor cookie and a browser language is whatever the manufacturer shipped, so the screen's language is
// `?lang=` when it names a shipped locale, else the organisation's default (as the public kiosk board's `<html lang>` is), else English.
// A quick match belongs to the system organisation, whose default is English.
import { clientIp, limiterSubject } from "@/lib/client-ip";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { DEFAULT_LOCALE, hasLocale, toLocale, type Locale } from "@/lib/i18n-constants";
import { rateLimit, type RateLimitConfig } from "@/lib/rate-limit";
import type { CourtView, WallView } from "./court-view";
import { isTvCodeShape } from "./links";
import { readTvAnswer, type TvScoring, type TvViewAnswer } from "./view-endpoint";

// `failClosed: false` is written out, not left to the default: this door must stay OPEN when the limiter cannot count (the header says why).
export const TV_PAGE_IP_LIMIT: RateLimitConfig = { max: 300, windowSeconds: 60, failClosed: false };
export const TV_PAGE_CODE_LIMIT: RateLimitConfig = { max: 30, windowSeconds: 60, failClosed: false };

export type TvPage =
  /** A court screen: its first view, the scoring path that came with it (null unless the switch is on and a match is offered), the
   *  server's clock for the midnight read, and the language its words are in. */
  | { kind: "court"; view: CourtView; scoring: TvScoring | null; serverTime: string; locale: Locale }
  /** A competition's wall: its first view, the server's clock for the midnight read, and the language its words are in. A wall carries no
   *  scoring path (it has no QR), so there is none here to mint or to leak. */
  | { kind: "wall"; view: WallView; serverTime: string; locale: Locale }
  /** A code that opens nothing, whichever way: the page answers 404 with a neutral screen. */
  | { kind: "unavailable" }
  /** A visit over its budget: nothing was read. */
  | { kind: "throttled"; serverTime: string; locale: Locale };

/** Whether an answer's view is a court's own: not a wall's (it holds `courts`) and not the neutral unavailable one. */
const isCourtView = (view: TvViewAnswer["view"]): view is CourtView => !("courts" in view) && view.state !== "unavailable";

/** Whether an answer's view is a READY wall's: it holds `courts`, and it is not the neutral unavailable view (which holds them too). */
const isWallView = (view: TvViewAnswer["view"]): view is WallView => "courts" in view && view.state === "ready";

/** The locale a visitor asked for with `?lang=`, if it is one the product ships (the pseudolocale and anything else is not). */
const askedLocale = (lang: string | undefined): Locale | null => (lang !== undefined && hasLocale(lang) ? lang : null);

/** The organisation's default language: the one read of the organisation this page makes, and only a language leaves it. */
async function orgLocale(orgId: string): Promise<Locale> {
  const [row] = await sql<{ default_locale: string | null }[]>`select default_locale from organizations where id = ${orgId}`;
  return toLocale(row?.default_locale);
}

/** The first paint of `/tv/{code}` for the visitor behind `headers`. `now` is the clock the view is read at (tests). */
export async function tvPage(headers: Headers, code: string, opts: { lang?: string | undefined; now?: Date } = {}): Promise<TvPage> {
  const now = opts.now ?? new Date();
  const asked = askedLocale(opts.lang);
  const ip = limiterSubject(clientIp(headers));
  try {
    await rateLimit(`tvpage:ip:${ip}`, TV_PAGE_IP_LIMIT);
    if (isTvCodeShape(code)) await rateLimit(`tvpage:code:${ip}:${code}`, TV_PAGE_CODE_LIMIT);
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) return { kind: "throttled", serverTime: now.toISOString(), locale: asked ?? DEFAULT_LOCALE };
    throw err;
  }

  const { answer, link } = await readTvAnswer(code, now);
  if (link === null) return { kind: "unavailable" };
  // This page draws no slideshow yet (slideshow plan 2026-12-08, Task 7): such a link opens nothing here, rather than falling to the
  // court's checks below.
  if (link.kind === "slideshow") return { kind: "unavailable" };
  if (link.kind === "wall") {
    // A wall link answers a ready wall's view (`readTvAnswer`: a wall that is gone answers `link: null`). Anything else is a broken
    // invariant, and a stranger's screen must never be drawn as this wall: refuse loudly, naming the row and never the code.
    if (!isWallView(answer.view)) throw new Error(`tv page: the wall link ${link.id} answered something that is not a wall's view`);
    return { kind: "wall", view: answer.view, serverTime: answer.serverTime, locale: asked ?? (await orgLocale(link.orgId)) };
  }
  // A court link answers a court's view (`readTvAnswer`: only a wall link answers a wall's, and a code that opens nothing answers
  // `link: null`). Anything else here is a broken invariant, and a stranger's screen must never be drawn as this court: refuse loudly.
  if (!isCourtView(answer.view)) throw new Error(`tv page: the court link ${link.id} answered something that is not a court's view`);
  return {
    kind: "court",
    view: answer.view,
    scoring: answer.scoring,
    serverTime: answer.serverTime,
    locale: asked ?? (await orgLocale(link.orgId)),
  };
}
