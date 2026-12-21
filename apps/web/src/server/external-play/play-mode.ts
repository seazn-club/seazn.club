import "server-only";
import type { PlayMode } from "@/lib/play-mode";
import { divisionPlaysOnline, supportsOnlinePlay } from "./online-play";

/** Where a division is played, from its own config. `null` for a sport that cannot be played online: it has no mode to state. */
export function playModeOf(d: { sport_key: string; config: unknown }): PlayMode | null {
  if (!supportsOnlinePlay(d.sport_key)) return null;
  return divisionPlaysOnline(d) ? "online" : "over_the_board";
}
