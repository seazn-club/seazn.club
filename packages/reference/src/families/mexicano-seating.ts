// Model 4 of the W7a reference family (design §6.6): mexicano seating and pairing. Written from the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §5 RB7-B1, B6 = ruling 326; §8 RB7-M2, M3, M4; §2 E3, E5, E6), never
// from engine or app code (R8).
//
// It is handed the places as a STRICT order (L1, with a shared place already split — L6's draw-seed split is the
// caller's), each player's rotation (byes + credited sit-outs + joiner baseline, B9/B10) and the earlier rounds'
// partnerships. What it decides, in the rulebook's words:
//   - B6 (326) n − 4c* sit: the fewest sit-outs so far sit first (B1), and among players tied on sit-outs the LOWEST
//     placed sits. Rank alone never picks sitters.
//   - M2 the players who play, in place order, fill court 1 with places 1–4, court 2 with 5–8, and so on.
//   - M3 on a court of p1 < p2 < p3 < p4: p1+p4 v p2+p3.
//   - M4 if that repeats a partnership from any earlier round, p1+p3 v p2+p4, then p1+p2 v p3+p4; if all three repeat,
//     the fewest repeats, then the earliest shape in that order. A shape's repeats = the earlier OCCURRENCES of its two
//     partnerships: a pair that partnered twice before costs 2 (controller ruling, W7a app PR B Task 3, F2 — M4 exists
//     to minimise how often people re-partner; counting a twice-met pair as 1 would prefer a third partnering of the
//     same two over two different once-met pairs). M4's words alone did not settle it.
import type { Pair } from "./americano-rotation.ts";

export type MexicanoRefusal = "mexicano_needs_four" | "americano_needs_court" | "duplicate_player" | "rotation_missing";

export class MexicanoRefused extends Error {
  readonly reason: MexicanoRefusal;
  constructor(reason: MexicanoRefusal, detail: string) {
    super(`reference mexicano-seating: ${reason} — ${detail}`);
    this.name = "MexicanoRefused";
    this.reason = reason;
  }
}

export interface MexicanoSeatingInput {
  /** The present players, first place first (a strict order). */
  places: readonly string[];
  rotation: ReadonlyMap<string, number>;
  courts: number;
  /** Every partnership of every earlier round that counts. */
  history: readonly Pair[];
}

export interface MexicanoSeating {
  /** In place order. */
  sitters: string[];
  courts: { team1: Pair; team2: Pair }[];
}

const key = (a: string, b: string): string => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

export function referenceMexicanoSeating(input: MexicanoSeatingInput): MexicanoSeating {
  const { places, rotation, courts, history } = input;
  const n = places.length;
  if (n < 4) throw new MexicanoRefused("mexicano_needs_four", `${n} present (RB7-E5, E6)`);
  if (!Number.isInteger(courts) || courts < 1) throw new MexicanoRefused("americano_needs_court", `${courts} courts (RB7-E3)`);
  if (new Set(places).size !== n) throw new MexicanoRefused("duplicate_player", "a player is placed twice");
  for (const p of places) if (!rotation.has(p)) throw new MexicanoRefused("rotation_missing", `${p} has no sit-out count`);

  const cStar = Math.min(courts, Math.floor(n / 4));
  const sit = n - 4 * cStar;
  const placeOf = new Map(places.map((p, i) => [p, i]));
  // B6: fewest sit-outs first, then the lowest placed (the largest place index) first
  const sitOrder = [...places].sort((a, b) => rotation.get(a)! - rotation.get(b)! || placeOf.get(b)! - placeOf.get(a)!);
  const sitting = new Set(sitOrder.slice(0, sit));
  const sitters = places.filter((p) => sitting.has(p));
  const playing = places.filter((p) => !sitting.has(p));

  const met = new Map<string, number>();
  for (const [a, b] of history) met.set(key(a, b), (met.get(key(a, b)) ?? 0) + 1);
  const out: { team1: Pair; team2: Pair }[] = [];
  for (let c = 0; c < cStar; c++) {
    const [p1, p2, p3, p4] = playing.slice(4 * c, 4 * c + 4) as [string, string, string, string];
    const shapes: { team1: Pair; team2: Pair }[] = [
      { team1: [p1, p4], team2: [p2, p3] },
      { team1: [p1, p3], team2: [p2, p4] },
      { team1: [p1, p2], team2: [p3, p4] },
    ];
    const repeats = (s: { team1: Pair; team2: Pair }): number => (met.get(key(...s.team1)) ?? 0) + (met.get(key(...s.team2)) ?? 0);
    let best = shapes[0]!;
    for (const s of shapes) if (repeats(s) < repeats(best)) best = s;
    out.push(best);
  }
  return { sitters, courts: out };
}
