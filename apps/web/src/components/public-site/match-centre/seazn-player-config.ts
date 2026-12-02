// Seazn-hosted video (Task 42): what the hls.js player is told about the size of its own box. Pure, and no module import, so it is as
// safe in a client chunk as the schedule. The numbers live HERE, each with its source; the controller (seazn-playback.ts) only wires them.
//
// Why: on stg (2026-11-24) viewers almost never got 1080p. With no start level set, hls.js 1.7.4 starts on `config.startLevel ??
// firstAutoLevel` (level-controller.ts `get startLevel`), and `firstAutoLevel` is picked from a bandwidth estimate that begins at
// `abrEwmaDefaultEstimate` 500 kbps (config.ts) with an up-factor of 0.7 on every climb: a start near the bottom that then climbs a rung
// at a time. With nothing capping it, a 360 px phone box would also pull 1080p the moment ABR could. Two settings, one rule:
//   - `capLevelToPlayerSize`: hls.js's cap-level-controller keeps `hls.autoLevelCapping` at the first rung whose width OR height reaches
//     max(box width, box height) x devicePixelRatio (the rung just AT or above the box, rounded up; the greatest bandwidth of a tie), or
//     the top rung when the box is bigger than every rung (`getMaxLevelByMediaSize`). ABR never picks above it. A phone stops paying for
//     pixels it cannot show; a bigger box (fullscreen) raises the cap and ABR may climb to it.
//   - the first load STARTS on that cap (`startLevelFromCap`), read at the first play, so start and cap are one rule hls.js owns and the
//     two cannot disagree. After the first fragment ABR takes over as before, so a slow link still steps DOWN from the start rung (the
//     cost is that one fragment). The cap needs the manifest to signal a video codec (CF's does: CODECS on each rung); without one it
//     is not computed until the first fragment, and `hls.autoLevelCapping` is -1: the start is left to hls.js.
// 2026-12-01 (evidence: a recording whose top rung is 1280x720 looked soft in our player and sharp at 720p): the one rule above is right
// for a phone and wrong for a desktop. `capLevelToPlayerSize` rounds box x devicePixelRatio UP to a rung, and the frame is `aspect-video
// w-full`, so a desktop card is a box of a few hundred CSS px: on a 360/480/720/1080 ladder (16:9) the real rule gives 800 px at dpr 1 the
// 480p rung and 600 px at dpr 1 the 360p rung, and a 720p recording is watched below 720p. So a box narrower than DESKTOP_BOX_MIN_WIDTH_PX
// keeps the rule (480; a portrait phone is 430 CSS px or less, and a 360 px one must not pull 1080p), and a box of that width or more is NOT capped to the box at all: it is capped at the
// highest rung of 720 lines or under (`desktopCapLevel`), set as `hls.autoLevelCapping` once the manifest has parsed, and the first load
// starts on it (the same `startLevelFromCap`, now reading that cap). ABR may still step DOWN from it on a slow link, and nothing raises the
// cap, fullscreen included: the owner wants no 1080p cost yet (2026-12-01). The box is measured ONCE, when the instance is built.
// The ABR factors, previously "left as hls.js ships them until the peak is re-measured after compositor C1", are raised on both paths:
// until its estimator has samples, hls.js picks the next rung from `firstAutoLevel`, computed from the default estimate (abr-controller.ts
// `nextAutoLevel`), and it climbs only when estimate x `abrBandWidthUpFactor` covers the next rung. With the 500 kbps start and 0.7 a good
// link spent its first fragments low and climbed slowly. A small box's cap still bounds both.
// Safari and iOS play the master playlist themselves (seazn-playback.ts `native`): none of this applies there; the platform picks.

/** The narrowest box (CSS px, `video.clientWidth` when the instance is built) that is treated as a desktop's. Owner, 2026-12-01: 480, so
 *  every portrait phone (430 CSS px and under) keeps `capLevelToPlayerSize` and a 360 px phone never pulls 1080p, while a 600 px card
 *  and a tablet take the 720 rule. (First written as 640; a 600 px box, the one the soft capture came from, would have stayed capped.) */
export const DESKTOP_BOX_MIN_WIDTH_PX = 480;

/** The tallest rung, in lines, a desktop box may be capped at (owner, 2026-12-01: no 1080p cost yet). */
export const DESKTOP_MAX_RUNG_HEIGHT = 720;

/** hls.js 1.7.4 `abrEwmaDefaultEstimate` (bits/s; default 5e5 = 500 kbps, config.ts): the bandwidth estimate ABR holds until it has
 *  measured one. 2.5 Mbps (owner's number, 2026-12-01); hls.js's own `abrEwmaDefaultEstimateMax` default is 5e6, which this stays under. */
export const SEAZN_ABR_EWMA_DEFAULT_ESTIMATE = 2_500_000;

/** hls.js 1.7.4 `abrBandWidthUpFactor` (default 0.7, config.ts): ABR climbs to the next rung when estimate x this covers its bandwidth.
 *  0.9 climbs sooner; hls.js's own `abrBandWidthFactor` (0.95, left as shipped) still applies when stepping down. */
