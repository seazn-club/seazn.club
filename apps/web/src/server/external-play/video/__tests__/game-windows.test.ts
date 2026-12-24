import { describe, expect, it } from "vitest";
import { gameWindowsOf, type FinishedGame, type MatchTimes } from "@/server/external-play/video/match-window";

// The windows a match's cameras are judged over when a drawn knockout goes on with extra games: one for each game, none for the breaks.

const at = (min: number) => new Date(Date.UTC(2026, 11, 22, 18, min));
const kept = (gameId: string, from: number | null, to: number): FinishedGame => ({ gameId, startedAt: from === null ? null : at(from), endedAt: at(to) });
/** The board's row: its current game, and the match's room. */
const row = (gameId: string | null, over: Partial<MatchTimes> = {}): MatchTimes & { gameId: string | null } => ({
  gameId, startedAt: null, finishedAt: null, gameOverAt: null, lastMoveAt: null, moveCount: null, whiteMs: null, blackMs: null, meetingEndedAt: at(59), overrideAt: null, ...over,
});
const spans = (r: Parameters<typeof gameWindowsOf>[0], finished: FinishedGame[]) =>
  gameWindowsOf(r, finished).map(({ window }) => (window.kind === "window" ? [window.from, window.to] : window.kind));

describe("gameWindowsOf - one window for each game of a match", () => {
  it("the finished games from the history and the current one from the row, in the order they were played", () => {
    expect(spans(row("g3", { startedAt: at(40), finishedAt: at(45) }), [kept("g2", 25, 33), kept("g1", 0, 20)])).toEqual([
      [at(0), at(20)], [at(25), at(33)], [at(40), at(45)],
    ]);
  });

  it("a game that is in the history and still on the row is one game, with the history's end", () => {
    expect(spans(row("g2", { startedAt: at(25), finishedAt: at(50) }), [kept("g1", 0, 20), kept("g2", 25, 33)])).toEqual([[at(0), at(20)], [at(25), at(33)]]);
  });

  it("nothing to judge: a board that waits for its next game, and a game nobody moved in", () => {
    expect(spans(row(null), [kept("g1", 0, 20)])).toEqual([[at(0), at(20)]]);
    expect(spans(row("g2"), [kept("g1", null, 20)])).toEqual([]);
  });

  it("the match's video override ends the judging in the game it was pressed in, and nothing after it is judged", () => {
    expect(spans(row("g2", { startedAt: at(25), finishedAt: at(33), overrideAt: at(10) }), [kept("g1", 0, 20)])).toEqual([[at(0), at(10)]]);
  });

  it("the current game has no end on file: said so, beside the games that have one", () => {
    expect(spans(row("g2", { startedAt: at(25) }), [kept("g1", 0, 20)])).toEqual([[at(0), at(20)], "no_end"]);
  });
});
