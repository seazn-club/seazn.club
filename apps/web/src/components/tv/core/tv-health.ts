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
