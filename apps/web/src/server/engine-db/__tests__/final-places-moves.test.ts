// Final places (Option A, review I-1, controller ruling 2026-12-02): the ONE thing that can move a place the card already shows.
//
// The card shows a place the moment an entrant is out (owner ruling 2). Undisturbed play never moves a shown place (final-places.test.ts, every
// prefix). The exception, stated rather than hidden: a LATER DOUBLE WALKOVER (both sides absent, RB6-F5 / R10, `core.forfeit` by "both") on a line
// that is still open, because it takes two more entrants out at once and so re-ranks entrants who were already placed behind them - in a double
// elimination a losers'-bracket exit shared with a line still to come becomes a better place, in a knockout "3rd, shared" becomes "3rd" when the
// other semi-final is walked by both sides. The card then simply updates to the rulebook's new places.
//
// This sweep walks EVERY open line (two seats, not settled) at EVERY prefix of every play, and applies each event the organiser has there: the home
// side withdrawing, the away side withdrawing, and both walking. It asserts, over the whole sweep:
//   (1) a single withdrawal NEVER moves a shown place;
//   (2) every move that does occur comes from a double walkover;
//   (3) after ANY event, every place shown is the place the rulebook's oracle (placesRB6 / bracketProgression.ranks over the played rows, never the
//       reader) gives that entrant in the bracket as it now stands - the update is the rulebook's, not merely "different".
// Every count is reported and zero is a failure (TEST-STRATEGY: anti-vacuity). Badminton is not involved: this is the pure reader over engine rows.
import { describe, expect, it } from "vitest";
import type { BracketFixture } from "@seazn/engine/competition";
import { finalPlacesOf, type FinalPlacesRead } from "@/server/engine-db/competition/final-places";
import { decisionsToEnd, doubleElim, idsOf, knockout, loneFinalist, placesDoubleElim, placesKnockout, playRows, stageOf, type PlayOpts } from "./helpers/final-places-rig";
import type { GeneratedBracket } from "@seazn/engine/scheduling";

const seedOf = (id: string): number => Number(id.slice(1));
const STYLES: Record<string, PlayOpts["choose"]> = {
  chalk: (h, a) => (seedOf(a) < seedOf(h) ? "away" : "home"),
  upset: (h, a) => (seedOf(a) > seedOf(h) ? "away" : "home"),
  mixed: (h, a, d) => ((d * 7 + seedOf(h) + seedOf(a)) % 3 === 0 ? "away" : (d + seedOf(h)) % 2 === 0 ? "home" : seedOf(a) < seedOf(h) ? "away" : "home"),
};

type Kind = "knockout" | "double_elim";
type EventKind = "withdraw-home" | "withdraw-away" | "double-walkover";
const EVENTS: readonly EventKind[] = ["withdraw-home", "withdraw-away", "double-walkover"];

const read = (kind: Kind, n: number, rows: readonly BracketFixture[]): FinalPlacesRead => {
  const r = finalPlacesOf(stageOf(kind, n), rows);
  if (r === null) throw new Error("rig: a knockout / double elimination read answered null");
  return r;
};
/** What the card says about each entrant it shows: the place AND whether it reads "shared" (the chip is "3rd, shared" or "3rd"). */
interface Chip {
  rank: number;
  shared: boolean;
}
const chipText = (c: Chip | undefined): string | undefined => (c === undefined ? undefined : `${c.rank}${c.shared ? ", shared" : ""}`);
const placeOf = (r: FinalPlacesRead): Map<string, Chip> => new Map(r.groups.flatMap((g) => g.holders.map((h) => [h.entrantId, { rank: g.rank, shared: g.shared }] as const)));
const open = (rows: readonly BracketFixture[]): BracketFixture[] => rows.filter((r) => r.status === "scheduled" && r.home !== undefined && r.away !== undefined);
const eventOpts = (kind: EventKind, line: BracketFixture): Pick<PlayOpts, "withdraw" | "doubleWalkover"> =>
  kind === "double-walkover" ? { doubleWalkover: new Set([line.id]) } : { withdraw: new Map([[line.id, kind === "withdraw-home" ? line.home! : line.away!]]) };

interface Move {
  n: number;
  third: boolean;
  reset: boolean;
  style: string;
  prefix: number;
  line: string;
  event: EventKind;
  entrant: string;
  /** The chip before and after, e.g. "3, shared" -> "3". */
  from: string;
  to: string | undefined;
}

interface Tally {
  brackets: number;
  probes: number;
  probesByEvent: Record<EventKind, number>;
  shownBefore: number;
  shownAfter: number;
  /** Shown places NOT compared with the rulebook: a knockout final with one finalist (RB4 names no runner-up). */
  loneUnchecked: number;
  moves: Move[];
}

