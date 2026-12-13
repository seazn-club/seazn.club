// The channel's pure timing facts (hall TV slideshow, Task 6): how often each kind of screen reads, and the wall clock's text. Pure
// and hook-free so a server page can import it (a page may not import a runtime value from a "use client" module) and so the
// drawing code may too (`designs/__tests__/import-boundary.test.ts`).

/** The public Present screen's refresh: it has no push, and its page is cached for a while on the server. */
export const PUBLIC_REFRESH_MS = 45_000;
/** A read now and then while push is healthy, in case a nudge was missed. */
export const SAFETY_READ_MS = 60_000;
/** Reads never start closer together than this: a burst of nudges is one read, then one more. */
export const MIN_READ_GAP_MS = 2_000;
/** A signed-in screen without push reads this often while a match is in play, and this often otherwise: the court screens' own pace
 *  (`use-tv-live.ts` holds the numbers; `channel-clock.test.ts` pins that the two agree). */
export const PAGE_LIVE_MS = 5_000;
export const PAGE_IDLE_MS = 10_000;
/** How long a CHANNEL read may take. A court's view is one cached query and is given up on at 8 s; the channel's read builds the
 *  decks of every division (`server/tv/channel/deck-queue.ts` allows 20 s for that), so its deadline must sit well above both. */
export const CHANNEL_READ_DEADLINE_MS = 30_000;

/** Where a channel screen's data comes from: a page that is re-rendered (the signed-in board and the public Present screen), or the
 *  `/tv/{code}` read. A `tv` feed's `lang` is the language its page was drawn in: its words are written into the data, so every read
 *  asks in it (`?lang=`, never the browser's). */
export type ChannelFeed =
  | { kind: "tv"; code: string; realtime: boolean; serverTime: string; lang: string }
  | { kind: "page"; realtime: boolean; liveMs: number; idleMs: number; safetyMs: number };

/**
 * The board's wall clock, "14:30", in the board's locale (`labels.clockLocale`, owner ruling 2026-09-16). The zone is the SCREEN's:
 * a clock on a TV at the ground, so production passes none; `timeZone` exists so a test can pin one, because a vitest worker
 * ignores a TZ mutation.
 */
export function clockText(now: Date, clockLocale: string, timeZone?: string): string {
  return now.toLocaleTimeString(clockLocale, { hour: "2-digit", minute: "2-digit", timeZone });
}
