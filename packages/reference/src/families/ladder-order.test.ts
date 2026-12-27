// Model 5 (design §6.6): the ladder order, checked against the RULEBOOK alone (rulebook-W7-americano-mexicano-ladder.md
// §10, RB7-D1..D5, D22..D26, D30, D31). Every expected order is written by hand from the rule's own words; the first
// name is the top rung. One-letter names: A B C D E is a five-rung ladder with A on rung 1.
import { describe, expect, it } from "vitest";
import { LadderRefused, ladderInvariant, ladderOrder } from "./ladder-order.ts";
import type { LadderEvent, LadderOutcome } from "./ladder-order.ts";

const order = (s: string): string[] => s.split(" ");
const beats = (challenger: string, defender: string): LadderEvent => ({ kind: "result", challenger, defender, outcome: "challenger" });
const losesTo = (challenger: string, defender: string): LadderEvent => ({ kind: "result", challenger, defender, outcome: "defender" });
const draws = (challenger: string, defender: string): LadderEvent => ({ kind: "result", challenger, defender, outcome: "draw" });
const join = (entrant: string): LadderEvent => ({ kind: "join", entrant });
const leave = (entrant: string): LadderEvent => ({ kind: "leave", entrant });
const place = (entrant: string, rung: number): LadderEvent => ({ kind: "place", entrant, rung });

const ABCDE = order("A B C D E");

/** The refusal's reason, or "none" — so a test reads the typed reason, not a message. */
const reasonOf = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof LadderRefused) return e.reason;
    throw e;
  }
  return "none";
};

describe("RB7-D3 model 5: the empty cases first", () => {
  it("RB7-D3 an empty log leaves the starting order as it was handed in", () => {
    expect(ladderOrder(ABCDE, [])).toEqual(order("A B C D E"));
  });
  it("RB7-D3 an empty ladder is a ladder: nobody on it, and the first to join takes rung 1", () => {
    expect(ladderOrder([], [])).toEqual([]);
    expect(ladderOrder([], [join("A"), join("B")])).toEqual(order("A B"));
  });
  it("RB7-E12 an invariant over no entrants is refused by name, never a clean verdict over nothing", () => {
    expect(reasonOf(() => ladderInvariant([], []))).toBe("no_entrants");
  });
});

describe("RB7-D1 D2 D5 D31 model 5: what a result does", () => {
  it("RB7-D1 leapfrog: the winning challenger takes the defender's rung, the defender and everyone between drop one", () => {
    // D (4) beats B (2): D takes 2, B drops to 3, C drops to 4; A above and E below are not between them
    expect(ladderOrder(ABCDE, [beats("D", "B")])).toEqual(order("A D B C E"));
    // the whole ladder: E (5) beats A (1)
    expect(ladderOrder(ABCDE, [beats("E", "A")])).toEqual(order("E A B C D"));
  });
  it("RB7-D1 a 1-rung gap is a swap", () => {
    expect(ladderOrder(ABCDE, [beats("C", "B")])).toEqual(order("A C B D E"));
  });
  it("RB7-D2 a defender's win moves nobody", () => {
    expect(ladderOrder(ABCDE, [losesTo("D", "B")])).toEqual(order("A B C D E"));
  });
  it("RB7-D31 a level result moves nobody: the defender holds", () => {
    expect(ladderOrder(ABCDE, [draws("D", "B")])).toEqual(order("A B C D E"));
  });
  it("RB7-D5 a challenger already above the defender at confirmation moves nobody", () => {
    // D is challenging B; before that result lands D beats A and stands on rung 1, above B
    expect(ladderOrder(ABCDE, [beats("D", "A")])).toEqual(order("D A B C E"));
    expect(ladderOrder(ABCDE, [beats("D", "A"), beats("D", "B")])).toEqual(order("D A B C E"));
  });
  it("RB7-D1 an entrant cannot challenge itself: refused by name (assumption as a guard)", () => {
    expect(reasonOf(() => ladderOrder(ABCDE, [beats("B", "B")]))).toBe("self_challenge");
  });
});

