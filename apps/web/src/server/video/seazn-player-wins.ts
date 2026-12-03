// server/video/seazn-player-wins.ts — whether the Seazn player, rather than the YouTube slot, is the match page's video for a fixture
// that has (had) a Seazn session or recording. Pure: the plan (`seazn-video-plan.ts`) and the hub's camera flags read the SAME rule.
//
// The LATEST session decides. A fixture that was streamed on Seazn once and then streamed to YouTube shows the YouTube video; before
// this rule any older Seazn session pinned the Seazn player for ever and the YouTube replay was never shown. Two guards keep a later
// YouTube session from blanking the page: it takes over only when it is still in flight (its live link is the page's video) or it
// left parts to play. A YouTube attempt that failed with nothing recorded leaves the earlier Seazn recording where it was.
import { isTerminal, type SessionState } from "@/server/relay/domain/session";

export interface SeaznWinsFacts {
  /** Any Seazn session, or any replay row the organiser has not removed. */
  hasSeazn: boolean;
  /** The fixture's latest session: its destination kind and state; both null with no session. */
  latestKind: string | null;
  latestState: string | null;
  /** The fixture has at least one public YouTube part. */
  hasYoutubeParts: boolean;
}

export function seaznPlayerWins(f: SeaznWinsFacts): boolean {
  if (!f.hasSeazn) return false;
  if (f.latestKind === null || f.latestKind === "seazn") return true;
  const inFlight = f.latestState !== null && !isTerminal(f.latestState as SessionState);
  return !(f.hasYoutubeParts || inFlight);
}
