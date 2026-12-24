import "server-only";
import type { TiebreakDecider } from "@/lib/extra-games";
// How a match that went to extra games was decided, or why it still waits: one reading, for its players (usecases/external-play/room-extra.ts)
// and for the public (public-tiebreak.ts). Pure, and it loads nothing: the public read must not load the writers.
//
// What the server itself wrote carries a key of its own; an event with neither key below was entered by a person, or for one (resolve.ts).

/** What a game's own result is written under (usecases/external-play/result.ts adds the game and how it ended). */
export const resultKeyPrefix = (fixtureId: string): string => `extplay:${fixtureId}:`;
/** What the key of every such walkover begins with (`notReadyWalkoverSql` asks for it). */
export const READY_KEY = "extplay:ready:";
const readyKeyPrefix = (fixtureId: string): string => `${READY_KEY}${fixtureId}:`;
/** The key of the walkover a player takes who was not ready for game `gameNo` in time (room-ready.ts): one per game of a match, whoever asks. */
export const readyForfeitKey = (fixtureId: string, gameNo: number): string => `${readyKeyPrefix(fixtureId)}${gameNo}`;

/** What decided the match, from the event that did: its last game, a player who was not ready in time, or the organiser. */
export function decidedBy(fixtureId: string, e: { type: string; key: string | null } | null): TiebreakDecider {
  if (e?.type === "boardgame.tiebreak" && e.key?.startsWith(resultKeyPrefix(fixtureId))) return "game";
  if (e?.type === "core.forfeit" && e.key?.startsWith(readyKeyPrefix(fixtureId))) return "ready";
  return "organiser";
}

/** What a board's `last_error` says from the moment nobody was ready for game `gameNo` in time (room-ready.ts). It outlives the hold it came with,
 *  whose reason the row drops when the match is decided. */
export const noneReadyDetail = (gameNo: number): string => `extra game ${gameNo - 1}: neither player was ready in time. The tie-break is owed`;

/** Why a match that is with the organiser waits for them, when its own games are the reason: every game was drawn, or nobody was ready in time.
 *  Null for every other reason. A board can be held for one its players and the public must not read (Lichess ended a game for cheating), so
 *  "something else" is all that is said, of all of them. */
export function undecidedOf(b: {
  needsReason: string | null;
  /** The row's game (null: none was made), and whether the match's history has it: a game that is over. */
  gameId: string | null;
  gameKept: boolean;
  homeReady: boolean;
  awayReady: boolean;
  /** A result of the main game was taken back: the draw that stands now may be younger than the wait for the extra game, and the players may
   *  have been told to stop waiting. Nobody is said to have been late then. */
  redrawn: boolean;
}): "all_drawn" | "none_ready" | null {
  if (b.needsReason !== "tiebreak_owed") return null;
  if (b.gameId !== null) return b.gameKept ? "all_drawn" : null;
  return b.homeReady || b.awayReady || b.redrawn ? null : "none_ready";
}
