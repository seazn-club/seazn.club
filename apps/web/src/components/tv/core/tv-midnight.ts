// When a hall TV looks again because its venue's day rolled over (hall TV court screens, Task 6a). PURE: the delay of the one
// timeout the hook arms from a view's `nextRefreshAt`, so its rules are provable without a clock.
//
// The wait is the SERVER's remaining time (the instant the view names, minus the server's own clock in the same answer) less the time
// that has passed since that answer arrived, measured on the device's clock as a DURATION. The device's date is never compared with
// the server's: a TV whose date is wrong still reads on time.

/** The wait after the named instant before the re-read, so the server's own clock is past the day's end whatever a timer's jitter. */
export const MIDNIGHT_SLACK_MS = 1_000;
/** The shortest wait: an instant already behind the server's clock (a broken gate) must not become a tight loop of reads. */
export const MIN_MIDNIGHT_GAP_MS = 5_000;
/** A timeout longer than this fires at once; no view names an instant that far away, but a bad one must not misfire. */
export const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/** The newest answer's clock: the instant its day ends, the server's time when it was built, and the device's time when it arrived. */
export type MidnightBasis = { nextRefreshAt: string | null; serverTime: string; receivedAt: number };

/** How long to wait from `nowMs` (the device's clock) before re-reading, or null when there is nothing to wait for (no instant is
 *  named, or one that is not a date). */
export function midnightDelayMs(b: MidnightBasis, nowMs: number): number | null {
  if (b.nextRefreshAt === null) return null;
  const remaining = Date.parse(b.nextRefreshAt) - Date.parse(b.serverTime) - (nowMs - b.receivedAt);
  if (Number.isNaN(remaining)) return null;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_MIDNIGHT_GAP_MS, remaining + MIDNIGHT_SLACK_MS));
}
