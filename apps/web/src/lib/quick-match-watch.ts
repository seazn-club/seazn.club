// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): what `/watch/<code>`
// shows, decided in one place. Pure: no React, no clock, no database.
//
// WHICH VIDEO is not decided here. `watchedStream` narrows what the camera card's own `streamCardView` says, so the card and the watch page
// can never be about two different matches. What it leaves out is on purpose: the stream's id, the phone, how many free streams are left,
// and the quick match. Nobody needs them to watch.
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { QUICK_MATCH_STREAM_MAX } from "@/lib/quick-match-constants";
import { streamCardView, WATCH_POLL_MS } from "@/lib/quick-match-stream-view";

/** The code of a watch link: 22 url-safe characters, made by the database (V611). */
const WATCH_CODE = "[A-Za-z0-9_-]{22}";
const WATCH_CODE_ALONE = new RegExp(`^${WATCH_CODE}$`);
const WATCH_CODE_IN_LINK = new RegExp(`/watch/(${WATCH_CODE})(?:[/?#]|$)`);

export const isWatchCode = (text: string): boolean => WATCH_CODE_ALONE.test(text);

/** The code in what a person pasted: the code alone, or the whole link. Null for anything else. */
export function watchCodeIn(text: string): string | null {
  const pasted = text.trim();
  return isWatchCode(pasted) ? pasted : (WATCH_CODE_IN_LINK.exec(pasted)?.[1] ?? null);
}

/** Waiting: nothing has been streamed yet. Starting: asked for, no picture yet. Preparing: over, its replay is being made. Over: what was
 *  streamed has ended and none of it can be watched. Another stream may still follow. */
export type WatchStep = "waiting" | "starting" | "live" | "preparing" | "replay" | "over";
const STEPS: ReadonlySet<unknown> = new Set<WatchStep>(["waiting", "starting", "live", "preparing", "replay", "over"]);

export interface WatchedMatch {
  fixtureId: string;
  /** Null for a side nobody has taken. */
  home: string | null;
  away: string | null;
}

/** All that a watch link tells. */
export interface WatchedStream {
  step: WatchStep;
  /** The match on the video, or whose video is coming. Null when there is none. */
  match: WatchedMatch | null;
  /** Preparing, with the replay of an earlier stream of the same match to play meanwhile. */
  earlier: boolean;
  /** Every match with a replay to watch, newest first. */
  replays: WatchedMatch[];
}

/** The step, and the match it is about. */
export function watchedStep(stream: GuestStream): { step: WatchStep; fixtureId: string | null; earlier: boolean } {
  const { step, fixtureId } = streamCardView({ stream, upNext: null, setupOpen: false });
  const about = (now: WatchStep) => ({ step: now, fixtureId, earlier: now === "preparing" && stream.videoFixtureId === fixtureId });
  if (step === "live") return about(stream.active?.endsAt == null ? "starting" : "live");
  if (step === "preparing") return about(step);
  if (fixtureId !== null) return about("replay");
  // A free stream that is gone went live: a start that never got its picture gives its place back.
  return about(stream.left < QUICK_MATCH_STREAM_MAX ? "over" : "waiting");
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTextOrNull = (v: unknown): v is string | null => v === null || typeof v === "string";

/** The answer's shape, checked before the page draws from it. */
export function isWatchedStream(v: unknown): v is WatchedStream {
  if (!isObject(v) || !STEPS.has(v.step) || typeof v.earlier !== "boolean") return false;
  return (v.match === null || isWatchedMatch(v.match)) && Array.isArray(v.replays) && v.replays.every(isWatchedMatch);
}
const isWatchedMatch = (m: unknown): m is WatchedMatch =>
  isObject(m) && typeof m.fixtureId === "string" && isTextOrNull(m.home) && isTextOrNull(m.away);

/** The machine code of the one answer for a link that opens nothing. Without it a 404 is some other server's word (a release going out). */
export const WATCH_GONE = "not_available";

const MINUTE = 60_000;
const ON_THE_WAY: ReadonlySet<WatchStep> = new Set(["starting", "live", "preparing"]);

/** How long an open page waits between two looks. A stream that is on its way or on air is looked at as the quick match page's viewers do.
 *  With nothing on, the page slows down: every 15 seconds for ten minutes, 30 seconds up to an hour, then once a minute for as long as it
 *  stays open. `quietMs`: since something last changed on it, or somebody came back to it. */
export function watchPollMs(step: WatchStep, quietMs: number): number {
  if (ON_THE_WAY.has(step) || quietMs < 10 * MINUTE) return WATCH_POLL_MS;
  return quietMs < 60 * MINUTE ? 2 * WATCH_POLL_MS : 4 * WATCH_POLL_MS;
}
