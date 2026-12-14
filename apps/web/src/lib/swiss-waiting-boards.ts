// The boards the next Swiss round waits for (#208, #275). Client-safe: the stage rail, Match Day and the server's refusal
// all read it.
//
// Its own file because it reads the server's settled set. `swiss-shell.ts` is loaded by tools/matrix under plain node and
// keeps to one value import (tools/matrix/__tests__/boundary.test.ts), so nothing that needs `DECIDED` can live there.

// The server's settled set, from its import-free leaf file: one authority, and safe for a client bundle.
import { DECIDED } from "../server/usecases/stages/decided-statuses.ts";
import { isSwissBoardSeated, nextUnseatedSwissRound, type SwissFixtureRow } from "./swiss-shell.ts";

/** The boards that hold the next round (#208, #275): the seated, undecided boards of the round before the lowest unseated
 *  one, in board order. Empty before round 1 is paired and once every round is seated. A board with a result is out, and so
 *  is a bye (it is settled when it is seated). The server's refusal and the rail's count both read this. */
export function swissUndecidedBoards(
  fixtures: readonly (SwissFixtureRow & { id: string; seq_in_round: number; status: string })[],
): { id: string; round: number; board: number }[] {
  const next = nextUnseatedSwissRound(fixtures);
  if (next === null || next <= 1) return [];
  return fixtures
    .filter((f) => f.round_no === next - 1 && isSwissBoardSeated(f) && !DECIDED.has(f.status))
    .sort((a, b) => a.seq_in_round - b.seq_in_round)
    .map((f) => ({ id: f.id, round: f.round_no, board: f.seq_in_round }));
}

/** #208: how many games "Pair next round" waits for. An abandoned board holds the round too, but it is not a game still to
 *  finish: the press stays live, and the server's refusal names the board and says to settle it. */
export function swissGamesToFinish(fixtures: Parameters<typeof swissUndecidedBoards>[0]): number {
  const abandoned = new Set(fixtures.filter((f) => f.status === "abandoned").map((f) => f.id));
  return swissUndecidedBoards(fixtures).filter((b) => !abandoned.has(b.id)).length;
}
