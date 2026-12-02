// lib/stream-settings.ts — R2006 (owner ruling 2026-10-19, "Option C"): the fixture's stored stream preferences, as
// rules. Pure and import-light, so the organiser's panel (client) and the start paths (server) read ONE answer.
//
//  - The MODE: the score is the default. A stored `passthrough` is the organiser's "Camera only"; anything else streams
//    the score whenever this deployment can run a composed session, and the camera only when it cannot — the organiser
//    is never blocked (V466). Availability is the deployment's (drivers.ts `composedUnavailable()`), handed in by the
//    caller: this module never restates that rule.
//  - There is no template choice (per-sport overlay T7, R26: every sport draws its own design) and no stored delay (T7b, R27:
//    the delay is the server's alone, `overlayDelayDefaultMs` in server/relay/config.ts).
// TYPES only: `@/server/**` is server code, and a runtime import from a client island breaks the build.
import type { StreamMode } from "@/server/api-v1/schemas";
import type { CaptureScoreSource } from "@/server/api-v1/capture-schemas";

/** The mode a start streams with. `stored` is `fixture_stream_settings.stream_mode` (null = never chosen);
 *  `composedAvailable` is the deployment's answer. Only an explicit "Camera only" turns the score off; an unavailable
 *  compositor streams the camera instead of refusing. */
export function effectiveStreamMode(stored: StreamMode | null, composedAvailable: boolean): StreamMode {
  if (stored === "passthrough") return "passthrough";
  return composedAvailable ? "composed" : "passthrough";
}

/** Stage A, decision 21 (no per-match choice: the phone draws the score): the mode every start that names none streams
 *  with — the phone's own start, the automatic start, a court's — whatever is stored and whatever the deployment can run.
 *  The compositor stays in the code, compiled and tested, never started by these paths. */
export const STAGE_A_START_MODE: StreamMode = "passthrough";

/** Stage A, decisions 21 and 22: the organiser's setup offers no score-source choice (the Camera only link, the style and
 *  timing editor, the composed-start copy) — the phone is the only choice and a note says so. The pieces stay built, behind
 *  this one switch, for the stage that brings the compositor back; the stream-mode PUT keeps working. */
export const SCORE_CHOICE_OFFERED = false;

/** Who draws the score for a session of `mode`, as the capture contracts say it (`CaptureScoreSource`): a composed
 *  session's compositor ("server"), else the phone, which draws the overlay page into its own video. */
export function scoreSourceOf(mode: StreamMode): CaptureScoreSource {
  return mode === "composed" ? "server" : "phone";
}

/** The stored preference of one fixture, as stored (`StreamSettings` without the pick and the switch). Null is "the default":
 *  the score when available. */
export interface StreamPrefs {
  streamMode: StreamMode | null;
}

/** A fixture with no settings row: every preference at its default. */
export const DEFAULT_STREAM_PREFS: StreamPrefs = { streamMode: null };

/** The preferences as one READ of the settings row, with the row's `revision`: a counter every write bumps under the row
 *  lock (`fixture_stream_settings.revision`, V466), so a later write to one row always reads higher — or null when no row
 *  exists, older than any write. The page's read and each PUT answer carry it, so the panel can order a read against a
 *  save it has already seen settle (PR #989 confirm N1) — values alone cannot. */
export interface StreamPrefsRead extends StreamPrefs {
  revision: number | null;
}

/** A fixture with no settings row, as a read: the defaults, before any write. */
export const NO_STREAM_PREFS_READ: StreamPrefsRead = { ...DEFAULT_STREAM_PREFS, revision: null };
