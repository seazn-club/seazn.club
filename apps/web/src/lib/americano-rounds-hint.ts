// W7a app PR B Task 10 (RB7-A3, A5a, A6; R24 pick 4 "A", owner 332): what a number of americano rounds gives, in plain words, under the
// settings card's Rounds stepper - "11 rounds: everyone partners everyone once"; fewer: no pair repeats but some pairs never meet; more:
// some pairs repeat.
//
// Read off the ENGINE's own draw, never a table typed here: the same `generateAmericano` Generate calls, over `players` stand-ins on the
// stage's courts, long enough to show both facts the sentence needs -
//  - `fullLength`: the round at which every pair of players has partnered (RB7-A3: n − 1 or n on an exact whist size with enough courts;
//    never, otherwise - then no length is "everyone once");
//  - `repeatFreeRounds`: how many rounds come before the first round the engine marks `partner_repeat` (RB7-A6: every prefix of an exact
//    schedule is repeat-free; RB7-A5a: the 325 bar otherwise).
// Labels are irrelevant to both counts (the draw is an index schedule relabelled by the seed), so the stand-ins and the seed are fixed.
//
// No `server-only`: the panel computes it as the stepper moves.
import { AMERICANO_MAX_PLAYERS, generateAmericano } from "@seazn/engine/scheduling";

export interface AmericanoRoundsShape {
  /** Rounds at which every pair has partnered exactly once; null when no length does (not an exact whist size, or too few courts). */
  readonly fullLength: number | null;
  /** Rounds drawn before any partnership repeats. */
  readonly repeatFreeRounds: number;
}

export type AmericanoRoundsHint = "full" | "short" | "long";

const shapes = new Map<string, AmericanoRoundsShape | null>();

/** The draw's shape for `players` on `courts`, or null when the engine draws nothing for it (under 4 players, no court, past the cap). */
export function americanoRoundsShape(players: number, courts: number): AmericanoRoundsShape | null {
  const key = `${players}/${courts}`;
  if (shapes.has(key)) return shapes.get(key)!;
  let shape: AmericanoRoundsShape | null = null;
  if (Number.isInteger(players) && Number.isInteger(courts) && players >= 4 && players <= AMERICANO_MAX_PLAYERS && courts >= 1) {
    const ids = Array.from({ length: players }, (_, i) => `p${String(i).padStart(2, "0")}`);
    // Long enough to be sure of both facts: past ⌈pairs ÷ partnerships a round⌉ rounds every pair has met or one has repeated
    // (pigeonhole), so one round more always shows a repeat.
    const allPairs = (players * (players - 1)) / 2;
    const perRound = 2 * Math.min(courts, Math.floor(players / 4));
    const rounds = generateAmericano(ids, { courtCount: courts, rounds: Math.ceil(allPairs / perRound) + 1, drawSeed: 1 });
    const met = new Set<string>();
    let fullLength: number | null = null;
    let repeatFreeRounds = rounds.length;
    rounds.forEach((round, i) => {
      if (repeatFreeRounds === rounds.length && round.warnings.includes("partner_repeat")) repeatFreeRounds = i;
      for (const m of round.matches) for (const [a, b] of [m.team1, m.team2]) met.add(a < b ? `${a}|${b}` : `${b}|${a}`);
      if (fullLength === null && repeatFreeRounds === rounds.length && met.size === allPairs) fullLength = i + 1;
    });
    shape = { fullLength, repeatFreeRounds };
  }
  shapes.set(key, shape);
  return shape;
}

/** Which plain-words line `rounds` earns: exactly the full length is "full"; within the repeat-free rounds (and short of the full
 *  length) "short"; past them "long". */
export function americanoRoundsHint(shape: AmericanoRoundsShape, rounds: number): AmericanoRoundsHint {
  if (shape.fullLength !== null && rounds === shape.fullLength) return "full";
  if (rounds <= shape.repeatFreeRounds && (shape.fullLength === null || rounds < shape.fullLength)) return "short";
  return "long";
}
