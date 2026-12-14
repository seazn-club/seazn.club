// P1 group 3 (#275): the Swiss "generate the next round" refusal for games still to finish. The server refuses with
// STAGE_NOT_READY, `reason: "swiss_round_unfinished"` and the boards in `EngineError.data`; `server/api-v1/http.ts`
// forwards them, and the desk and Match Day list them in the reader's language with a link to each match. An abandoned
// board has its own reason and sentence (lib/swiss-abandoned-refusal.ts). No `server-only`: client components read it.
import { boardsIn, type AbandonedBoard } from "./swiss-abandoned-refusal";

export const SWISS_UNFINISHED_BOARDS_REASON = "swiss_round_unfinished" as const;

/** One board still to finish: the fixture, its round and its number within that round. */
export type UnfinishedBoard = AbandonedBoard;

/** The named boards, or null when `data` is not a refusal this codebase can read (the desk then says a generic sentence). */
export function unfinishedBoardsOf(data: unknown): UnfinishedBoard[] | null {
  if (typeof data !== "object" || data === null) return null;
  return boardsIn((data as { boards?: unknown }).boards);
}
