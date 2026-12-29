// Quick match streaming, Task 3 (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md): what the camera card on the quick
// match page shows, decided in one place from what the server says (`GuestStream`) and the little the page itself knows: which match is up
// next, and whether this person opened the set-up. Pure, no React and no clock.
//
// WHICH STEP, the first that holds:
//   1. a running stream, whatever else is true. It stays on ITS match when "Up next" moves on, and stays up when streaming is turned off
//      or it was the last free one. One being stopped is already waiting for its replay, if it ever went live;
//   2. this person's own set-up, while a match may be set up at all (`next`);
//   3. the wait for a replay that is on its way. The server says so, and until when, so a page opened after the stream ended says it too;
//   4. the match with something to play (`replay`), or `used` once no free stream is left;
//   5. the offer to stream the next match, or nothing.
//
// FOLDED AWAY (`streamCardFolded`): a person may fold the card to one row in the steps where nothing is going on (4 and 5), and
// while they wait for a replay (3), which opens the card again when it comes. Set-up and a stream are always open.
import type { StreamSessionState } from "@/server/api-v1/schemas";
import type { GuestStream } from "@/server/usecases/quick-match-stream";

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

export function streamCardView({ stream, upNext, setupOpen }: {
  stream: GuestStream;
  /** The match the home offers to score: never a finished one. Null when every match is played or none has both sides yet. */
  upNext: string | null;
  setupOpen: boolean;
}): StreamCardView {
  const { active, videoFixtureId, replayComingFixtureId } = stream;
  if (active !== null) {
    // `endsAt` is set once a stream has gone live. Without it nothing was recorded, so no replay is promised.
    const replayNext = ENDING.has(active.state) && active.endsAt !== null;
    return { step: replayNext ? "preparing" : "live", fixtureId: active.fixtureId, first: !replayNext, next: null };
  }
  const next = stream.available && stream.left > 0 ? upNext : null;
  if (setupOpen && next !== null) {
    return { step: stream.phone.standing === "ready" ? "ready" : "setup", fixtureId: next, first: false, next };
  }
  if (replayComingFixtureId !== null) return { step: "preparing", fixtureId: replayComingFixtureId, first: false, next };
  if (stream.available && stream.left === 0) return { step: "used", fixtureId: videoFixtureId, first: false, next };
  if (videoFixtureId !== null) return { step: "replay", fixtureId: videoFixtureId, first: false, next };
  return { step: next === null ? "hidden" : "idle", fixtureId: next, first: false, next };
}

const REPLAYS: ReadonlySet<string> = new Set(["preparing", "replay", "used"]);

/** The matches whose replays may be chosen between, newest first: the one the step is about, then every other that plays. None while a
 *  stream is being set up or is on air. */
export function replayChoices(step: string, fixtureId: string | null, replays: readonly string[]): string[] {
  return fixtureId === null || !REPLAYS.has(step) ? [] : [fixtureId, ...replays.filter((id) => id !== fixtureId)];
}

const FOLDS: ReadonlySet<StreamCardStep> = new Set(["idle", "preparing", "replay", "used"]);

/** Whether this step may be folded away at all. */
export const streamCardFolds = (step: StreamCardStep): boolean => FOLDS.has(step);

/** What there was to play when the card was folded: what is kept of a fold. `left` goes down with every stream that went live, so a second
 *  replay of the same match is told from the first. A wait for a replay has a mark of its own: the replay opens the card when it comes. */
export function foldMark({ videoFixtureId, left, replayComingFixtureId, active }: GuestStream): string {
  const coming = replayComingFixtureId ?? active?.fixtureId ?? null;
  if (coming !== null) return `coming:${coming}/${left}`;
  return videoFixtureId === null ? "nothing" : `${videoFixtureId}/${left}`;
}

/** What is kept once this person has opened the card. */
export const CARD_OPENED = "opened";

/** Is the card one row? `kept`: the mark of this person's fold, `CARD_OPENED` once they have opened it since, or null when they have done
 *  neither. A card with nothing to play starts closed (the owner's ask of 2026-12-29): the page is there to score a match. */