export const SEAZN_ABR_BANDWIDTH_UP_FACTOR = 0.9;

/** hls.js 1.7.4 `maxLiveSyncPlaybackRate` (default 1: never catch up). 1.1 lets a live picture that stalled drift back toward the edge
 *  without a visible speed-up (2026-12-02: a tab that stalled once or twice sat ~20 s behind, a fresh one 10-15 s). */
export const SEAZN_MAX_LIVE_SYNC_PLAYBACK_RATE = 1.1;

/** hls.js 1.7.4 `liveMaxLatencyDurationCount` (default Infinity: never jump forward). With ~3-4 s segments, 8 is ~25-30 s behind the
 *  edge: past that the player seeks to the live sync position instead of staying late. Live only; a recording has no latency. */
export const SEAZN_LIVE_MAX_LATENCY_DURATION_COUNT = 8;

/** hls.js 1.7.4 `liveSyncDurationCount` (default 3, config.ts). Named here because hls.js REFUSES a config that sets
 *  `liveMaxLatencyDurationCount` without it ("must be greater than liveSyncDurationCount", config.ts mergeConfig): the value is its own default. */
export const SEAZN_LIVE_SYNC_DURATION_COUNT = 3;

const SEAZN_HLS_LIVE_CONFIG = {
  liveSyncDurationCount: SEAZN_LIVE_SYNC_DURATION_COUNT,
  maxLiveSyncPlaybackRate: SEAZN_MAX_LIVE_SYNC_PLAYBACK_RATE,
  liveMaxLatencyDurationCount: SEAZN_LIVE_MAX_LATENCY_DURATION_COUNT,
} as const;

const SEAZN_HLS_ABR_CONFIG = {
  ...SEAZN_HLS_LIVE_CONFIG,
  abrEwmaDefaultEstimate: SEAZN_ABR_EWMA_DEFAULT_ESTIMATE,
  abrBandWidthUpFactor: SEAZN_ABR_BANDWIDTH_UP_FACTOR,
} as const;

/** Config merged into the `new Hls({...})` options for a box narrower than DESKTOP_BOX_MIN_WIDTH_PX. Source: hls.js 1.7.4
 *  `capLevelToPlayerSize` (default false), plus the ABR numbers above. */
export const SEAZN_HLS_PLAYER_CONFIG = { capLevelToPlayerSize: true, ...SEAZN_HLS_ABR_CONFIG } as const;

/** Config for a box of DESKTOP_BOX_MIN_WIDTH_PX or more: NOT capped to the box (the cap is `desktopCapLevel`'s, set by the controller). */
export const SEAZN_HLS_DESKTOP_PLAYER_CONFIG = { capLevelToPlayerSize: false, ...SEAZN_HLS_ABR_CONFIG } as const;

/** A desktop's box: measured (a finite width) and at least DESKTOP_BOX_MIN_WIDTH_PX. A box that is not laid out (0), not a number, or
 *  missing is NOT a desktop's: it keeps the cap-to-box rule, which is the behaviour before 2026-12-01. */
export function isDesktopBox(clientWidth: number): boolean {
  return Number.isFinite(clientWidth) && clientWidth >= DESKTOP_BOX_MIN_WIDTH_PX;
}

/**
 * The rung a desktop box is capped at, as an index into `levels` (hls.js's own order: ascending bandwidth): the tallest rung of
 * DESKTOP_MAX_RUNG_HEIGHT lines or under; with none that low, the lowest rung. Of rungs of equal height the LATER wins (hls.js orders
 * by bandwidth, and its own cap rule takes the greatest bandwidth of a tie). A rung with no usable height (hls.js reads a missing
 * RESOLUTION as 0; it may be an audio-only rendition) is never the cap while any rung has a height: it is skipped, so with nothing
 * known at or under 720 the answer is the lowest KNOWN rung, never an unknown one. -1 when there are no rungs, or none has a height:
 * leave the choice to hls.js.
 */
export function desktopCapLevel(levels: readonly { height: number }[]): number {
  let under = -1;
  let lowest = -1;
  levels.forEach((level, i) => {
    const h = level.height;
    if (!Number.isFinite(h) || h <= 0) return;
    if (h <= DESKTOP_MAX_RUNG_HEIGHT && (under < 0 || h >= levels[under]!.height)) under = i;
    if (lowest < 0 || h < levels[lowest]!.height) lowest = i;
  });
  return under >= 0 ? under : lowest;
}

/**
 * The rung to start on from hls.js's own cap (`hls.autoLevelCapping`: -1 when no cap has been computed) for a manifest of `levelCount`
 * rungs: the cap when it names a rung, else -1 (leave the choice to hls.js: no cap yet, no rungs, or a value that is no rung).
 */
export function startLevelFromCap(autoLevelCapping: number, levelCount: number): number {
  return Number.isInteger(autoLevelCapping) && autoLevelCapping >= 0 && autoLevelCapping < levelCount ? autoLevelCapping : -1;
}
