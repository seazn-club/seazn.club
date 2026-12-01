// lib/stream-settings.ts — R2006 (owner ruling 2026-10-19, "Option C"): the fixture's stored stream preferences, as
// rules. Pure and import-light, so the organiser's panel (client) and the start paths (server) read ONE answer.
//
//  - The MODE: the score is the default. A stored `passthrough` is the organiser's "Camera only"; anything else streams
//    the score whenever this deployment can run a composed session, and the camera only when it cannot — the organiser
//    is never blocked (V466). Availability is the deployment's (drivers.ts `composedUnavailable()`), handed in by the
//    caller: this module never restates that rule.
//  - The DELAY: null is the server's default, 0 a real override; the bound is V462's column check.
//  - There is no template choice any more (per-sport overlay T7, R26): every sport draws its own design.
// TYPES only: `@/server/**` is server code, and a runtime import from a client island breaks the build.
import type { StreamMode } from "@/server/api-v1/schemas";
import type { CaptureScoreSource } from "@/server/api-v1/capture-schemas";

/** V462's `fixture_stream_settings.overlay_delay_ms` check (0–30000). `PutStreamSettings` states the same bound as a
 *  literal (api-v1/schemas/ may not import `@/lib`); stream-settings.test.ts holds the two equal. */
export const OVERLAY_DELAY_MAX_MS = 30_000;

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

/** The two stored preferences of one fixture, as stored (`StreamSettings` without the pick and the switch). Each null
 *  is "the default": the score when available, the server's delay. */
export interface StreamPrefs {
  streamMode: StreamMode | null;
  overlayDelayMs: number | null;
}

/** A fixture with no settings row: every preference at its default. */
export const DEFAULT_STREAM_PREFS: StreamPrefs = { streamMode: null, overlayDelayMs: null };

/** The preferences as one READ of the settings row, with the row's `revision`: a counter every write bumps under the row
 *  lock (`fixture_stream_settings.revision`, V466), so a later write to one row always reads higher — or null when no row
 *  exists, older than any write. The page's read and each PUT answer carry it, so the panel can order a read against a
 *  save it has already seen settle (PR #989 confirm N1) — values alone cannot. */
export interface StreamPrefsRead extends StreamPrefs {
  revision: number | null;
}

/** A fixture with no settings row, as a read: the defaults, before any write. */
export const NO_STREAM_PREFS_READ: StreamPrefsRead = { ...DEFAULT_STREAM_PREFS, revision: null };

// ---------------------------------------------------------------------------------------------------------------------
// Task 38 (V558): the club's default Score timing. A match's own choice wins, then the club's, then the default — the
// server's (config.ts `overlayDelayDefaultMs`). The club's default STYLE went with the template choice (T7).
//
// The ONE COURT RULE (owner, 2026-11-24): the club's TIMING applies to MATCH streams only — a court keeps its own default
// (0 s) however the club set its timing, because the court's default exists for a reason the club's number does not know
// about (device check 3).
// ---------------------------------------------------------------------------------------------------------------------

/** The club's default as stored (`org_stream_defaults`): null is "the club sets none", and falls to the default. */
export interface ClubStreamPrefs {
  overlayDelayMs: number | null;
}

/** The club defaults as one READ, with the row's `revision` (a counter every write bumps; null: no row yet, older than any write). */
export interface ClubStreamPrefsRead extends ClubStreamPrefs {
  revision: number | null;
}

/** An org with no row: the club sets nothing. */
export const NO_CLUB_STREAM_PREFS_READ: ClubStreamPrefsRead = { overlayDelayMs: null, revision: null };

/** The delay a session started now would serve: the match's own, else the club's (a MATCH stream only), else the default —
 *  a court's `courtDefaultMs`, every other session's `matchDefaultMs`. `0` is a real value at every link. */
export function effectiveDelayMs(a: { match: number | null; club: number | null; court: boolean; matchDefaultMs: number; courtDefaultMs: number }): number {
  return a.match ?? (a.court ? null : a.club) ?? (a.court ? a.courtDefaultMs : a.matchDefaultMs);
}