describe("RB7-D3 D4 model 5: the order is a replay", () => {
  it("RB7-D3 events apply in confirmation order: the same two results the other way round give another ladder", () => {
    const dBeatsC = beats("D", "C");
    const cBeatsB = beats("C", "B");
    // D takes 3 (A B D C E), then C (4) takes B's 2: B and D drop
    expect(ladderOrder(ABCDE, [dBeatsC, cBeatsB])).toEqual(order("A C B D E"));
    // C takes 2 (A C B D E), then D (4) takes C's 2: C and B drop
    expect(ladderOrder(ABCDE, [cBeatsB, dBeatsC])).toEqual(order("A D C B E"));
  });
  it("RB7-D3 a replay changes neither the starting order nor the log it was handed", () => {
    const start = order("A B C D E");
    const log = [beats("D", "B"), join("F"), place("F", 1), leave("C")];
    const before = JSON.stringify([start, log]);
    // A D B C E, then F joins at 6 and is placed on 1, then C leaves
    expect(ladderOrder(start, log)).toEqual(order("F A D B E"));
    expect(JSON.stringify([start, log])).toBe(before);
  });
  it("RB7-D4 a corrected early result re-derives every later rung, and correcting it twice is the same as once", () => {
    // as first reported: D beats B (A D B C E), then E (5) beats C (4)
    expect(ladderOrder(ABCDE, [beats("D", "B"), beats("E", "C")])).toEqual(order("A D B E C"));
    // corrected: B won, nobody moved, so C still stands on 3 when E beats C — E lands on 3, not 4
    const corrected = [losesTo("D", "B"), beats("E", "C")];
    expect(ladderOrder(ABCDE, corrected)).toEqual(order("A B E C D"));
    expect(ladderOrder(ABCDE, corrected)).toEqual(order("A B E C D"));
    // and corrected back, the first ladder returns
    expect(ladderOrder(ABCDE, [beats("D", "B"), beats("E", "C")])).toEqual(order("A D B E C"));
  });
});

describe("RB7-D22 D23 D24 D25 D26 model 5: joins, placements and leaves", () => {
  it("RB7-D22 a newcomer takes the bottom rung, and can win as challenger or lose the rung as challenged", () => {
    expect(ladderOrder(ABCDE, [join("F")])).toEqual(order("A B C D E F"));
    expect(ladderOrder(ABCDE, [join("F"), beats("F", "D")])).toEqual(order("A B C F D E"));
    // challenged by G, who joined after F
    expect(ladderOrder(ABCDE, [join("F"), join("G"), beats("G", "F")])).toEqual(order("A B C D E G F"));
  });
  it("RB7-D23 the organiser places a newcomer at any rung, and everyone from that rung down shifts one", () => {
    expect(ladderOrder(ABCDE, [join("F"), place("F", 3)])).toEqual(order("A B F C D E"));
    expect(ladderOrder(ABCDE, [join("F"), place("F", 1)])).toEqual(order("F A B C D E"));
    expect(ladderOrder(ABCDE, [join("F"), place("F", 6)])).toEqual(order("A B C D E F")); // the rung it already holds
  });
  it("RB7-D23 a second placement counts from the ladder as it stands: the rung named is the rung held after it", () => {
    // F on 2 (A F B C D E), then moved down to 4: B and C close up, F stands on 4
    expect(ladderOrder(ABCDE, [join("F"), place("F", 2), place("F", 4)])).toEqual(order("A B C F D E"));
  });
  it("RB7-D23 D30 a rung that is not on the ladder is refused by name: it would leave a gap", () => {
    for (const rung of [0, -1, 7, 2.5, Number.NaN]) {
      expect(reasonOf(() => ladderOrder(ABCDE, [join("F"), place("F", rung)])), `rung ${rung}`).toBe("rung_out_of_range");
    }
    expect(reasonOf(() => ladderOrder(ABCDE, [place("F", 1)]))).toBe("not_on_ladder");
  });
  it("RB7-D24 a leaver is removed and everyone below moves up one", () => {
    expect(ladderOrder(ABCDE, [leave("B")])).toEqual(order("A C D E"));
    expect(ladderOrder(ABCDE, [leave("A")])).toEqual(order("B C D E"));
    expect(ladderOrder(ABCDE, [leave("E")])).toEqual(order("A B C D"));
  });
  it("RB7-D24 the leaver's played results stand: D keeps the rung won from B after B leaves", () => {
    // D beats B (A D B C E), then B leaves. Were the result undone with B, C would stand above D (A C D E).
    expect(ladderOrder(ABCDE, [beats("D", "B"), leave("B")])).toEqual(order("A D C E"));
  });
  it("RB7-D24 D26 a result naming someone not on the ladder moves nobody, from either side", () => {
    // B left with D's challenge open: no walkover for D, whoever the late result says won
    for (const challenger of ["A", "C", "D", "E"]) {
      expect(ladderOrder(ABCDE, [leave("B"), beats(challenger, "B")]), `${challenger} v B, who left`).toEqual(order("A C D E"));
    }
    expect(ladderOrder(ABCDE, [leave("D"), beats("D", "B")])).toEqual(order("A B C E"));
    expect(ladderOrder(ABCDE, [leave("B"), leave("D"), beats("D", "B")])).toEqual(order("A C E"));
  });
  it("RB7-D25 a returning player re-joins at the bottom, not on the old rung, and can be placed", () => {
    expect(ladderOrder(ABCDE, [leave("B"), join("B")])).toEqual(order("A C D E B"));
    expect(ladderOrder(ABCDE, [leave("B"), join("B"), place("B", 2)])).toEqual(order("A B C D E"));
  });
  it("RB7-D30 nobody holds two rungs: a second join, a repeated starting name and a leaver who is not there are refused", () => {
    expect(reasonOf(() => ladderOrder(ABCDE, [join("C")]))).toBe("already_on_ladder");
    expect(reasonOf(() => ladderOrder(order("A B A"), []))).toBe("already_on_ladder");
    expect(reasonOf(() => ladderOrder(ABCDE, [leave("B"), leave("B")]))).toBe("not_on_ladder");
  });
});

