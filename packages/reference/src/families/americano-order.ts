// Model 3 of the W7a reference family (design §6.6): personal points and the one order. Written from the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §5 RB7-B4, B5, B10; §7 RB7-L1–L5, L4a = ruling 328; E11), never from
// engine or app code (R8).
//
// What it decides, in the rulebook's words:
//   - B5 own average = points ÷ games played (0 with no game); the credit = byes × that average. B4 "nothing" = 0.
//   - B10 a credited sit-out is a bye here (it is in `byes`) and is not a game (it is not in `games`).
//   - L4a (328) the credit is shown AND ranked to one decimal, rounded half-up. Points won is an integer, so rounding
//     the credited total is rounding the credit: integer tenths, never a float, never the exact fraction.
//   - L1 the order: credited points (in tenths) desc, then point difference (won − conceded, L2: a bye adds 0) desc,
//     then matches won desc, then a SHARED place. L4: competition ranking (1, 2, 2, 4). L5: no head-to-head.
//   - The order never reads the id. The list comes back by place, then by id only so the answer is the same every time
//     (L4: display order within a shared place is by name, the app's — not rank).

export type ByeCredit = "average" | "none";

export interface RefRow {
  id: string;
  pointsWon: number;
  pointsConceded: number;
  matchesWon: number;
  gamesPlayed: number;
  byes: number;
}

export class OrderRefused extends Error {
  readonly reason = "row_invalid";
  constructor(detail: string) {
    super(`reference americano-order: row_invalid — ${detail}`);
    this.name = "OrderRefused";
  }
}

const nonNegInt = (v: number, what: string): void => {
  if (!Number.isInteger(v) || v < 0) throw new OrderRefused(`${what} = ${v}: a count is a non-negative integer`);
};

/** The credited total (points won + the bye credit) in integer tenths, half-up (RB7-B5, L4a / 328). */
export function referenceCredit(row: { won: number; games: number; byes: number }, credit: ByeCredit): number {
  nonNegInt(row.won, "won");
  nonNegInt(row.games, "games");
  nonNegInt(row.byes, "byes");
  const base = 10 * row.won;
  if (credit === "none" || row.games === 0) return base;
  // credit in tenths = 10 · byes · won / games, exactly; half-up to an integer: ⌊(2·num + den) / (2·den)⌋
  const num = 10 * row.byes * row.won;
  const den = row.games;
  return base + Math.floor((2 * num + den) / (2 * den));
}

/** The one order (RB7-L1–L5): places by competition ranking. */
export function referenceOrder(rows: readonly RefRow[], credit: ByeCredit = "average"): { id: string; place: number }[] {
  const keyed = rows.map((r) => {
    nonNegInt(r.pointsWon, `${r.id}.pointsWon`);
    nonNegInt(r.pointsConceded, `${r.id}.pointsConceded`);
    nonNegInt(r.matchesWon, `${r.id}.matchesWon`);
    nonNegInt(r.gamesPlayed, `${r.id}.gamesPlayed`);
    nonNegInt(r.byes, `${r.id}.byes`);
    return { id: r.id, k: [referenceCredit({ won: r.pointsWon, games: r.gamesPlayed, byes: r.byes }, credit), r.pointsWon - r.pointsConceded, r.matchesWon] as const };
  });
  const cmp = (a: readonly number[], b: readonly number[]): number => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return b[i]! - a[i]!;
    return 0;
  };
  return keyed
    .map((r) => ({ id: r.id, place: 1 + keyed.filter((o) => cmp(o.k, r.k) < 0).length }))
    .sort((a, b) => a.place - b.place || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
