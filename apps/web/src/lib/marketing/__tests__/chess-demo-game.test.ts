// The chess page's demo game (chess-demo-game.ts): the Opera Game (Morphy v the Duke of Brunswick and Count Isouard, Paris
// 1858, public domain), with every position COMPUTED from the move list by chess.js, never typed. The expectations here are
// the game's own record: the move list below is the game as published, and the final FEN is the known mate position.
// This test replays the list with its own chess.js instance, so a bad move in the module, or a position the module got
// from anywhere else, shows as a disagreement.
import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import { OPERA_GAME, buildDemoGame } from "../chess-demo-game";

// The game as published: 17 moves, 33 plies, ending 17.Rd8# (Black's last move is 16...Nxb8).
const PUBLISHED = (
  "e4 e5 Nf3 d6 d4 Bg4 dxe5 Bxf3 Qxf3 dxe5 Bc4 Nf6 Qb3 Qe7 Nc3 c6 Bg5 b5 Nxb5 cxb5 Bxb5+ Nbd7 O-O-O Rd8 Rxd7 Rxd7 Rd1 Qe6 Bxd7+ Nxd7 Qb8+ Nxb8 Rd8#"
).split(" ");
// The known final position: Black's king on e8 mated by the rook on d8 (Black to move, no moves).
const FINAL_FEN = "1n1Rkb1r/p4ppp/4q3/4p1B1/4P3/8/PPP2PPP/2K5 b k - 1 17";
// The standard starting position, as the rules of chess declare it.
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

const placementOf = (fen: string) => fen.split(" ")[0]!;
const squaresOf = (placement: string) =>
  placement.split("/").flatMap((rank, r) => {
    const out: (string | null)[] = [];
    for (const ch of rank) {
      if (/\d/.test(ch)) for (let i = 0; i < Number(ch); i++) out.push(null);
      else out.push(ch);
    }
    expect(out.length, `rank ${8 - r} of ${placement} has 8 squares`).toBe(8);
    return out;
  });

