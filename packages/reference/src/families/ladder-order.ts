// Model 5 of the W7 reference family (design §6.6): the ladder order. Written from the RULEBOOK alone
// (rulebook-W7-americano-mexicano-ladder.md §10 RB7-D1–D5, D22–D26, D30, D31; §2 E12), never from engine or app
// code (R8).
//
// It is handed the starting order (top rung first) and the confirmed events, in confirmation order. What it decides,
// in the rulebook's words:
//   - D3 the order is derived: the starting order plus a replay of the events. Nothing is remembered between calls, so
//     D4 follows — a corrected result is a corrected log, and every later rung is re-derived.
//   - D1 leapfrog: a challenger who wins takes the defender's rung, and the defender plus everyone between drops one.
//     A walkover is a result with a winner (D16).
//   - D2, D31 a defender's win or a level result moves nobody. D5 a challenger already above the defender when the
//     result is confirmed moves nobody.
//   - D22, D25 a newcomer and a returning player take the bottom rung. D23 a placed entrant takes the rung named, and
//     everyone from that rung down shifts one.
//   - D24 a leaver is removed and everyone below moves up one; their played results stand, being earlier in the log.
//     D26 a challenge with someone who has left wins nothing: a result naming anyone not on the ladder moves nobody.
//   - D30 after any event the ladder is a permutation of the live entrants (`ladderInvariant`).
//
// What it does not decide, because the log does not say: who is seeded where (D6: the starting order is handed in),
// and whether an event was allowed when it was made (the range and limits of D14–D19, and D23's "before their first
// match"). It replays the events that were confirmed.

export type LadderRefusal = "already_on_ladder" | "not_on_ladder" | "rung_out_of_range" | "self_challenge" | "no_entrants";

export class LadderRefused extends Error {
  readonly reason: LadderRefusal;
  constructor(reason: LadderRefusal, detail: string) {
    super(`reference ladder-order: ${reason} — ${detail}`);
    this.name = "LadderRefused";
    this.reason = reason;
  }
}

/** Who won: the challenger, the defender, or nobody (D31). */
export type LadderOutcome = "challenger" | "defender" | "draw";

export type LadderEvent =
  | { kind: "result"; challenger: string; defender: string; outcome: LadderOutcome }
  /** `rung` is 1-based, 1 the top: the rung the entrant holds after the placement. */
  | { kind: "place"; entrant: string; rung: number }
  | { kind: "join"; entrant: string }
  | { kind: "leave"; entrant: string };

/** Off the rung they hold (everyone below closes up), then onto `rung` (everyone from it down shifts one). */
function moveTo(ladder: string[], entrant: string, rung: number): void {
  ladder.splice(ladder.indexOf(entrant), 1);
  ladder.splice(rung - 1, 0, entrant);
}

/** RB7-D3: the ladder, top rung first, after replaying `events` (in confirmation order) over `startingOrder`. */
export function ladderOrder(startingOrder: readonly string[], events: readonly LadderEvent[]): string[] {
  const ladder: string[] = [];
  const join = (entrant: string): void => {
    if (ladder.includes(entrant)) throw new LadderRefused("already_on_ladder", `${entrant} would hold two rungs (RB7-D30)`);
    ladder.push(entrant);
  };
  /** The 1-based rung, or a refusal for an entrant who holds none. */
  const rungOf = (entrant: string, doing: string): number => {
    const i = ladder.indexOf(entrant);
    if (i < 0) throw new LadderRefused("not_on_ladder", `${entrant} has no rung to ${doing}`);
    return i + 1;
  };

  for (const entrant of startingOrder) join(entrant);
  for (const e of events) {
    switch (e.kind) {
      case "join":
        join(e.entrant);
        break;
      case "leave":
        ladder.splice(rungOf(e.entrant, "leave") - 1, 1);
        break;
      case "place":
        rungOf(e.entrant, "be placed from");
        if (!Number.isInteger(e.rung) || e.rung < 1 || e.rung > ladder.length) {
          throw new LadderRefused("rung_out_of_range", `rung ${e.rung} of a ladder of ${ladder.length} (RB7-D30: no gap)`);
        }
        moveTo(ladder, e.entrant, e.rung);
        break;
      case "result": {
        if (e.challenger === e.defender) throw new LadderRefused("self_challenge", `${e.challenger} is both challenger and defender`);
        const challenger = ladder.indexOf(e.challenger);
        const defender = ladder.indexOf(e.defender);
        if (challenger < 0 || defender < 0) break; // D24, D26
        if (e.outcome !== "challenger") break; // D2, D31
        if (challenger < defender) break; // D5
        moveTo(ladder, e.challenger, defender + 1); // D1
        break;
      }
    }
  }
  return ladder;
}

export interface LadderVerdict {
  /** RB7-D30: every live entrant on exactly one rung, and nobody else on any. */
  holds: boolean;
  /** Live entrants with no rung (the gap). */
  missing: string[];
  /** Entrants on more than one rung. */
  duplicates: string[];
  /** Entrants on a rung who are not live. */
  strangers: string[];
  /** Distinct entrants looked at, on the ladder or live. */
  checked: number;
}

/** RB7-D30: is `order` a permutation of the live entrants? Nobody at all is no verdict (RB7-E12). */
export function ladderInvariant(order: readonly string[], liveEntrants: readonly string[]): LadderVerdict {
  const rungs = new Map<string, number>();
  for (const x of order) rungs.set(x, (rungs.get(x) ?? 0) + 1);
  const live = new Set(liveEntrants);
  const checked = new Set([...order, ...liveEntrants]).size;
  if (checked === 0) throw new LadderRefused("no_entrants", "zero entrants checked is no verdict (RB7-E12)");
  const missing = [...live].filter((x) => !rungs.has(x));
  const duplicates = [...rungs].filter(([, n]) => n > 1).map(([x]) => x);
  const strangers = [...rungs.keys()].filter((x) => !live.has(x));
  return { holds: missing.length + duplicates.length + strangers.length === 0, missing, duplicates, strangers, checked };
}
