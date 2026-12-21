import "server-only";
import type { PlayMode } from "@/lib/play-mode";
import { divisionPlaysOnline, supportsOnlinePlay } from "./online-play";

/** Where a division is played, from its own config. `null` for a sport that cannot be played online, and for a config the caller
 *  did not read: the column is `not null`, so a missing one is a query that left it out, and that must not say over the board. */
export function playModeOf(d: { sport_key: string; config: unknown }): PlayMode | null {
  if (!supportsOnlinePlay(d.sport_key) || d.config == null) return null;
  return divisionPlaysOnline(d) ? "online" : "over_the_board";
}