describe("the demo game", () => {
  it("is the published game: 33 plies, in the published order", () => {
    expect(PUBLISHED).toHaveLength(33);
    expect(OPERA_GAME.plies.map((p) => p.san)).toEqual(PUBLISHED);
  });

  it("has one position for the start and one for every ply, and the first is the starting position", () => {
    expect(OPERA_GAME.fens).toHaveLength(OPERA_GAME.plies.length + 1);
    expect(OPERA_GAME.fens[0]).toBe(START_FEN);
  });

  it("every position is a FULL FEN (the product's board derives check from it): six fields, the side to move alternating from White (34 checked)", () => {
    let checked = 0;
    for (const [i, fen] of OPERA_GAME.fens.entries()) {
      const fields = fen.split(" ");
      expect(fields, `position ${i} has six FEN fields`).toHaveLength(6);
      expect(fields[1], `position ${i}: side to move`).toBe(i % 2 === 0 ? "w" : "b");
      // chess.js refuses a FEN it cannot load.
      expect(() => new Chess(fen), `position ${i} loads`).not.toThrow();
      checked++;
    }
    expect(checked).toBe(34);
  });

  it("every ply is legal and every position is the one an independent replay reaches (34 positions checked)", () => {
    const chess = new Chess();
    let checked = 0;
    expect(OPERA_GAME.fens[0]).toBe(chess.fen());
    checked++;
    for (const [i, san] of PUBLISHED.entries()) {
      // chess.js throws on an illegal move: reaching the next line is the legality proof.
      const m = chess.move(san);
      const ply = OPERA_GAME.plies[i]!;
      expect(ply.from, `ply ${i + 1} from`).toBe(m.from);
      expect(ply.to, `ply ${i + 1} to`).toBe(m.to);
      expect(OPERA_GAME.fens[i + 1], `position after ply ${i + 1} (${san})`).toBe(chess.fen());
      checked++;
    }
    expect(checked).toBe(34);
  });

  it("ends in the known mate: the final FEN, a checkmate, last move Rd8#", () => {
    const chess = new Chess();
    for (const san of PUBLISHED) chess.move(san);
    expect(chess.fen()).toBe(FINAL_FEN);
    expect(chess.isCheckmate()).toBe(true);
    expect(OPERA_GAME.fens.at(-1)).toBe(FINAL_FEN);
    expect(OPERA_GAME.plies.at(-1)!.san).toBe("Rd8#");
    // Only the last ply ends the game: a mate anywhere earlier would make the list illegal.
    expect(OPERA_GAME.plies.filter((p) => p.san.endsWith("#"))).toHaveLength(1);
  });

  it("each ply's last-move squares are consistent with its position: from is empty, to holds the mover (33 plies)", () => {
    let checked = 0;
    for (const [i, ply] of OPERA_GAME.plies.entries()) {
      const squares = squaresOf(placementOf(OPERA_GAME.fens[i + 1]!));
      const at = (sq: string) => squares[(8 - Number(sq[1])) * 8 + (sq.charCodeAt(0) - 97)];
      expect(at(ply.from), `ply ${i + 1}: ${ply.from} is empty after ${ply.san}`).toBeNull();
      const mover = at(ply.to);
      expect(mover, `ply ${i + 1}: ${ply.to} holds a piece after ${ply.san}`).not.toBeNull();
      // White moves on odd plies: the piece that landed is white (upper case) then, black (lower case) otherwise.
      expect(mover === mover!.toUpperCase(), `ply ${i + 1} is ${i % 2 === 0 ? "white" : "black"}'s`).toBe(i % 2 === 0);
      checked++;
    }
    expect(checked).toBe(33);
  });

  it("captures show: the position after 4.dxe5 has one black pawn fewer than the position before it", () => {
    const count = (placement: string, piece: string) => [...placement].filter((c) => c === piece).length;
    const before = placementOf(OPERA_GAME.fens[6]!); // after 3...Bg4
    const after = placementOf(OPERA_GAME.fens[7]!); // after 4.dxe5
    expect(OPERA_GAME.plies[6]!.san).toBe("dxe5");
    expect(count(after, "p")).toBe(count(before, "p") - 1);
    expect(count(after, "P")).toBe(count(before, "P"));
  });

  it("the last move is the rook's d1 to d8, and its position has Black's king on e8 in check: what the board will light (33 plies)", () => {
    const last = OPERA_GAME.plies.at(-1)!;
    expect([last.from, last.to]).toEqual(["d1", "d8"]);
    const mated = new Chess(OPERA_GAME.fens.at(-1)!);
    expect(mated.isCheck()).toBe(true);
    expect(mated.turn()).toBe("b");
    const king = mated.board().flat().find((sq) => sq?.type === "k" && sq.color === "b");
    expect(king?.square).toBe("e8");
    // Board.tsx reads the highlight from the FEN alone: a position is in check exactly when the move into it is written with + or #.
    let checked = 0;
    for (const [i, ply] of OPERA_GAME.plies.entries()) {
      expect(new Chess(OPERA_GAME.fens[i + 1]!).isCheck(), `ply ${i + 1} (${ply.san})`).toBe(/[+#]$/.test(ply.san));
      checked++;
    }
    expect(checked).toBe(33);
    expect(OPERA_GAME.plies.filter((p) => p.san.endsWith("+")).length, "the game has checks before the mate").toBeGreaterThan(0);
  });

  it("castling's last move is the king's squares: 12.O-O-O is e1 to c1", () => {
    const castle = OPERA_GAME.plies[22]!;
    expect(castle.san).toBe("O-O-O");
    expect([castle.from, castle.to]).toEqual(["e1", "c1"]);
  });

  it("buildDemoGame refuses a move list with an illegal move, naming it", () => {
    expect(() => buildDemoGame(["e4", "e5", "Qh5", "Ke7", "Ke5"])).toThrow(/Ke5/);
  });
});
