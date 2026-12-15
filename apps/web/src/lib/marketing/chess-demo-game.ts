import { Chess } from "chess.js";

/**
 * The game the chess page's demo plays: the Opera Game (Morphy v the Duke of Brunswick and Count Isouard, Paris 1858, public
 * domain), 17 moves, ending in the mate 17.Rd8#. White is the demo's first player, Black the second.
 *
 * The positions are COMPUTED, not typed: chess.js plays the list move by move and refuses an illegal one, and the piece
 * placement after every ply is read from it. The page builds this once on the server and hands the island plain data, so the
 * browser bundle carries no chess library (the island draws from the placement strings alone).
 *
 * SERVER ONLY, like chess-rules.ts: importing this from the island would put chess.js on a public page.
 */
export type DemoPly = {
  /** The move as published, in English algebraic notation (check and mate marks included). */
  san: string;
  /** The squares it moved between, for the board's last-move highlight (castling: the king's squares). */
  from: string;
  to: string;
};

export type DemoGame = {
  plies: DemoPly[];
  /** Piece placement (the first field of a FEN) at the start and after every ply: `plies.length + 1` entries. */
  placements: string[];
};

const OPERA_GAME_SAN = [
  "e4", "e5", "Nf3", "d6", "d4", "Bg4", "dxe5", "Bxf3", "Qxf3", "dxe5", "Bc4", "Nf6", "Qb3", "Qe7", "Nc3", "c6", "Bg5", "b5",
  "Nxb5", "cxb5", "Bxb5+", "Nbd7", "O-O-O", "Rd8", "Rxd7", "Rxd7", "Rd1", "Qe6", "Bxd7+", "Nxd7", "Qb8+", "Nxb8", "Rd8#",
] as const;

/** Play a move list from the starting position. An illegal move throws, naming it and the ply it sits on. */
export function buildDemoGame(sans: readonly string[]): DemoGame {
  const chess = new Chess();
  const plies: DemoPly[] = [];
  const placements = [chess.fen().split(" ")[0]!];
  for (const [i, san] of sans.entries()) {
    let m;
    try {
      m = chess.move(san);
    } catch {
      throw new Error(`chess demo game: ply ${i + 1} "${san}" is not legal`);
    }
    plies.push({ san: m.san, from: m.from, to: m.to });
    placements.push(chess.fen().split(" ")[0]!);
  }
  return { plies, placements };
}

export const OPERA_GAME: DemoGame = buildDemoGame(OPERA_GAME_SAN);
