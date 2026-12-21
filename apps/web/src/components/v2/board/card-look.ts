// Schedule board Task 3c (owner, 2026-12-15: "gray out the decided matches"): how a card reads at a glance. A finished
// match is grey and says who won, a match in play keeps its colour and carries the live mark, every other card is as it
// was. Always on; there is no "hide finished" switch.
import { PAIR_ROUND_TERMINAL_STATUSES } from "@/lib/fixture-status";
import type { BoardFixture } from "./types";

/** "Finished" is the product's own list of ended matches, `PAIR_ROUND_TERMINAL_STATUSES` (lib/fixture-status.ts): decided,
 *  finalized, forfeited, abandoned and cancelled, derived from the engine's settled set. Never a list typed here. A held
 *  `needs_decision` match is NOT finished (it still needs the organiser), and neither is a scheduled one that holds a
 *  taken-back start. */
const FINISHED: ReadonlySet<string> = new Set(PAIR_ROUND_TERMINAL_STATUSES);

export type CardLook = "finished" | "live" | "plain";

export function cardLook(status: string): CardLook {
  if (FINISHED.has(status)) return "finished";
  return status === "in_play" ? "live" : "plain";
}

/** The side that won, read off the stored result: a win or a walkover award names its winner's entrant id. A level
 *  result, no result, or a winner who sits on neither side names nobody. */
export function winnerSide(f: Pick<BoardFixture, "outcome" | "home_entrant_id" | "away_entrant_id">): "home" | "away" | null {
  const o = f.outcome as { kind?: unknown; winner?: unknown } | null;
  if (o === null || typeof o !== "object") return null;
  if ((o.kind !== "win" && o.kind !== "award") || typeof o.winner !== "string") return null;
  if (o.winner === f.home_entrant_id) return "home";
  if (o.winner === f.away_entrant_id) return "away";
  return null;
}
