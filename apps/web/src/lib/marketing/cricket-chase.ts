/**
 * The cricket chase behind the product pages' working demo ("one tap, four screens"). A deliberately small model of a
 * second innings, NOT the engine: it exists so a visitor can tap a pad and watch the other screens move, on a public,
 * statically cached page with no match behind it. Pure and immutable; the island in `chase-demo.tsx` holds one of
 * these in state.
 *
 * The over length is a PARAMETER, never an import: it is the engine's declaration, read on the server
 * (cricket-chase-rules.ts) and passed down, because this file ships to the browser and the engine must not.
 */

export type ChaseKey = "0" | "1" | "2" | "3" | "4" | "6" | "wide" | "out";

/**
 * A batter at the crease, by his place in the order (`BATTERS[order]`), with the runs and balls the stream's strip
 * draws beside his name.
 */
export type Batter = { order: number; runs: number; balls: number };
/** One bowler's figures. Every run a bowler concedes here is a bat run or a wide, so the spells always sum to the score. */
export type Spell = { runs: number; wkts: number; balls: number };

/** Made-up names, never a real club's players. The stream strip draws them in capitals, initial first. */
export const BATTERS = ["A. Marlow", "D. Prentiss", "H. Calloway", "J. Whitlock", "S. Draycott", "T. Penhale", "L. Okonjo", "M. Farrant", "R. Quill", "B. Lowther", "C. Vesey"] as const;
export const BOWLERS = ["K. Vance", "P. Renshaw", "E. Dunmore", "G. Ashby", "N. Corrin"] as const;

export type ChaseState = {
  runs: number;
  wkts: number;
  /** Legal balls bowled in the innings. */
  balls: number;
  /** This over's deliveries as the pad's strip shows them ("4", "wd", "W"). */
  over: string[];
  last: string | null;
  /** The batters at the crease, the one facing the next ball first. Two, or the one left when the tenth wicket falls. */
  crease: Batter[];
  /** The batter the last ball got out, with his figures; null after any other ball. */
  lastOut: Batter | null;
  /** The bowler of the over `over` belongs to: an index into `BOWLERS`, one fresh bowler per over. */
  bowler: number;
  /** Every bowler's figures, by index into `BOWLERS`. */
  spells: Spell[];
  history: ChaseState[];
};

export const CHASE = { target: 49, wicketsToFall: 10, overs: 20, opening: { runs: 27, wkts: 2, balls: 19 } } as const;

/** The score, the overs and the crease agree: 27 off the bowlers (9 + 9 + 8 + 1) in 19 balls (6 + 6 + 6 + 1), two wickets (one each to the first two bowlers). */
export function openingChase(): ChaseState {
  return {
    ...CHASE.opening,
    over: ["1"],
    last: null,
    crease: [
      { order: 2, runs: 14, balls: 11 },
      { order: 3, runs: 9, balls: 7 },
    ],
    lastOut: null,
    bowler: 3,
    spells: [
      { runs: 9, wkts: 1, balls: 6 },
      { runs: 9, wkts: 1, balls: 6 },
      { runs: 8, wkts: 0, balls: 6 },
      { runs: 1, wkts: 0, balls: 1 },
      { runs: 0, wkts: 0, balls: 0 },
    ],
    history: [],
  };
}

export function chaseOver(s: ChaseState): "won" | "allOut" | null {
  if (s.runs >= CHASE.target) return "won";
  if (s.wkts >= CHASE.wicketsToFall) return "allOut";
  return null;
}

export function tap(s: ChaseState, key: ChaseKey, ballsPerOver: number): ChaseState {
  if (chaseOver(s)) return s;
  const legal = key !== "wide";
  const mark = key === "wide" ? "wd" : key === "out" ? "W" : key;
  const runs = key === "wide" ? 1 : key === "out" ? 0 : Number(key);
  // The strip belongs to one over: the first delivery after a completed over starts a new one.
  const overDone = s.balls > 0 && s.balls % ballsPerOver === 0 && s.over.some((d) => d !== "wd");
  const wkts = s.wkts + (key === "out" ? 1 : 0);
  const balls = s.balls + (legal ? 1 : 0);
  const bowler = overDone ? (s.bowler + 1) % BOWLERS.length : s.bowler;
  const spells = s.spells.map((sp, i) => (i === bowler ? { runs: sp.runs + runs, wkts: sp.wkts + (key === "out" ? 1 : 0), balls: sp.balls + (legal ? 1 : 0) } : sp));
  // The batter facing takes the runs off the bat (not a wide's) and the ball (not a wide's). A wicket sends the next in
  // to take his place, until there is nobody left to send.
  const [on, ...rest] = s.crease as [Batter, ...Batter[]];
  const faced: Batter = { ...on, runs: on.runs + (key === "wide" || key === "out" ? 0 : runs), balls: on.balls + (legal ? 1 : 0) };
  const incoming: Batter[] = wkts + 1 <= CHASE.wicketsToFall ? [{ order: wkts + 1, runs: 0, balls: 0 }] : [];
  let crease = key === "out" ? [...incoming, ...rest] : [faced, ...rest];
  // The batters cross on an odd number of runs off the bat, and again at the end of an over (both: they are back).
  const odd = key === "1" || key === "3";
  const endsOver = legal && balls % ballsPerOver === 0;
  if (crease.length === 2 && odd !== endsOver) crease = [crease[1]!, crease[0]!];
  return {
    runs: s.runs + runs,
    wkts,
    balls,
    over: [...(overDone ? [] : s.over), mark],
    last: mark,
    crease,
    lastOut: key === "out" ? faced : null,
    bowler,
    spells,
    history: [...s.history, s],
  };
}

export function undo(s: ChaseState): ChaseState {
  return s.history[s.history.length - 1] ?? s;
}

export function oversText(balls: number, ballsPerOver: number): string {
  return `${Math.floor(balls / ballsPerOver)}.${balls % ballsPerOver}`;
}

export function needText(s: ChaseState): { runs: number } {
  return { runs: Math.max(0, CHASE.target - s.runs) };
}

/** The rate the chase now needs, in runs an over (the stream draws it "RRR 2.16"); null with no ball left to score off. */
export function requiredRate(s: ChaseState, ballsPerOver: number): number | null {
  const left = ballsLeft(s, ballsPerOver);
  return left === 0 ? null : (needText(s).runs * ballsPerOver) / left;
}

/** Legal balls left in the chasing side's innings. */
export function ballsLeft(s: ChaseState, ballsPerOver: number): number {
  return Math.max(0, CHASE.overs * ballsPerOver - s.balls);
}

/**
 * What the stream tile announces after the last tap, the way the real overlay does: a boundary or a wicket for the
 * ball itself, and an end-of-over card when that ball was the over's last legal one. Derived from the state alone, so
 * taking a ball back takes its moment back.
 */
export type ChaseMoment = { ball: "six" | "four" | "out" | null; endOfOver: { over: number; runs: number } | null };

const MARK_RUNS = (mark: string) => (mark === "wd" ? 1 : mark === "W" ? 0 : Number(mark));

export function chaseMoment(s: ChaseState, ballsPerOver: number): ChaseMoment {
  const ball = s.last === "6" ? "six" : s.last === "4" ? "four" : s.last === "W" ? "out" : null;
  // A wide is not a ball of the over: only a legal delivery can be the one that ends it.
  const ended = s.last !== null && s.last !== "wd" && s.balls > 0 && s.balls % ballsPerOver === 0;
  return { ball, endOfOver: ended ? { over: s.balls / ballsPerOver, runs: s.over.reduce((n, m) => n + MARK_RUNS(m), 0) } : null };
}
