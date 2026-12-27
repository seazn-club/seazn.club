// Ladder order by replay (rulebook W7 §10, rows RB7-D1…D5, D22…D25, D30, D31).
// Every expected order below is worked out by hand from the rulebook row its
// title names; none is computed with the module under test. A title without a
// row id is the app's own rule. The starting order is handed to the module, so
// how it is built (RB7-D6) is not covered here.
import { describe, expect, it } from "vitest";
import { LadderReplayError, replayLadder, rungOf, type LadderEvent } from "@/lib/ladder/replay";

/** Rung 1 first. Frozen, so a replay that writes to its input throws. */
const START: readonly string[] = Object.freeze(["A", "B", "C", "D", "E"]);

const result = (
  challenger: string,
  defender: string,
  outcome: "challenger" | "defender" | "draw" = "challenger",
): LadderEvent => ({ kind: "result", challenger, defender, outcome });
const place = (entrant: string, rung: number): LadderEvent => ({ kind: "place", entrant, rung });
const join = (entrant: string): LadderEvent => ({ kind: "join", entrant });
const leave = (entrant: string): LadderEvent => ({ kind: "leave", entrant });

describe("replayLadder", () => {
  it("RB7-D1 a challenger one rung below who wins swaps with the defender", () => {
    expect(replayLadder(START, [result("C", "B")])).toEqual(["A", "C", "B", "D", "E"]);
  });

  it("RB7-D1 a challenger three rungs below takes the rung; the defender and everyone between drop one", () => {
    const order = replayLadder(START, [result("E", "B")]);
    expect(order).toEqual(["A", "E", "B", "C", "D"]);
    expect(rungOf(order, "E")).toBe(2);
    expect(rungOf(order, "B")).toBe(3);
  });

  it("RB7-D2 a defender's win moves nobody", () => {
    expect(replayLadder(START, [result("E", "B", "defender")])).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("RB7-D31 a level result moves nobody", () => {
    expect(replayLadder(START, [result("E", "B", "draw")])).toEqual(["A", "B", "C", "D", "E"]);
  });

  it("RB7-D5 a challenger who is already above the defender at confirmation moves nobody", () => {
    // C challenged both A and B from rung 3. The win over A is confirmed first,
    // so C is on rung 1 when the win over B arrives.
    expect(replayLadder(START, [result("C", "A"), result("C", "B")])).toEqual([
      "C",
      "A",
      "B",
      "D",
      "E",
    ]);
  });

  it("RB7-D22 a newcomer joins on the bottom rung; joining twice changes nothing", () => {
    expect(replayLadder(START, [join("F")])).toEqual(["A", "B", "C", "D", "E", "F"]);
    expect(replayLadder(START, [join("F"), join("F"), join("B")])).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
    ]);
  });

  it("RB7-D23 a placed newcomer takes the rung and everyone from it down shifts one", () => {
    expect(replayLadder(START, [join("F"), place("F", 2)])).toEqual(["A", "F", "B", "C", "D", "E"]);
  });

  it("clamps a whole rung off either end of the ladder to the nearest real rung", () => {
    expect(replayLadder(START, [join("F"), place("F", 0)])).toEqual(["F", "A", "B", "C", "D", "E"]);
    expect(replayLadder(START, [join("F"), place("F", 99)])).toEqual([
      "A",
      "B",
      "C",
      "D",
      "E",
      "F",
    ]);
  });

  it("leaves the order alone when the placed entrant is not on the ladder", () => {
    // Never joined.
    expect(replayLadder(START, [place("F", 2)])).toEqual(["A", "B", "C", "D", "E"]);
    // Left: only a join brings them back (RB7-D25), a placement does not.
    expect(replayLadder(START, [leave("B"), place("B", 1)])).toEqual(["A", "C", "D", "E"]);
  });

  it("refuses a placement whose rung is not a whole number", () => {
    const bad: readonly unknown[] = [undefined, null, Number.NaN, "2", 2.5];
    let checked = 0;
    for (const rung of bad) {
      // One entrant on the ladder and one not: neither hides a bad rung.
      for (const entrant of ["E", "F"]) {
        const event = { kind: "place", entrant, rung } as unknown as LadderEvent;
        expect(() => replayLadder(START, [event]), `${entrant} at ${String(rung)}`).toThrow(
          LadderReplayError,
        );
        checked += 1;
      }
    }
    expect(checked).toBe(10);
  });

  it("refuses a result whose outcome is unknown", () => {
    const bad: readonly unknown[] = [undefined, null, "void", "Challenger"];
    let checked = 0;
    for (const outcome of bad) {
      // One challenger on the ladder and one not: neither hides a bad outcome.
      for (const challenger of ["E", "F"]) {
        const event = { kind: "result", challenger, defender: "B", outcome } as unknown as LadderEvent;
        expect(() => replayLadder(START, [event]), `${challenger}, ${String(outcome)}`).toThrow(
          LadderReplayError,
        );
        checked += 1;
      }
    }
    expect(checked).toBe(8);
  });

  it("refuses an event of an unknown kind", () => {
    const event = { kind: "swap", entrant: "B" } as unknown as LadderEvent;
    expect(() => replayLadder(START, [event])).toThrow(LadderReplayError);
    expect(() => replayLadder(START, [event])).toThrow(/swap/);
  });

  it("RB7-D24 a leaver is removed, those below move up, and their played result stands", () => {
    const won = [result("E", "B"), leave("E")];
    // E's win pushed B, C and D down one; with E gone they move back up.
    expect(replayLadder(START, won)).toEqual(["A", "B", "C", "D"]);
    // D passed B before B left: D keeps the rung it won.
    const beaten = [result("D", "B"), leave("B")];
    expect(replayLadder(START, beaten)).toEqual(["A", "D", "C", "E"]);
    // A result that names somebody who has left moves nobody, on either side.
    expect(
      replayLadder(START, [...beaten, result("E", "B"), result("B", "A"), leave("B")]),
    ).toEqual(["A", "D", "C", "E"]);
  });

  it("RB7-D25 a returning player joins again on the bottom rung", () => {
    expect(replayLadder(START, [leave("B"), join("B")])).toEqual(["A", "C", "D", "E", "B"]);
  });

  it("RB7-D4 correcting an early result re-derives every later rung, and doing it twice is idempotent", () => {
    const later = [result("E", "C"), result("D", "B"), result("C", "E")];
    // As first confirmed: C beats B  -> A C B D E, E beats C -> A E C B D,
    //                     D beats B  -> A E C D B, C beats E -> A C E D B.
    const confirmed = [result("C", "B"), ...later];
    // Corrected to B's win: nobody -> A B C D E, E beats C -> A B E C D,
    //                     D beats B  -> A D B E C, C beats E -> A D B C E.
    const corrected = [result("C", "B", "defender"), ...later];

    const before = replayLadder(START, confirmed);
    const after = replayLadder(START, corrected);
    expect(before).toEqual(["A", "C", "E", "D", "B"]);
    expect(after).toEqual(["A", "D", "B", "C", "E"]);
    // D was in neither side of the corrected match and still moves.
    expect([rungOf(before, "D"), rungOf(after, "D")]).toEqual([4, 2]);

    expect(replayLadder(START, confirmed)).toEqual(["A", "C", "E", "D", "B"]);
    expect(replayLadder(START, corrected)).toEqual(["A", "D", "B", "C", "E"]);
  });

  it("RB7-D30 the order is a permutation of the live entrants after every prefix of a mixed log", () => {
    // `live` is who should be on the ladder once that event is in, by hand.
    const script: readonly { event: LadderEvent; live: string }[] = [
      { event: result("D", "B"), live: "ABCDE" }, //              A D B C E
      { event: join("F"), live: "ABCDEF" }, //                    A D B C E F
      { event: place("F", 2), live: "ABCDEF" }, //                A F D B C E
      { event: result("E", "F"), live: "ABCDEF" }, //             A E F D B C
      { event: leave("D"), live: "ABCEF" }, //                    A E F B C
      { event: result("C", "A", "draw"), live: "ABCEF" }, //      A E F B C
      { event: result("B", "E", "defender"), live: "ABCEF" }, //  A E F B C
      { event: join("D"), live: "ABCDEF" }, //                    A E F B C D
      { event: result("C", "A"), live: "ABCDEF" }, //             C A E F B D
      { event: leave("F"), live: "ABCDE" }, //                    C A E B D
    ];
    const events = script.map((step) => step.event);

    let checked = 0;
    for (let n = 1; n <= script.length; n += 1) {
      const order = replayLadder(START, events.slice(0, n));
      expect([...order].sort().join(""), `after event ${n}`).toBe(script[n - 1]!.live);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
    expect(checked).toBe(10);
    expect(replayLadder(START, events)).toEqual(["C", "A", "E", "B", "D"]);
  });

  it("RB7-D30 a starting order that names an entrant twice is refused; an empty one is an empty ladder", () => {
    expect(() => replayLadder(["A", "B", "A"], [])).toThrow(LadderReplayError);
    expect(() => replayLadder(["A", "B", "A"], [])).toThrow(/duplicate.*A/i);
    expect(replayLadder([], [])).toEqual([]);
    expect(rungOf([], "A")).toBeNull();
  });
});
