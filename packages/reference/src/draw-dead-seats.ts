// The dead-seat table of a double elimination's draw, written FROM THE RULEBOOK (rulebook-W6-double-elim.md §3 structure,
// §4 losers'-bracket shape RB6-X1..X3, §5 byes and dead seats RB6-B1..B3, RB6-E6) and from nothing else (R8, R9).
// An unregistered module: it holds no stage-kind x sport pair, so it is not in FAMILIES and carries no rule id.
//
// The interface is one function. Everything the rulebook says about how a field becomes dead seats (the frame, the fold,
// who gets a bye, the shape of the losers' bracket, the pass down both edges) sits behind it.

/** One losers'-bracket line, named as the rulebook names it: `LB <round>.<game>`, both 1-based. */
export interface DeadLine {
  round: number;
  game: number;
  /** 1 = the line is a bye line (one live seat, RB6-B2); 2 = the line is void (RB6-E6). A line with 0 is not listed. */
  dead: 1 | 2;
}

/** Thrown for n < 2 (and for anything that is not a whole number of entrants): the rulebook refuses the bracket (RB6-E1, RB6-E2). */
export class NoDoubleElimBracket extends Error {
  constructor(n: number) {
    super(`reference: a double elimination needs at least 2 entrants (RB6-E1, RB6-E2), got ${String(n)}`);
    this.name = "NoDoubleElimBracket";
  }
}

/** Where one losers'-bracket seat is fed from (RB6-X1 to X3). */
type SeatSource =
  | { from: "wb1-loser"; game: number } // the loser of WB round-1 game `game`: dead when that game is a bye (RB6-B1)
  | { from: "wb-later-loser" } // the loser of a WB round >= 2 line: that line always has a loser, so the seat is never dead (RB6-X5)
  | { from: "lb-winner"; round: number; game: number }; // the winner of an LB line: dead when that line is void (RB6-B3)

interface LbLine {
  round: number;
  game: number;
  seats: readonly [SeatSource, SeatSource];
}

/** The better seed of each WB round-1 game, in game order, on the fold the rulebook's chalk draws show (§4 worked tables):
 *  frame 8: 1v8, 4v5, 3v6, 2v7; frame 16: 1v16, 8v9, 5v12, 4v13, 3v14, 6v11, 7v10, 2v15.
 *  Built by doubling: for a frame of f with m = f/2 games, each better seed s of the half frame becomes the pair (s, m+1-s),
 *  the pair reversed at every second place. This reproduces both worked draws; for a frame of 32 and 64 it is the same rule
 *  extended (the rulebook shows no larger draw), and every answer that names no game's position (counts, dead values) is the
 *  same on any mirror image of the fold (RB6-X7). */
function betterSeedByGame(frame: number): number[] {
  let seeds = [1];
  for (let f = 4; f <= frame; f *= 2) {
    const m = f / 2;
    seeds = seeds.flatMap((s, i) => (i % 2 === 0 ? [s, m + 1 - s] : [m + 1 - s, s]));
  }
  return seeds;
}

/** The losers' bracket of a frame of 2^k, line by line (RB6-D3, RB6-X1 to X3), as the seats each line is fed from. */
function losersBracket(frame: number): LbLine[] {
  const k = Math.log2(frame);
  const lines: LbLine[] = [];
  // RB6-X1: LB 1.j = loser of WB 1.(2j-1) v loser of WB 1.(2j), j = 1 .. 2^(k-2)
  for (let j = 1; j <= frame / 4; j++) {
    lines.push({ round: 1, game: j, seats: [{ from: "wb1-loser", game: 2 * j - 1 }, { from: "wb1-loser", game: 2 * j }] });
  }
  for (let r = 2; r <= k; r++) {
    const games = frame / 2 ** r; // 2^(k-r)
    // RB6-X2: the drop round 2(r-1), game p, meets the winner of LB (2r-3).p against a WB loser from round r
    for (let p = 1; p <= games; p++) {
      lines.push({ round: 2 * r - 2, game: p, seats: [{ from: "lb-winner", round: 2 * r - 3, game: p }, { from: "wb-later-loser" }] });
    }
    // RB6-X3: the survivor round 2r-1 (r = 2 .. k-1), game j, meets the winners of LB (2r-2).(2j-1) and (2j)
    if (r <= k - 1) {
      for (let j = 1; j <= games / 2; j++) {
        lines.push({
          round: 2 * r - 1,
          game: j,
          seats: [{ from: "lb-winner", round: 2 * r - 2, game: 2 * j - 1 }, { from: "lb-winner", round: 2 * r - 2, game: 2 * j }],
        });
      }
    }
  }
  return lines;
}

/** The draw's dead lines for a double elimination of `n` entrants, byes to the top seeds (rulebook §3, §5).
 *
 *  A line with no dead seat is a match and is not listed. Lines are ordered by round, then game. Each call returns a fresh array.
 *  A field that fills its frame (n = 2, 4, 8, ...) has no bye and answers `[]` (RB6-B1). Throws `NoDoubleElimBracket` for n < 2.
 *
 *  Rules (RB6-B1 to B3, E6): a WB round-1 game drawn as a bye has no loser, so the LB seat its loser would take is dead
 *  (base). A seat fed by the winner of a line with two dead seats is dead (step). Both edges are followed until nothing
 *  changes. The losers' bracket's lines are listed in round order and every seat's source lies in an earlier round, so one
 *  pass in that order IS the fixpoint. */
export function doubleElimDeadLines(n: number): readonly DeadLine[] {
  if (!Number.isInteger(n) || n < 2) throw new NoDoubleElimBracket(n);
  let frame = 2;
  while (frame < n) frame *= 2;
  const byes = frame - n;
  const isBye = betterSeedByGame(frame).map((seed) => seed <= byes); // RB4-D2: byes to the top seeds first

  const deadOfLine = new Map<string, 0 | 1 | 2>();
  const seatDead = (s: SeatSource): boolean =>
    s.from === "wb1-loser" ? isBye[s.game - 1] === true : s.from === "lb-winner" ? deadOfLine.get(`${s.round}.${s.game}`) === 2 : false;

  const out: DeadLine[] = [];
  for (const l of losersBracket(frame)) {
    const dead = ((seatDead(l.seats[0]) ? 1 : 0) + (seatDead(l.seats[1]) ? 1 : 0)) as 0 | 1 | 2;
    deadOfLine.set(`${l.round}.${l.game}`, dead);
    if (dead !== 0) out.push({ round: l.round, game: l.game, dead });
  }
  return out; // already in round, then game, order: the losers' bracket is built that way
}
