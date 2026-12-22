// Client-safe facts about online chess (T20), shared by the server's start gates and the islands that read their
// refusals — the gate module itself is server-only (it asks PostHog), so an island cannot import the code from there.
import { CHESS_SPORT_KEY } from "@/lib/chess-individual-only-rule";

/** The refusal every server-side start gate answers with while the club is not offered online chess (403). */
export const ONLINE_CHESS_DISABLED_CODE = "ONLINE_CHESS_DISABLED";

/** The refusal a save answers (422) when it names the other type: a chess division stays online or over the board once it is created. */
export const ONLINE_PLAY_LOCKED_CODE = "ONLINE_PLAY_LOCKED";

export {
  ONLINE_CHESS_MAX_ENTRANTS_PER_DIVISION,
  ONLINE_DIVISION_FULL,
} from "./online-chess-cap";

/** The refusal an arbiter's join answers (503) while the check-in line's pool is under the join floor: the line has first call on the
 *  vendor's budget, so the arbiter waits. Client-safe: the panel reads it by this name. */
export const VIDEO_BUSY = "VIDEO_BUSY";

/** Does a screen speak of online chess for a division of this sport? Only for chess, and only while the club is offered online
 *  chess (the PostHog flag `online-chess`, asked by the page). The division builder draws its two chess tiles ("Online" and "Over
 *  the board") by this answer. Once a division exists its type is fixed, so on an existing one the answer is half of the question:
 *  the Division rules strip draws the Online Chess settings, and Settings its pointer to them, when the division is also online. */
export function onlinePlayShown(sportKey: string, onlineChessOffered: boolean): boolean {
  return sportKey === CHESS_SPORT_KEY && onlineChessOffered;
}
