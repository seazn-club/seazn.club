// How long a hall TV may hear nothing before it says so (hall TV court screens, Task 6a). The overlay's own stale threshold is the
// first line (a feed silent for `STALE_AFTER_MS` reads "reconnecting"); the overlay has no phase beyond it, because a phone watching
// a stream can only be stale or not. A TV on a wall that has been silent for three of those is not "reconnecting" any more: it says
// "offline", so a hall can tell a hiccup from a dead link at a glance (`tv-stage.tsx` draws each word).
//
// "Silence" is time since the last PROOF OF LIFE: a read that landed, or a heartbeat reply on a channel whose data is current.
import { STALE_AFTER_MS } from "@/components/overlay/live/overlay-health";

export { STALE_AFTER_MS };
/** Silence this long (three stale thresholds, 60 s) is "offline". */
export const OFFLINE_AFTER_MS = 3 * STALE_AFTER_MS;

/** The two thresholds for a screen whose only proof of life is a read every `cadenceMs` (its poll), or null when it has a channel's
 *  heartbeat to go by. A fixed 20 s / 60 s would read a healthy screen that is read once a minute (the idle cadence: nothing on the
 *  court to hear) as "reconnecting" for two thirds of every minute, so a cadence widens both: stale after two missed reads, offline
 *  after three. A cadence at or below 20 s (the 10 s poll) changes nothing. */
export function healthThresholds(cadenceMs: number | null): { staleMs: number; offlineMs: number } {
  if (cadenceMs === null) return { staleMs: STALE_AFTER_MS, offlineMs: OFFLINE_AFTER_MS };
  return { staleMs: Math.max(STALE_AFTER_MS, 2 * cadenceMs), offlineMs: Math.max(OFFLINE_AFTER_MS, 3 * cadenceMs) };
}