/** Every open line at every prefix of `gen`, with each event applied; `oracle` is the rulebook's place map for a finished play of the rows. */
function sweepOne(
  tally: Tally,
  kind: Kind,
  n: number,
  gen: GeneratedBracket,
  oracle: (rows: readonly BracketFixture[]) => ReadonlyMap<string, number>,
  meta: { third: boolean; reset: boolean; style: string },
): void {
  const choose = STYLES[meta.style]!;
  const total = decisionsToEnd(gen, { choose });
  tally.brackets++;
  for (let k = 0; k <= total; k++) {
    const base = playRows(gen, { choose, stopAfter: k }).rows;
    const before = placeOf(read(kind, n, base));
    for (const line of open(base)) {
      for (const event of EVENTS) {
        const opts = eventOpts(event, line);
        const after = playRows(gen, { choose, stopAfter: k, ...opts }).rows;
        const shown = placeOf(read(kind, n, after));
        // (3) whatever the card shows after the event is the rulebook's place for the bracket as it now stands. The one case the rulebook cannot
        // name is a knockout final left with ONE finalist (a semi-final both sides walked from: RB4 names no runner-up there): the oracle then
        // places the champion and the semi-final losers only, and any other shown entrant is counted as `loneUnchecked` - reported, not hidden.
        const finished = playRows(gen, { choose, ...opts }).rows;
        const lone = kind === "knockout" && loneFinalist(finished);
        const expected = oracle(finished);
        const multiplicity = (rank: number): number => [...expected.values()].filter((p) => p === rank).length;
        for (const [id, chip] of shown) {
          if (lone && !expected.has(id)) {
            tally.loneUnchecked++;
            continue;
          }
          const where = `n=${n} third=${meta.third} reset=${meta.reset} ${meta.style} prefix ${k} ${event} @${line.id}: ${id}`;
          expect(chip.rank, where).toBe(expected.get(id));
          expect(chip.shared, `${where}: reads shared`).toBe(multiplicity(chip.rank) > 1);
          tally.shownAfter++;
        }
        tally.probes++;
        tally.probesByEvent[event]++;
        for (const [id, was] of before) {
          tally.shownBefore++;
          const now = shown.get(id);
          if (chipText(now) !== chipText(was)) tally.moves.push({ n, ...meta, prefix: k, line: line.id, event, entrant: id, from: chipText(was)!, to: chipText(now) });
        }
      }
    }
  }
}

const emptyTally = (): Tally => ({ brackets: 0, probes: 0, probesByEvent: { "withdraw-home": 0, "withdraw-away": 0, "double-walkover": 0 }, shownBefore: 0, shownAfter: 0, loneUnchecked: 0, moves: [] });

function assertSweep(tally: Tally, what: string): void {
  const singles = tally.moves.filter((m) => m.event !== "double-walkover");
  // (1) single withdrawals NEVER move a shown place.
  expect(singles, `${what}: a single withdrawal moved a shown place`).toEqual([]);
  // (2) every move that does occur comes from a double walkover (stated over the collected list, not inferred from (1)).
  expect(tally.moves.every((m) => m.event === "double-walkover"), `${what}: every move is a double walkover's`).toBe(true);
  // Anti-vacuity: each event was probed, places were shown before and after, and the double walkover really does move places (else (2) says nothing).
  expect(tally.brackets, `${what}: brackets swept`).toBeGreaterThan(0);
  for (const event of EVENTS) expect(tally.probesByEvent[event], `${what}: ${event} probes`).toBeGreaterThan(0);
  expect(tally.shownBefore, `${what}: places shown before an event`).toBeGreaterThan(0);
  expect(tally.shownAfter, `${what}: places shown after an event`).toBeGreaterThan(0);
  expect(tally.moves.length, `${what}: the double walkover moved a shown place somewhere`).toBeGreaterThan(0);
}

describe("a shown place moves only when a double walkover takes two more entrants out (review I-1)", () => {
  it("double elimination, n = 3..16 x reset on/off x 3 styles: every open line x withdraw / double walkover at every prefix", () => {
    const tally = emptyTally();
    for (let n = 3; n <= 16; n++) {
      for (const reset of [true, false]) {
        for (const style of Object.keys(STYLES)) {
          sweepOne(tally, "double_elim", n, doubleElim(n, reset), (rows) => placesDoubleElim(rows, idsOf(n)), { third: false, reset, style });
        }
      }
    }
    assertSweep(tally, "double elimination");
    // The sweep's own sizes are the floor a shrunken sweep must not slip under (a mistyped range would still be green): 14 sizes x 2 x 3 = 84 brackets.
    expect(tally.brackets).toBe(84);
    expect(tally.probes, "probes").toBeGreaterThan(10_000);
  });

  it("single knockout, n = 3..16 +/- a third-place match x 3 styles: the same sweep, including 3rd, shared -> 3rd", () => {
    const tally = emptyTally();
    for (let n = 3; n <= 16; n++) {
      for (const third of n >= 4 ? [false, true] : [false]) {
        for (const style of Object.keys(STYLES)) {
          sweepOne(tally, "knockout", n, knockout(n, third), (rows) => placesKnockout(rows), { third, reset: false, style });
        }
      }
    }
    assertSweep(tally, "single knockout");
    // 14 sizes x 3 styles with a play-off from n = 4 (13 sizes): (14 + 13) x 3 = 81 brackets.
    expect(tally.brackets).toBe(81);
    expect(tally.probes, "probes").toBeGreaterThan(5_000);
    // The review's own knockout case: a shared 3rd that becomes a lone 3rd, the rank unchanged and the chip's wording moved.
    expect(tally.moves.filter((m) => m.from === "3, shared" && m.to === "3").length, "3rd, shared -> 3rd moves seen").toBeGreaterThan(0);
  });
});

