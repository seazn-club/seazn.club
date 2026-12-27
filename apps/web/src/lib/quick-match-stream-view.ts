// Quick match streaming, Task 3 (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md): what the camera card on the quick
// match page shows, decided in one place from what the server says (`GuestStream`) and the little the page itself knows: which match is up
// next, whether this person opened the set-up, and which stream it saw end. Pure, no React and no clock of its own.
//
// WHICH STEP, the first that holds:
//   1. a running stream, whatever else is true. It stays on ITS match when "Up next" moves on, and stays up when streaming is turned off
//      or it was the last free one. One being stopped is already waiting for its replay, if it ever went live;
//   2. this person's own set-up, while a match may be set up at all (`next`);
//   3. the wait for a replay this page saw being made;
//   4. the match with something to play (`replay`), or `used` once no free stream is left;
//   5. the offer to stream the next match, or nothing.
//
// A page opened AFTER a stream has ended cannot tell "its replay is being made ready" from "there is none": the server's answer is the same
// for both, so the wait is only ever said by a page that watched the stream end.
import type { StreamSessionState } from "@/server/api-v1/schemas";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { SEAZN_RECORDING_SHOWN_BY_MS } from "@/components/public-site/match-centre/seazn-video-hold";

export type StreamCardStep = "hidden" | "idle" | "setup" | "ready" | "live" | "preparing" | "replay" | "used";

export interface StreamCardView {
  step: StreamCardStep;
  /** The match the step is about: the one to film (idle, setup, ready), the one on air (live), the one whose video plays or will
   *  (preparing, replay, used). Null when there is none. */
  fixtureId: string | null;
  /** Live: the card goes above the match. */
  first: boolean;
  /** The match "Live Stream" sets up, or null where none may be offered: every match is played, no free stream is left, one is running,
   *  or streaming is off. */
  next: string | null;
}

/** A stream being stopped, or already over. */
const ENDING: ReadonlySet<StreamSessionState> = new Set(["ending", "completed", "failed"]);

export function streamCardView({ stream, upNext, setupOpen, ended = null }: {
  stream: GuestStream;
  /** The match the home offers to score: never a finished one. Null when every match is played or none has both sides yet. */
  upNext: string | null;
  setupOpen: boolean;
  /** The match whose stream this page saw end after it went live (`streamCardReducer`). */
  ended?: string | null;
}): StreamCardView {
  const { active, videoFixtureId } = stream;
  if (active !== null) {
    // `endsAt` is set once a stream has gone live. Without it nothing was recorded, so no replay is promised.
    const replayNext = ENDING.has(active.state) && active.endsAt !== null;
    return { step: replayNext ? "preparing" : "live", fixtureId: active.fixtureId, first: !replayNext, next: null };
  }
  const next = stream.available && stream.left > 0 ? upNext : null;
  if (setupOpen && next !== null) {
    return { step: stream.phone.standing === "ready" ? "ready" : "setup", fixtureId: next, first: false, next };
  }
  if (ended !== null && ended !== videoFixtureId) return { step: "preparing", fixtureId: ended, first: false, next };
  if (stream.available && stream.left === 0) return { step: "used", fixtureId: videoFixtureId, first: false, next };
  if (videoFixtureId !== null) return { step: "replay", fixtureId: videoFixtureId, first: false, next };
  return { step: next === null ? "hidden" : "idle", fixtureId: next, first: false, next };
}

/** What the page keeps between two reads. */
export interface StreamCardState {
  stream: GuestStream;
  /** A stream this page saw end after it went live, and until when its replay is still worth waiting for. */
  ended: { fixtureId: string; untilMs: number } | null;
  setupOpen: boolean;
}

export type StreamCardEvent = { type: "read"; stream: GuestStream; nowMs: number } | { type: "setup"; open: boolean };

function endedAfter(was: StreamCardState, stream: GuestStream, nowMs: number): StreamCardState["ended"] {
  if (stream.active !== null) return null;
  const { active } = was.stream;
  const ended = active !== null && active.endsAt !== null
    ? { fixtureId: active.fixtureId, untilMs: nowMs + SEAZN_RECORDING_SHOWN_BY_MS }
    : was.ended;
  return ended === null || ended.fixtureId === stream.videoFixtureId || nowMs >= ended.untilMs ? null : ended;
}

export function streamCardReducer(was: StreamCardState, event: StreamCardEvent): StreamCardState {
  if (event.type === "setup") return { ...was, setupOpen: event.open };
  return {
    stream: event.stream,
    ended: endedAfter(was, event.stream, event.nowMs),
    // A running stream is what set-up was for, or what stands in its way: its end offers the button again, not the set-up.
    setupOpen: was.setupOpen && event.stream.active === null,
  };
}

/** What a refused tap is told, or null when the card already says it. */
export type StreamRefusal = "full" | "otherMatch" | "phoneSilent" | "generic";

/** `stream`: the state as read again AFTER the refusal, or null when that read failed too. The server answers a full site before it looks
 *  at this quick match's own limits, so those are asked first here: nobody is told to wait a few minutes for a stream they do not have. */
export function streamRefusal(code: string | null, stream: GuestStream | null, fixtureId: string): StreamRefusal | null {
  if (stream !== null) {
    if (stream.active !== null) return stream.active.fixtureId === fixtureId ? null : "otherMatch";
    if (stream.left === 0) return null;
  }
  switch (code) {
    case "courts_at_once":
    case "storage_exhausted":
      return "full";
    case "phone_not_responding":
      return "phoneSilent";
    case "trial_busy":
      return stream === null ? "otherMatch" : "generic";
    default:
      return "generic";
  }
}