export function streamCardFolded(step: StreamCardStep, stream: GuestStream, kept: string | null): boolean {
  if (kept === CARD_OPENED || !streamCardFolds(step)) return false;
  // A wait stays folded only for who folded that wait: an offer closed before the stream does not hide that its replay is coming.
  return kept === foldMark(stream) || (step !== "preparing" && stream.videoFixtureId === null);
}

/** What the page keeps between two reads. */
export interface StreamCardState {
  stream: GuestStream;
  setupOpen: boolean;
  /** This person's Go live that got no answer. That is not a no: the server may still be starting the stream. Null when there is none, and
   *  once it is known. */
  unanswered: {
    fixtureId: string;
    /** A read asked at this time or later (ms) that shows no stream means it did not start. */
    until: number;
    /** The free streams left when it was tapped. */
    left: number;
    /** One did, and the set-up says so. */
    over: boolean;
  } | null;
  /** The stream such a start made after all, as a read found it: this person's own. */
  found: string | null;
}

/** A page that only watches asks no faster than this. */
export const WATCH_POLL_MS = 15_000;

/** How long after an unanswered Go live its stream may still turn up. A guess, not a limit: the server sets none on a start. */
export const UNANSWERED_START_MS = 60_000;

export type StreamCardEvent =
  /** `askedAt`: when the read was sent, not when it was answered. */
  | { type: "read"; stream: GuestStream; askedAt: number }
  | { type: "setup"; open: boolean }
  /** This person's Go live was answered yes. The card is live from then on; the read that follows only fills it in. */
  | { type: "started"; fixtureId: string; sessionId: string }
  /** It was not answered at all. */
  | { type: "unanswered"; fixtureId: string; until: number; left: number }
  /** A read was told that there is no such match, or no such quick match any more. */
  | { type: "gone" };

export function streamCardReducer(was: StreamCardState, event: StreamCardEvent): StreamCardState {
  const { unanswered } = was;
  if (event.type === "setup") return { ...was, setupOpen: event.open, unanswered: unanswered?.over ? null : unanswered };
  if (event.type === "unanswered") return { ...was, unanswered: { fixtureId: event.fixtureId, until: event.until, left: event.left, over: false } };
  if (event.type === "gone") return { ...was, unanswered: didNotStart(unanswered, was.setupOpen) };
  if (event.type === "started") {
    const { fixtureId, sessionId } = event;
    return {
      // As the server counts it: a stream that is starting holds its place (`GuestStream.left`).
      stream: { ...was.stream, left: Math.max(0, was.stream.left - 1), active: { fixtureId, sessionId, state: "requested", endsAt: null } },
      setupOpen: false,
      unanswered: null,
      found: was.found,
    };
  }
  // A running stream is what set-up was for, or what stands in its way: its end offers the button again, not the set-up.
  const { active } = event.stream;
  const setupOpen = was.setupOpen && active === null;
  if (unanswered === null) return { ...was, stream: event.stream, setupOpen };
  if (active !== null) {
    return { stream: event.stream, setupOpen, unanswered: null, found: active.fixtureId === unanswered.fixtureId ? active.sessionId : was.found };
  }
  // It ran and is over already (the page was hidden, or offline): a place is gone, and this match has the replay.
  const { left, replayComingFixtureId, videoFixtureId } = event.stream;
  if (left < unanswered.left && (replayComingFixtureId ?? videoFixtureId) === unanswered.fixtureId) {
    return { ...was, stream: event.stream, setupOpen: false, unanswered: null };
  }
  if (event.askedAt < unanswered.until) return { ...was, stream: event.stream, setupOpen };
  return { ...was, stream: event.stream, setupOpen, unanswered: didNotStart(unanswered, setupOpen) };
}

/** The wait is over with no stream: the set-up says so, and with it closed nobody is waiting for the word. */
const didNotStart = (unanswered: StreamCardState["unanswered"], setupOpen: boolean): StreamCardState["unanswered"] =>
  unanswered !== null && setupOpen ? { ...unanswered, over: true } : null;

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