describe("RB7-D30 model 5: the ladder is a permutation of the live entrants", () => {
  it("RB7-D30 a whole ladder holds, whatever the order, and says how many entrants it checked", () => {
    expect(ladderInvariant(order("C A B"), order("A B C"))).toEqual({ holds: true, missing: [], duplicates: [], strangers: [], checked: 3 });
  });
  it("RB7-D30 each breach is named: a live entrant with no rung, one on two rungs, a stranger on a rung", () => {
    expect(ladderInvariant(order("A C"), order("A B C"))).toEqual({ holds: false, missing: ["B"], duplicates: [], strangers: [], checked: 3 });
    expect(ladderInvariant(order("A B B B C"), order("A B C"))).toEqual({ holds: false, missing: [], duplicates: ["B"], strangers: [], checked: 3 });
    expect(ladderInvariant(order("A B X C"), order("A B C"))).toEqual({ holds: false, missing: [], duplicates: [], strangers: ["X"], checked: 4 });
    // the right number of rungs, and still not the live entrants: a leaver kept where a newcomer is due
    expect(ladderInvariant(order("A B X"), order("A B C"))).toEqual({ holds: false, missing: ["C"], duplicates: [], strangers: ["X"], checked: 4 });
  });
  it("RB7-D30 an empty ladder with live entrants has lost them all; a ladder with nobody live is all strangers", () => {
    expect(ladderInvariant([], order("A B"))).toEqual({ holds: false, missing: ["A", "B"], duplicates: [], strangers: [], checked: 2 });
    expect(ladderInvariant(order("A B"), [])).toEqual({ holds: false, missing: [], duplicates: [], strangers: ["A", "B"], checked: 2 });
  });

  const OUTCOMES: readonly LadderOutcome[] = ["challenger", "defender", "draw"];
  const RESULTS: readonly { challenger: string; defender: string; outcome: LadderOutcome }[] = ABCDE.flatMap((challenger) =>
    ABCDE.filter((defender) => defender !== challenger).flatMap((defender) => OUTCOMES.map((outcome) => ({ challenger, defender, outcome }))),
  );

  it("RB7-D30 D1 D2 D5 D31 sweep: every ordered pair × 3 outcomes on five rungs (5·4·3 = 60) keeps the permutation, and only an upward win moves anyone", () => {
    let checked = 0;
    let moved = 0;
    for (const r of RESULTS) {
      const label = `${r.challenger} v ${r.defender}: ${r.outcome}`;
      const after = ladderOrder(ABCDE, [{ kind: "result", ...r }]);
      expect(ladderInvariant(after, ABCDE), label).toMatchObject({ holds: true, checked: 5 });
      const climbs = r.outcome === "challenger" && ABCDE.indexOf(r.challenger) > ABCDE.indexOf(r.defender);
      if (climbs) {
        moved++;
        // D1: the challenger on the defender's old rung, and nobody else overtakes anybody
        expect(after.indexOf(r.challenger), label).toBe(ABCDE.indexOf(r.defender));
        expect(after.filter((x) => x !== r.challenger), label).toEqual(ABCDE.filter((x) => x !== r.challenger));
      } else {
        expect(after, label).toEqual(ABCDE);
      }
      checked++;
    }
    expect(checked).toBe(60);
    expect(moved).toBe(10); // of the 20 ordered pairs, the 4+3+2+1 whose challenger stands below the defender
  });

  it("RB7-D30 sweep: join, place on each of 6 rungs, any of the 60 results, the defender leaves and returns — the permutation holds after every event (6·60·5 = 1800)", () => {
    let checked = 0;
    let entrants = 0;
    for (let rung = 1; rung <= 6; rung++) {
      for (const r of RESULTS) {
        const log: LadderEvent[] = [join("F"), place("F", rung), { kind: "result", ...r }, leave(r.defender), join(r.defender)];
        const all = order("A B C D E F");
        const live = [all, all, all, all.filter((x) => x !== r.defender), all];
        for (let n = 1; n <= log.length; n++) {
          const v = ladderInvariant(ladderOrder(ABCDE, log.slice(0, n)), live[n - 1]!);
          expect(v, `rung ${rung}, ${r.challenger} v ${r.defender}: ${r.outcome}, after event ${n}`).toMatchObject({ holds: true, missing: [], duplicates: [], strangers: [] });
          entrants += v.checked;
          checked++;
        }
        expect(ladderOrder(ABCDE, log).at(-1)).toBe(r.defender); // D25: back at the bottom, whatever came before
      }
    }
    expect(checked).toBe(1800);
    expect(entrants).toBe(360 * (6 + 6 + 6 + 5 + 6)); // 360 logs, five live entrants only while the defender is away
  });
});
