import { BoardgameScoring, DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";

/**
 * What the chess page's working demo plays to, read from the engine's own declarations so the demo cannot drift from
 * the real pad: the points a win, a draw and a loss are worth (the board-game scoring's declared defaults, the ones a
 * division gets when nobody changes them) and the method ids the pad offers for a decisive and for a drawn game.
 *
 * The points are the engine's HALF-POINTS: it counts a win as 2, a draw as 1 and a loss as 0 (boardgame.js, "Points
 * are HALF-POINTS (x2)"), so a screen that prints 1 / 1/2 / 0 halves them. Nothing here types a number.
 *
 * SERVER ONLY, like rally-rules.ts: the page reads CHESS_RULES and hands it to the island as plain data. Importing the
 * engine on the island's side puts hundreds of kilobytes of script on a public page.
 */
export type ChessRules = {
  points: { win: number; draw: number; loss: number };
  methods: { win: string[]; draw: string[] };
};

const scoring = BoardgameScoring.parse({});

export const CHESS_RULES: ChessRules = {
  points: { win: scoring.win, draw: scoring.draw, loss: scoring.loss },
  methods: { win: [...DECISIVE_METHODS], draw: [...DRAWN_METHODS] },
};
