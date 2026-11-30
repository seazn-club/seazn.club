// R64 (owner 2026-11-30, "apply rec"; spec docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md §1): WHETHER the live player
// says "Live stream reconnecting…" over its picture. Pure: the island (seazn-video-island.tsx) keeps the answer-to-answer state and
// draws the line; this file is the rule.
//
// When a phone's network drops, Cloudflare holds the live input for about three minutes (`INGEST_TIMEOUT_SECONDS`) and adds no picture
// of its own, so the player just stalls. The server says which: every live answer can carry the last word recorded for the input
// viewers play (`session.input`, server/video/seazn-video.ts), from Cloudflare's own push and the stream tick's poll.
//   - Only the SERVER's word shows the line. The player's own `waiting` is not evidence: ordinary buffering looks the same.
//   - `disconnected` shows it; `connected` takes it away.
//   - No word (absent: nothing heard yet, an errored input, a configuration change, an older route) keeps what was on screen, the rule
//     the server's own poll follows for a read that says nothing about video (ingest-cf.ts G-a).
//   - No live player (the session ended, or is being stopped) never shows it: the line goes with the live, and the ended or held states
//     say the rest. A later live starts clear.
// When the line appears is the island's read cadence (seazn-video-schedule.ts: a live answer is re-read at the 30 s floor); nothing here
// reads the route more often.
import type { PublicFixtureVideo } from "@/server/api-v1/schemas";

/** Whether the line shows after this answer, given whether it showed before it. */
export function reconnectingAfterAnswer(was: boolean, video: PublicFixtureVideo): boolean {
  if (video.live === null) return false;
  const session = video.session;
  // The server sends a live only for a session that is live (seazn-video.ts `onAir`); one that says otherwise is not trusted with a line.
  if (session !== undefined && session !== null && session.state !== "live") return false;
  const word: unknown = session?.input;
  if (word === "disconnected") return true;
  if (word === "connected") return false;
  return was;
}