describe("the named cases", () => {
  const chalk = STYLES.chalk!;

  it("RB6-R10's own shape (n = 8, no reset): after the first losers' round 1 line, a double walkover on the OTHER one re-ranks the entrant already shown - and the new place is the rulebook's", () => {
    const gen = doubleElim(8, false);
    const base = playRows(gen, { choose: chalk, stopAfter: 8 }).rows; // the winners' side (7 decisions) and the first losers' round 1 line
    expect(base.find((r) => r.id === "lb-r0-i0")!.status, "premise: the first losers' round 1 line is decided").toBe("decided");
    expect(open(base).map((r) => r.id), "premise: the other losers' round 1 line is open (with the round 2 line it can already seat)").toEqual(["lb-r0-i1", "lb-r1-i0"]);
    const walked = { doubleWalkover: new Set(["lb-r0-i1"]) };
    const after = playRows(gen, { choose: chalk, stopAfter: 8, ...walked }).rows;
    const undisturbed = placesDoubleElim(playRows(gen, { choose: chalk }).rows, idsOf(8));
    const rewritten = placesDoubleElim(playRows(gen, { choose: chalk, ...walked }).rows, idsOf(8));
    const count = (m: ReadonlyMap<string, number>, rank: number): number => [...m.values()].filter((p) => p === rank).length;
    const before = placeOf(read("double_elim", 8, base));
    const now = placeOf(read("double_elim", 8, after));
    expect(before.size, "somebody is shown before").toBeGreaterThan(0);
    let moved = 0;
    for (const [id, chip] of before) {
      // Before: the place of the undisturbed finished bracket (RB6-R3: LB round 1 shares 7th between two). After: the walked bracket's (RB6-R10).
      expect(chip, `${id} before`).toEqual({ rank: undisturbed.get(id), shared: count(undisturbed, undisturbed.get(id)!) > 1 });
      expect(now.get(id), `${id} after`).toEqual({ rank: rewritten.get(id), shared: count(rewritten, rewritten.get(id)!) > 1 });
      if (chipText(chip) !== chipText(now.get(id))) moved++;
    }
    expect(moved, "premise: the rulebook DOES move somebody already shown (a test that moves nobody proves nothing)").toBeGreaterThan(0);
  });

  it("a knockout's shared 3rd becomes a lone 3rd when the other semi-final is walked by both sides (n = 8, no play-off)", () => {
    const gen = knockout(8, false);
    const base = playRows(gen, { choose: chalk, stopAfter: 5 }).rows; // four quarter-finals and the first semi-final
    expect(open(base).map((r) => r.id), "premise: the other semi-final is the open line").toEqual(["se-r1-i1"]);
    const walked = { doubleWalkover: new Set(["se-r1-i1"]) };
    const after = playRows(gen, { choose: chalk, stopAfter: 5, ...walked }).rows;
    const undisturbed = placesKnockout(playRows(gen, { choose: chalk }).rows);
    const rewritten = placesKnockout(playRows(gen, { choose: chalk, ...walked }).rows);
    const loser = base.find((r) => r.id === "se-r1-i0")!.loser!;
    expect([undisturbed.get(loser), [...undisturbed.values()].filter((p) => p === 3).length], "oracle: the rulebook shares 3rd between two").toEqual([3, 2]);
    expect([rewritten.get(loser), [...rewritten.values()].filter((p) => p === 3).length], "oracle: with one semi-final walked it is one entrant's 3rd").toEqual([3, 1]);
    expect(placeOf(read("knockout", 8, base)).get(loser)).toEqual({ rank: 3, shared: true });
    expect(placeOf(read("knockout", 8, after)).get(loser)).toEqual({ rank: 3, shared: false });
  });

  it("a double walkover in a quarter-final leaves ONE semi-final loser: the best of the rest is NOT printed as 4th, whatever its seed (n = 6, nothing else played)", () => {
    // n = 6: the two quarter-finals are e3 v e6 and e4 v e5; e1 and e2 have byes. Walking e4 v e5 by both sides puts them out in round 0 - and the
    // rulebook seeds the rest of that round by seed, so "4th" is e3's if e3 loses to e6 and e4's otherwise: it is not decided until e3 v e6 is.
    const gen = knockout(6, false);
    const walked = { doubleWalkover: new Set(["se-r0-i1"]) };
    const upset = STYLES.upset!; // e6 beats e3, so e3 (seed 3) - not e4 - takes the 4th the rulebook names below the semi-finals
    const rows = playRows(gen, { choose: upset, stopAfter: 0, ...walked }).rows;
    expect(rows.find((r) => r.id === "se-r0-i1")!.walkedOver, "premise: the quarter-final was walked by both sides").toBe("both");
    const r = read("knockout", 6, rows);
    expect(r.groups, "nothing is printed: both walked entrants went out BEFORE the semi-finals").toEqual([]);
    // And once the rest is played, the finished card still stops at the semi-finals: 1st, 2nd and the one semi-final loser's 3rd.
    const finished = playRows(gen, { choose: upset, ...walked }).rows;
    const done = read("knockout", 6, finished);
    expect(done.groups.map((g) => g.rank)).toEqual([1, 2, 3]);
    expect(placeOf(done), "and every one of them is the rulebook's").toEqual(
      new Map([...placesKnockout(finished)].filter(([, rank]) => rank <= 3).map(([id, rank]) => [id, { rank, shared: false }])),
    );
  });

  it("a roster entrant who never held a seat (a qualifier who left before the draw) is not printed as a knockout's place, though the engine ranks them last (n = 2 + one)", () => {
    const rows = playRows(knockout(2, false), { choose: chalk }).rows;
    const ghost = "e9";
    const stage = { ...stageOf("knockout", 2), entrants: [...idsOf(2), ghost] };
    const r = finalPlacesOf(stage, rows)!;
    expect(r.entrants, "premise: the roster has three").toBe(3);
    expect(r.groups.map((g) => g.rank), "1st and 2nd only - nobody is placed 3rd for never playing").toEqual([1, 2]);
    expect(placeOf(r).has(ghost)).toBe(false);
  });

  // Truth run 2026-12-02 (RED 4): the same rule on a DOUBLE ELIMINATION. Its printable filter was knockout-only, so a roster entrant who never held a seat
  // was printed LAST with no staff line (exit null). A seat held anywhere in the stage - a home or away side, a winner or a loser of a line - is what
  // "seated" means; the expected set is every entrant the GENERATED bracket seats (the generator's own entrants), never what the reader printed.
  it("a roster entrant who never held a seat is not printed on a double elimination either, mid-stage and finished, with and without a reset (n = 4 + one)", () => {
    const ghost = "e9";
    let reads = 0;
    let partial = 0;
    for (const reset of [false, true]) {
      const gen = doubleElim(4, reset);
      const stage = { ...stageOf("double_elim", 4), entrants: [...idsOf(4), ghost] };
      const seatedByGenerator = new Set(gen.fixtures.flatMap((f) => [f.home, f.away]).filter((id): id is string => id !== undefined));
      expect(seatedByGenerator, "premise: the generator seats exactly the four, never the ghost").toEqual(new Set(idsOf(4)));
      const total = decisionsToEnd(gen, { choose: STYLES.chalk! });
      for (let stopAfter = 0; stopAfter <= total; stopAfter++) {
        const rows = playRows(gen, { choose: STYLES.chalk!, stopAfter }).rows;
        const r = finalPlacesOf(stage, rows)!;
        reads++;
        const printed = r.groups.flatMap((g) => g.holders.map((h) => h.entrantId));
        expect(printed.includes(ghost), `reset ${reset}, after ${stopAfter} decisions: the ghost is not printed`).toBe(false);
        for (const id of printed) expect(seatedByGenerator.has(id), `reset ${reset}, after ${stopAfter}: ${id} held a seat`).toBe(true);
        if (printed.length > 0 && printed.length < 4) partial++;
        if (stopAfter === total) {
          expect(r.complete, "the finished stage is complete").toBe(true);
          expect([...printed].sort(), "positive pair: every entrant who played is printed, once").toEqual(idsOf(4));
          expect(new Map([...placeOf(r)].map(([id, c]) => [id, c.rank])), "and every place is the rulebook's").toEqual(new Map(placesDoubleElim(rows, idsOf(4))));
        }
      }
    }
    expect(reads, "anti-vacuity: prefixes read").toBeGreaterThan(8);
    expect(partial, "anti-vacuity: mid-stage reads that printed some places but not all").toBeGreaterThan(0);
  });
});
