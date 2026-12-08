// Model 2 of the W7a reference family (design §6.6): bye fairness. Written from the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §5 RB7-B1, B2, B7, B9, B10), never from engine or app code (R8).
//
// What it decides, in the rulebook's words:
//   - B1 even rotation: after EVERY round, max − min of the per-player count over the players present that round is
//     ≤ 1. The count is the rotation: byes (seats withheld) plus the carried baseline — a late joiner's B9 baseline
//     and any credited sit-out (B10), both of which count as a sit-out for rotation. `maxGap` is the worst gap over
//     every prefix.
//   - B7 a missed round (the player is not present) is neither a bye nor in that round's gap.
//   - B2 expected byes after R rounds, all present: ⌊R(n − 4c*)/n⌋ or ⌈R(n − 4c*)/n⌉ (`expectedByes`).
//   - B9 a late joiner's count starts at the present field's minimum at the moment of joining (`joinerBaseline`).
import type { RefRound } from "./americano-rotation.ts";

export type ByeRefusal = "no_rounds" | "not_present";

export class ByeRefused extends Error {
  readonly reason: ByeRefusal;
  constructor(reason: ByeRefusal, detail: string) {
    super(`reference americano-byes: ${reason} — ${detail}`);
    this.name = "ByeRefused";
    this.reason = reason;
  }
}

export interface ByeVerdict {
  /** The largest max − min of the rotation over the present field, after any round. */
  maxGap: number;
  /** Byes (seats withheld) per player over these rounds; the baseline is not a bye (B7) and is not included. */
  perPlayer: Map<string, number>;
  checkedRounds: number;
}

/** `present(r)` is the field of round r (1-based); `baseline` the carried rotation (B9, B10), absent = 0. */
export function byeVerdict(rounds: readonly RefRound[], present: (round: number) => readonly string[], baseline: ReadonlyMap<string, number>): ByeVerdict {
  if (rounds.length === 0) throw new ByeRefused("no_rounds", "zero rounds checked is no verdict (RB7-E12)");
  const perPlayer = new Map<string, number>();
  let maxGap = 0;
  rounds.forEach((r, i) => {
    const field = present(i + 1);
    const here = new Set(field);
    const seated = r.matches.flatMap((m) => [...m.team1, ...m.team2]);
    for (const x of [...seated, ...r.byes]) if (!here.has(x)) throw new ByeRefused("not_present", `round ${i + 1}: ${x} is placed but not present`);
    for (const x of field) if (!perPlayer.has(x)) perPlayer.set(x, 0);
    for (const b of r.byes) perPlayer.set(b, perPlayer.get(b)! + 1);
    const rot = field.map((x) => (baseline.get(x) ?? 0) + perPlayer.get(x)!);
    if (rot.length > 0) maxGap = Math.max(maxGap, Math.max(...rot) - Math.min(...rot));
  });
  return { maxGap, perPlayer, checkedRounds: rounds.length };
}

/** RB7-B2: the byes each player owes after R rounds with everyone present throughout. */
export function expectedByes(n: number, courts: number, rounds: number): { min: number; max: number } {
  const sit = n - 4 * Math.min(courts, Math.floor(n / 4));
  return { min: Math.floor((rounds * sit) / n), max: Math.ceil((rounds * sit) / n) };
}

/** RB7-B9: a joiner's starting count — the present field's minimum rotation; 0 for an empty field. */
export function joinerBaseline(present: ReadonlyMap<string, number>): number {
  const v = [...present.values()];
  return v.length === 0 ? 0 : Math.min(...v);
}
