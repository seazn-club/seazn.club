// Final places (Option A, owner 2026-12-02): the ONE reader of a bracket's places, as the stage plays - `finalPlacesOf` over the
// engine's `BracketStage` / `BracketFixture[]` (what `readBracketStage` builds from the stored rows).
//
// EXPECTED VALUES come from the rulebook's oracles (`placesRB6`, `bracketProgression.ranks`, packages/reference) fed the EXITS read off
// the played rows (helpers/final-places-rig.ts) - never from `bracketRanks`, `completeBracketStage` or the reader itself. Every sweep
// reports how many items it checked, and zero is a failure (TEST-STRATEGY 2).
//
// STATES covered: the empty bracket; nothing out yet; mid-stage prefixes (every shown place must be the place the finished bracket
// gives that entrant - in undisturbed play and after a single withdrawal the reader never shows a place that later moves; the one exception,
// a later double walkover, is final-places-moves.test.ts's); finished, reset played and reset not needed; a vacant title;
// a withdrawal; a knockout with and without a play-off, with byes; a second call; a bracket the engine cannot rank (withheld, never thrown).
import { describe, expect, it } from "vitest";
import { isBracketStageComplete, type BracketFixture } from "@seazn/engine/competition";
import { finalPlacesOf, withoutExits, type FinalPlacesRead } from "@/server/engine-db/competition/final-places";
import {
  decisionsToEnd,
  doubleElim,
  idsOf,
  knockout,
  placesDoubleElim,
  placesKnockout,
  playRows,
  stageOf,
  type PlayOpts,
} from "./helpers/final-places-rig";

const seedOf = (id: string): number => Number(id.slice(1));
/** Three play styles: the favourite wins everything, the underdog wins everything, and a fixed mixed order that sends the grand final to the
 *  LOSERS' champion sometimes (so a reset is owed and played in some of the brackets). */
const STYLES: Record<string, PlayOpts["choose"]> = {
  chalk: (h, a) => (seedOf(a) < seedOf(h) ? "away" : "home"),
  upset: (h, a) => (seedOf(a) > seedOf(h) ? "away" : "home"),
  mixed: (h, a, d) => ((d * 7 + seedOf(h) + seedOf(a)) % 3 === 0 ? "away" : (d + seedOf(h)) % 2 === 0 ? "home" : seedOf(a) < seedOf(h) ? "away" : "home"),
};

const placeOf = (read: FinalPlacesRead): Map<string, number> => new Map(read.groups.flatMap((g) => g.holders.map((h) => [h.entrantId, g.rank] as const)));
const countAt = (places: ReadonlyMap<string, number>, rank: number): number => [...places.values()].filter((p) => p === rank).length;
const deepFreeze = <T>(value: T): T => {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
};
/** The row as the app stores a final ruled a joint win (X-CH-4): decided, naming no winner and no loser, flagged. */
const asJoint = (row: BracketFixture): BracketFixture =>
  ({ ...Object.fromEntries(Object.entries(row).filter(([key]) => key !== "winner" && key !== "loser")), status: "decided", jointWinners: true }) as BracketFixture;
const read = (kind: "knockout" | "double_elim", n: number, rows: readonly BracketFixture[]): FinalPlacesRead => {
  const r = finalPlacesOf(stageOf(kind, n), rows);
  if (r === null) throw new Error("rig: a knockout / double elimination read answered null");
  return r;
};

describe("finalPlacesOf - the empty case first", () => {
  it("a bracket with no fixtures has no final place, and a stage kind that has no card reads null", () => {
    const r = read("double_elim", 8, []);
    expect(r.groups).toEqual([]);
    expect(r.complete).toBe(false);
    expect(finalPlacesOf({ ...stageOf("double_elim", 8), kind: "stepladder" }, [])).toBeNull();
    expect(finalPlacesOf({ ...stageOf("double_elim", 8), kind: "page_playoff" }, [])).toBeNull();
  });

  it("nothing is out until somebody loses a second time (n = 8, nothing decided, then the whole winners' side)", () => {
    const gen = doubleElim(8, true);
    for (const stopAfter of [0, 3, 7]) {
      const { rows } = playRows(gen, { stopAfter });
      expect(read("double_elim", 8, rows).groups, `after ${stopAfter} decisions`).toEqual([]);
    }
  });
});

describe("a double elimination, played to its end", () => {
  it("n = 2..16 x reset on/off x 3 styles: every entrant holds the rulebook's place (placesRB6), shared exactly where the rulebook shares", () => {
    let brackets = 0;
    let entrantsChecked = 0;
    let resetsPlayed = 0;
    let resetsNotNeeded = 0;
    for (let n = 2; n <= 16; n++) {
      for (const reset of [true, false]) {
        for (const [style, choose] of Object.entries(STYLES)) {
          const gen = doubleElim(n, reset);
          const { rows } = playRows(gen, { choose });
          const expected = placesDoubleElim(rows, idsOf(n));
          const r = read("double_elim", n, rows);
          expect(r.complete, `n=${n} reset=${reset} ${style}`).toBe(true);
          expect(placeOf(r), `n=${n} reset=${reset} ${style}`).toEqual(expected);
          for (const g of r.groups) expect(g.shared, `n=${n} ${style} place ${g.rank}`).toBe(countAt(expected, g.rank) > 1);
          const resetRow = rows.find((x) => x.conditional === true);
          if (resetRow?.status === "decided") resetsPlayed++;
          if (resetRow?.status === "void") resetsNotNeeded++;
          brackets++;
          entrantsChecked += expected.size;
        }
      }
    }
    expect(brackets, "brackets checked").toBe(15 * 2 * 3);
    expect(entrantsChecked, "entrants checked").toBeGreaterThan(15 * 2 * 3 * 2);
    expect(resetsPlayed, "anti-vacuity: some resets were PLAYED").toBeGreaterThan(0);
    expect(resetsNotNeeded, "anti-vacuity: some resets were NOT NEEDED").toBeGreaterThan(0);
  });

  it("the reset changes only 1st and 2nd (RB6-R4): reset on, not needed = reset off; reset played = the reset's winner and loser", () => {
    const n = 8;
    const chalk = playRows(doubleElim(n, true), { choose: STYLES.chalk }).rows;
    const chalkOff = playRows(doubleElim(n, false), { choose: STYLES.chalk }).rows;
    expect(chalk.find((x) => x.conditional === true)?.status, "premise: the reset was not needed").toBe("void");
    expect(placeOf(read("double_elim", n, chalk))).toEqual(placeOf(read("double_elim", n, chalkOff)));

    // The losers' champion wins the first grand final: the reset is owed and played, and 1st / 2nd are ITS winner and loser.
    const gfDecision = decisionsToEnd(doubleElim(n, true), { choose: STYLES.chalk }) - 1; // with the reset void, the grand final is the last decision
    const lbWins: PlayOpts["choose"] = (h, a, d) => (d === gfDecision ? "away" : seedOf(a) < seedOf(h) ? "away" : "home");
    const played = playRows(doubleElim(n, true), { choose: lbWins }).rows;
    const reset = played.find((x) => x.conditional === true)!;
    expect(reset.status, "premise: the reset was played").toBe("decided");
    const r = read("double_elim", n, played);
    expect(r.groups.find((g) => g.rank === 1)!.holders.map((h) => h.entrantId)).toEqual([reset.winner]);
    expect(r.groups.find((g) => g.rank === 2)!.holders.map((h) => h.entrantId)).toEqual([reset.loser]);
    expect(placeOf(r)).toEqual(placesDoubleElim(played, idsOf(n)));
    // P2 #347: 2nd lost the RESET (having won the first grand final), and the staff line says so; with no reset played it is the grand final.
    expect(r.groups.find((g) => g.rank === 2)!.holders.map((h) => h.exit)).toEqual([{ kind: "lost_reset" }]);
    expect(r.groups.find((g) => g.rank === 1)!.holders.map((h) => h.exit)).toEqual([{ kind: "won_final" }]);
    expect(read("double_elim", n, chalk).groups.find((g) => g.rank === 2)!.holders.map((h) => h.exit)).toEqual([{ kind: "lost_final" }]);
  });

  it("n = 6 has no 7th: its losers'-bracket round 1 has no match (RB6, odd fields), and 5th is shared by the two losers' round 2 exits", () => {
    const rows = playRows(doubleElim(6, true), { choose: STYLES.chalk }).rows;
    const r = read("double_elim", 6, rows);
    const ranks = r.groups.map((g) => g.rank);
    expect(ranks).toEqual([1, 2, 3, 4, 5]);
    expect(r.groups.at(-1)!.holders).toHaveLength(2);
    expect(r.groups.at(-1)!.shared).toBe(true);
    expect(placeOf(r)).toEqual(placesDoubleElim(rows, idsOf(6)));
  });

  it("a vacant title: nobody is 1st, both finalists are 2nd (RB6-R8)", () => {
    const gen = doubleElim(8, true);
    const { rows } = playRows(gen, { choose: STYLES.chalk, doubleWalkover: new Set(["gf"]) });
    const expected = placesDoubleElim(rows, idsOf(8));
    const r = read("double_elim", 8, rows);
    expect(r.vacantTitle).toBe(true);
    expect(r.groups.some((g) => g.rank === 1)).toBe(false);
    expect(r.groups.find((g) => g.rank === 2)!.holders).toHaveLength(2);
    expect(r.groups.find((g) => g.rank === 2)!.holders.map((h) => h.exit), "and no staff line under either: neither finalist's earlier loss is where a vacant title ended").toEqual([null, null]);
    expect(placeOf(r)).toEqual(expected);
  });

  it("a withdrawn WINNERS'-bracket entrant: the staff line says they withdrew (P2 #347), never a losers' round they did not play, at every winners' round (n = 8, 16)", () => {
    // Their PLACE is the losers' round of the seat they vacate (RB6-R7, checked against the rulebook's places below); the staff line used to
    // print that round ("Out in losers' round 1" for a player who withdrew in winners' round 2), which reads as a match they lost.
    let checked = 0;
    for (const n of [8, 16]) {
      const gen = doubleElim(n, false);
      const undisturbed = playRows(gen, { choose: STYLES.chalk }).rows; // who sits where, before anyone withdraws
      const wbRounds = [...new Set(gen.fixtures.filter((f) => f.bracket === "WB").map((f) => f.round))].sort((a, b) => a - b);
      expect(wbRounds.length, `n=${n} premise: several winners' rounds`).toBeGreaterThan(1);
      for (const round of wbRounds) {
        const line = undisturbed.find((x) => x.bracket === "WB" && x.round === round)!;
        const withdrawn = line.away!; // the underdog of the first line of that winners' round
        const rows = playRows(gen, { choose: STYLES.chalk, withdraw: new Map([[line.id, withdrawn]]) }).rows;
        expect(rows.find((x) => x.id === line.id)!.walkedOver, `n=${n} round ${round}: premise: the line was a withdrawal walkover`).toBe("loser");
        const r = read("double_elim", n, rows);
        const holder = r.groups.flatMap((g) => g.holders).find((h) => h.entrantId === withdrawn);
        expect(holder, `n=${n} round ${round}: the withdrawn entrant is placed`).toBeDefined();
        expect(holder!.exit, `n=${n} withdrew in winners' round ${round + 1}`).toEqual({ kind: "withdrew" });
        expect(placeOf(r), `n=${n} round ${round}: the places are the rulebook's`).toEqual(placesDoubleElim(rows, idsOf(n)));
        checked++;
      }
    }
    expect(checked, "winners' rounds checked: 3 for n=8, 4 for n=16").toBe(7);
  });

  it("a vacant title in a knockout (the final walked by both sides): nobody is 1st, both finalists are 2nd, with no 'Out in the final' staff line", () => {
    for (const n of [4, 8]) {
      const gen = knockout(n, false);
      const finalId = playRows(gen, { choose: STYLES.chalk }).rows.find((x) => x.isFinal === true && x.thirdPlace !== true)!.id;
      const { rows } = playRows(gen, { choose: STYLES.chalk, doubleWalkover: new Set([finalId]) });
      const r = read("knockout", n, rows);
      expect(r.vacantTitle, `n=${n}`).toBe(true);
      expect(r.groups.some((g) => g.rank === 1), `n=${n}: nobody is 1st`).toBe(false);
      const second = r.groups.find((g) => g.rank === 2)!;
      expect(second.holders, `n=${n}: both finalists are 2nd`).toHaveLength(2);
      expect(second.holders.map((h) => h.exit), `n=${n}: and neither carries a staff line`).toEqual([null, null]);
      expect(placeOf(r), `n=${n}: the rulebook's places`).toEqual(placesKnockout(rows));
    }
  });

  it("a joint title (the grand final ruled a joint win): both finalists are 1st, shared, with NO staff line - the losers'-bracket finalist's earlier winners'-bracket loss is not where this run ended", () => {
    // X-CH-4 / RB6-R9. The stored row names no winner and no loser. Before the guard in `exitOf`, the losers' champion - who lost in the winners' bracket
    // earlier - read as "out in losers' round N" and printed that under a 1st place.
    for (const n of [4, 8]) {
      const gen = doubleElim(n, false);
      const total = decisionsToEnd(gen, { choose: STYLES.upset });
      const upToGf = playRows(gen, { choose: STYLES.upset, stopAfter: total - 1 }).rows; // everything but the grand final
      const gf = upToGf.find((x) => x.bracket === "GF" && x.conditional !== true)!;
      expect(gf.status, `n=${n} premise: the grand final is the one line left`).toBe("scheduled");
      expect([gf.home, gf.away].every((id) => id !== undefined), `n=${n} premise: both seats are filled`).toBe(true);
      const joint = upToGf.map((x) => (x.id === gf.id ? asJoint(x) : x));
      const wb = [...joint.filter((x) => x.bracket === "WB" && x.loser !== undefined)].map((x) => x.loser!);
      expect(wb.includes(gf.home!) || wb.includes(gf.away!), `n=${n} premise: one finalist lost in the winners' bracket earlier (the losers' champion)`).toBe(true);
      const r = read("double_elim", n, joint);
      const first = r.groups.find((g) => g.rank === 1)!;
      expect(first.holders.map((h) => h.entrantId).sort(), `n=${n}: both finalists hold 1st`).toEqual([gf.home!, gf.away!].sort());
      expect(first.shared, `n=${n}: and it reads shared`).toBe(true);
      expect(r.groups.some((g) => g.rank === 2), `n=${n}: nobody is 2nd`).toBe(false);
      expect(first.holders.map((h) => h.exit), `n=${n}: no staff line under a joint 1st`).toEqual([null, null]);
      expect(placeOf(r), `n=${n}: every place is the rulebook's (placesRB6, joint title)`).toEqual(placesDoubleElim(joint, idsOf(n)));
    }
  });

  it("a joint title in a knockout: both finalists are 1st, shared, nobody is 2nd; 3rd is as the rulebook gives it (n = 4, 8)", () => {
    for (const [n, thirdPlace] of [[4, false], [8, false], [8, true]] as const) {
      const gen = knockout(n, thirdPlace);
      const base = playRows(gen, { choose: STYLES.chalk }).rows; // played to the end (the third-place match included); the final is then ruled a joint win
      const final = base.find((x) => x.isFinal === true && x.thirdPlace !== true)!;
      expect(final.status, `n=${n} premise: the final was played`).toBe("decided");
      const joint = base.map((x) => (x.id === final.id ? asJoint(x) : x));
      const r = read("knockout", n, joint);
      const first = r.groups.find((g) => g.rank === 1)!;
      expect(first.holders.map((h) => h.entrantId).sort(), `n=${n} third=${thirdPlace}: both finalists`).toEqual([final.home!, final.away!].sort());
      expect(first.shared).toBe(true);
      expect(r.groups.some((g) => g.rank === 2), "nobody is 2nd").toBe(false);
      for (const [id, rank] of placeOf(r)) expect(rank, `n=${n} ${id}: the rulebook's place`).toBe(placesKnockout(joint).get(id));
    }
  });

  it("a withdrawal: the withdrawn entrant is placed by the round of the seat they vacate (RB6-R7), shared with that round's other exits", () => {
    const gen = doubleElim(8, true);
    const line = gen.fixtures.find((g) => g.id === "wb-r0-i1")!;
    const withdrawn = line.home!;
    const { rows } = playRows(gen, { choose: STYLES.chalk, withdraw: new Map([["wb-r0-i1", withdrawn]]) });
    const expected = placesDoubleElim(rows, idsOf(8));
    const r = read("double_elim", 8, rows);
    expect(placeOf(r)).toEqual(expected);
    expect(placeOf(r).get(withdrawn), "the withdrawn entrant holds a shared 7th").toBe(7);
    expect(r.groups.find((g) => g.rank === 7)!.shared).toBe(true);
  });
});

describe("a double elimination, mid-stage: a place shows as soon as it is final (a later double walkover is the one thing that moves it - final-places-moves.test.ts)", () => {
  it("every prefix of every undisturbed play and of every play with one withdrawal: each shown place is the place the finished bracket gives that entrant, and the shown set only grows", () => {
    let prefixes = 0;
    let shownChecked = 0;
    let sawPartial = false;
    let withdrawals = 0;
    for (const n of [3, 4, 5, 6, 7, 8, 11, 16]) {
      for (const reset of [true, false]) {
        for (const [style, choose] of Object.entries(STYLES)) {
          const gen = doubleElim(n, reset);
          // One withdrawal in a round-0 line (its home side), where the line is a real match.
          const wb0 = gen.fixtures.find((g) => g.id === "wb-r0-i1" && g.home !== undefined && g.away !== undefined);
          const scenarios: PlayOpts[] = [{ choose }, ...(wb0 === undefined ? [] : [{ choose, withdraw: new Map([[wb0.id, wb0.home!]]) }])];
          for (const scenario of scenarios) {
            if (scenario.withdraw !== undefined) withdrawals++;
            const total = decisionsToEnd(gen, scenario);
            const finished = playRows(gen, scenario).rows;
            const expected = placesDoubleElim(finished, idsOf(n));
            let previous = new Map<string, number>();
            for (let k = 0; k <= total; k++) {
              const { rows } = playRows(gen, { ...scenario, stopAfter: k });
              const r = read("double_elim", n, rows);
              const shown = placeOf(r);
              for (const [id, place] of shown) {
                expect(place, `n=${n} reset=${reset} ${style} after ${k}/${total}: ${id}`).toBe(expected.get(id));
                shownChecked++;
              }
              for (const g of r.groups) expect(g.shared, `n=${n} ${style} after ${k}: place ${g.rank}`).toBe(countAt(expected, g.rank) > 1);
              for (const [id, place] of previous) expect(shown.get(id), `n=${n} ${style} after ${k}: ${id} was shown before`).toBe(place);
              if (shown.size > 0 && shown.size < n) sawPartial = true;
              if (k === total) expect(r.complete, `n=${n} ${style} finished`).toBe(isBracketStageComplete(stageOf("double_elim", n), rows));
              previous = shown;
              prefixes++;
            }
            expect(previous.size, `n=${n} reset=${reset} ${style}: the finished bracket places everyone`).toBe(n);
          }
        }
      }
    }
    expect(prefixes, "prefixes checked").toBeGreaterThan(500);
    expect(shownChecked, "shown places checked").toBeGreaterThan(1000);
    expect(withdrawals, "anti-vacuity: withdrawal scenarios ran").toBeGreaterThan(0);
    expect(sawPartial, "anti-vacuity: some prefix showed SOME places and not all").toBe(true);
  });

  it("an elimination makes the place final at once: the first losers'-round-1 loser is 7th, shared, while the other round-1 match is unplayed (n = 8)", () => {
    const gen = doubleElim(8, true);
    const finished = playRows(gen, { choose: STYLES.chalk });
    const expected = placesDoubleElim(finished.rows, idsOf(8));
    // The winners' side is 7 decisions (4 + 2 + 1), then the two losers' round 1 lines: the 8th decision is the first of them.
    const { rows } = playRows(gen, { choose: STYLES.chalk, stopAfter: 8 });
    const firstLb = rows.find((x) => x.id === "lb-r0-i0")!;
    const otherLb = rows.find((x) => x.id === "lb-r0-i1")!;
    expect(firstLb.status, "premise: the first losers' round 1 line is decided").toBe("decided");
    expect(otherLb.status, "premise: the other is not").toBe("scheduled");
    const r = read("double_elim", 8, rows);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]!.rank).toBe(7);
    expect(r.groups[0]!.rank).toBe(expected.get(firstLb.loser!));
    expect(r.groups[0]!.holders.map((h) => h.entrantId)).toEqual([firstLb.loser]);
    expect(r.groups[0]!.shared, "shared with the other round 1 loser still to come").toBe(true);
    expect(r.complete).toBe(false);
  });
});

describe("a single knockout stops at the semi-finals (RB4-R2)", () => {
  it("n = 2..16, with and without a third-place match: 1st, 2nd and 3rd(-4th) are the rulebook's (bracketProgression.ranks), nothing below", () => {
    let brackets = 0;
    let placed = 0;
    let withPlayOff = 0;
    for (let n = 2; n <= 16; n++) {
      for (const third of n >= 4 ? [false, true] : [false]) { // a play-off needs four (the app refuses it below four)
        for (const [style, choose] of Object.entries(STYLES)) {
          const gen = knockout(n, third);
          const { rows } = playRows(gen, { choose });
          const expected = placesKnockout(rows);
          const r = read("knockout", n, rows);
          expect(r.complete, `n=${n} third=${third} ${style}`).toBe(true);
          expect(placeOf(r), `n=${n} third=${third} ${style}`).toEqual(expected);
          expect(Math.max(...r.groups.map((g) => g.rank)), `n=${n} third=${third} ${style}: nothing below the semi-finals`).toBeLessThanOrEqual(4);
          for (const g of r.groups) expect(g.shared, `n=${n} place ${g.rank}`).toBe(countAt(expected, g.rank) > 1);
          if (rows.some((x) => x.thirdPlace === true && x.status === "decided")) withPlayOff++;
          brackets++;
          placed += expected.size;
        }
      }
    }
    expect(brackets).toBe((2 * 1 + 13 * 2) * 3);
    expect(placed, "entrants placed").toBeGreaterThan(brackets * 2);
    expect(withPlayOff, "anti-vacuity: some third-place matches were played").toBeGreaterThan(0);
  });

  it("n = 8 with no play-off: the two semi-final losers share 3rd, and there is no 4th (the next place is 5th, which is not printed)", () => {
    const rows = playRows(knockout(8, false), { choose: STYLES.chalk }).rows;
    const r = read("knockout", 8, rows);
    expect(r.groups.map((g) => g.rank)).toEqual([1, 2, 3]);
    expect(r.groups[2]!.holders).toHaveLength(2);
    expect(r.groups[2]!.shared).toBe(true);
  });

  it("n = 8 with a play-off: 3rd and 4th each alone, no shared chip", () => {
    const rows = playRows(knockout(8, true), { choose: STYLES.chalk }).rows;
    const r = read("knockout", 8, rows);
    expect(r.groups.map((g) => g.rank)).toEqual([1, 2, 3, 4]);
    expect(r.groups.every((g) => !g.shared && g.holders.length === 1)).toBe(true);
  });

  it("n = 6 with byes: both semi-finals are real (the byes are in round 0), so the two losers share 3rd; n = 3 has ONE real semi-final, and its loser is 3rd alone", () => {
    const six = playRows(knockout(6, false), { choose: STYLES.chalk }).rows;
    const r6 = read("knockout", 6, six);
    expect(placeOf(r6)).toEqual(placesKnockout(six));
    expect(r6.groups.map((g) => g.rank)).toEqual([1, 2, 3]);
    expect(r6.groups[2]!.holders).toHaveLength(2);
    expect(r6.groups[2]!.shared).toBe(true);
    const three = playRows(knockout(3, false), { choose: STYLES.chalk }).rows;
    const r3 = read("knockout", 3, three);
    expect(placeOf(r3)).toEqual(placesKnockout(three));
    expect(r3.groups.map((g) => g.rank)).toEqual([1, 2, 3]);
    expect(r3.groups[2]!.holders).toHaveLength(1);
    expect(r3.groups[2]!.shared).toBe(false);
  });

  it("every prefix: shown places are the finished bracket's places; a play-off hides 3rd and 4th until it is decided, 1st and 2nd show once the final is", () => {
    let prefixes = 0;
    let shownChecked = 0;
    for (const n of [3, 4, 5, 6, 8, 12]) {
      for (const third of n >= 4 ? [false, true] : [false]) {
        for (const [style, choose] of Object.entries(STYLES)) {
          const gen = knockout(n, third);
          const total = decisionsToEnd(gen, { choose });
          const expected = placesKnockout(playRows(gen, { choose }).rows);
          let previous = new Map<string, number>();
          for (let k = 0; k <= total; k++) {
            const { rows } = playRows(gen, { choose, stopAfter: k });
            const shown = placeOf(read("knockout", n, rows));
            for (const [id, place] of shown) {
              expect(place, `n=${n} third=${third} ${style} after ${k}/${total}: ${id}`).toBe(expected.get(id));
              shownChecked++;
            }
            for (const [id, place] of previous) expect(shown.get(id), `n=${n} third=${third} ${style} after ${k}: ${id} was shown before`).toBe(place);
            const playOff = rows.find((x) => x.thirdPlace === true);
            const final = rows.find((x) => x.isFinal === true && x.thirdPlace !== true)!;
            if (playOff !== undefined && playOff.status === "scheduled" && playOff.home !== undefined && playOff.away !== undefined) {
              expect([...shown.values()].filter((p) => p >= 3), `n=${n} ${style} after ${k}: the play-off is open`).toEqual([]);
            }
            if (final.status === "decided") expect(shown.get(final.winner!), `n=${n} ${style} after ${k}: the final is decided`).toBe(1);
            previous = shown;
            prefixes++;
          }
        }
      }
    }
    expect(prefixes).toBeGreaterThan(100);
    expect(shownChecked).toBeGreaterThan(100);
  });

  it("the first semi-final loser is 3rd at once when there is no play-off, even with the other semi-final unplayed (n = 8)", () => {
    const gen = knockout(8, false);
    const { rows } = playRows(gen, { choose: STYLES.chalk, stopAfter: 4 + 1 }); // the four quarter-finals, then the first semi-final
    const semis = rows.filter((x) => x.round === 1 && x.thirdPlace !== true);
    expect(semis.map((s) => s.status).sort(), "premise: one semi-final decided, one not").toEqual(["decided", "scheduled"]);
    const r = read("knockout", 8, rows);
    const decided = semis.find((s) => s.status === "decided")!;
    expect(placeOf(r).get(decided.loser!)).toBe(3);
    expect(r.groups).toHaveLength(1);
    expect(r.groups[0]!.shared).toBe(true);
  });
});

describe("the reader's own guards", () => {
  it("a second call answers the same and changes nothing (inputs deep-frozen)", () => {
    const { rows } = playRows(doubleElim(8, true), { choose: STYLES.chalk, stopAfter: 12 });
    deepFreeze(rows);
    const a = read("double_elim", 8, rows);
    const b = read("double_elim", 8, rows);
    expect(b).toEqual(a);
    expect(a.groups.length, "premise: the mid-stage read printed something").toBeGreaterThan(0);
  });

  it("a bracket the engine cannot rank is WITHHELD, never thrown at a page: a dangling feed, and a cycle of unsettled lines", () => {
    const { rows } = playRows(doubleElim(8, true), { choose: STYLES.chalk, stopAfter: 9 });
    const dangling = rows.map((x) => (x.id === "lb-r2-i0" ? { ...x, homeFrom: { fixtureId: "no-such-fixture", side: "winner" as const } } : x));
    expect(() => read("double_elim", 8, dangling)).not.toThrow();
    const cycle = rows.map((x) =>
      x.id === "lb-r1-i0" ? { ...x, homeFrom: { fixtureId: "lb-r1-i1", side: "winner" as const } } : x.id === "lb-r1-i1" ? { ...x, homeFrom: { fixtureId: "lb-r1-i0", side: "winner" as const } } : x,
    );
    const stuck = read("double_elim", 8, cycle);
    expect(stuck.complete).toBe(false);
    expect(read("double_elim", 8, rows).groups.length, "premise: the same bracket without the cycle prints places").toBeGreaterThan(0);
    expect(stuck.groups, "a bracket that cannot be completed on paper prints no place it could not prove").toEqual([]);
  });

  it("the losers' lane reads the same however its rows number it: from 0 (the rigs') or from the winners' round count (the rows the app stores, `bracketToGen` + `engineRoundOf`)", () => {
    // The staff line "Out in losers' round N" is `lbLine.round - first`; a whole-branch review called that subtraction dead because the rigs number the lane from 0.
    // The real producer (final-places-db.test.ts) hands the lane the generator's global round, so the subtraction is what keeps N right there.
    let reads = 0;
    let outLines = 0;
    for (const n of [4, 8, 11, 16]) {
      for (const stopAfter of [10, 1000]) {
        const { rows } = playRows(doubleElim(n, true), { choose: STYLES.chalk, stopAfter });
        const winnersDepth = Math.max(...rows.filter((x) => x.bracket === "WB").map((x) => x.round)) + 1;
        const stored = rows.map((x) => (x.bracket === "LB" ? { ...x, round: x.round + winnersDepth } : x));
        expect(Math.min(...stored.filter((x) => x.bracket === "LB").map((x) => x.round)), `premise: n=${n} the stored lane opens at the winners' round count`).toBe(winnersDepth);
        const from0 = read("double_elim", n, rows);
        const fromW = read("double_elim", n, stored);
        expect(fromW, `n=${n} stopAfter=${stopAfter}: the same places and the same staff lines`).toEqual(from0);
        outLines += fromW.groups.flatMap((g) => g.holders).filter((h) => h.exit?.kind === "out").length;
        reads += 1;
      }
    }
    expect(reads, "the sweep checked every field size and both prefixes").toBe(8);
    expect(outLines, "anti-vacuity: it compared real 'Out in losers' round N' lines").toBeGreaterThan(0);
  });

  it("a dead seat is read through its feed: an entrant who withdrew while their next opponent is unknown is still in until the walkover is written", () => {
    // After the four round-0 lines, the winners' round 1 lines are seated from them. Take the first line's home side out of its seat the way the
    // app does when somebody withdraws before their opponent is known (the seat is emptied; its feed still names them).
    const gen = doubleElim(8, true);
    const { rows } = playRows(gen, { choose: STYLES.chalk, stopAfter: 4 });
    const line = rows.find((x) => x.id === "wb-r1-i0")!;
    const withdrawn = line.home!;
    expect(line.homeFrom?.fixtureId, "premise: the seat is fed by a settled line").toBeDefined();
    const dead = rows.map((x) => (x.id === "wb-r1-i0" ? { ...x, home: undefined } : x)) as BracketFixture[];
    const shown = placeOf(read("double_elim", 8, dead));
    expect(shown.has(withdrawn), "still in until the walkover over their empty seat is written").toBe(false);
    expect(shown.size, "and nobody else is out yet").toBe(0);
  });

  it("an owed reset withholds both finalists whether or not its row seats them", () => {
    const n = 4;
    const gfDecision = decisionsToEnd(doubleElim(n, true), { choose: STYLES.chalk }) - 1;
    const lbWins: PlayOpts["choose"] = (h, a, d) => (d === gfDecision ? "away" : seedOf(a) < seedOf(h) ? "away" : "home");
    const { rows } = playRows(doubleElim(n, true), { choose: lbWins, stopAfter: gfDecision + 1 });
    const gf = rows.find((x) => x.id === "gf")!;
    const reset = rows.find((x) => x.conditional === true)!;
    expect(gf.status, "premise: the first grand final is decided").toBe("decided");
    expect(reset.status, "premise: the reset is owed and unplayed").toBe("scheduled");
    for (const seated of [true, false]) {
      const probe = rows.map((x) => (x.id === reset.id && !seated ? { ...x, home: undefined, away: undefined } : x)) as BracketFixture[];
      const shown = placeOf(read("double_elim", n, probe));
      expect(shown.has(gf.winner!), `seated=${seated}: the first grand final's winner is not yet champion`).toBe(false);
      expect(shown.has(gf.loser!), `seated=${seated}: and its loser is not yet runner-up`).toBe(false);
      expect([...shown.values()].filter((p) => p <= 2), `seated=${seated}`).toEqual([]);
    }
  });

  it("an entrant still seated in an unsettled line never has a place (the mutation that drops the really-out test shows one)", () => {
    const { rows } = playRows(doubleElim(8, true), { choose: STYLES.chalk, stopAfter: 10 });
    const seated = new Set(rows.filter((x) => x.status === "scheduled").flatMap((x) => [x.home, x.away]).filter((id): id is string => id !== undefined));
    const shown = placeOf(read("double_elim", 8, rows));
    expect(seated.size, "premise: somebody is still in play").toBeGreaterThan(0);
    expect(shown.size, "premise: and somebody is out").toBeGreaterThan(0);
    for (const id of seated) expect(shown.has(id), `${id} is still in play`).toBe(false);
  });
});

describe("what the staff see and the public does not", () => {
  it("the console read carries WHERE each entrant went out; withoutExits (the public wire) carries none", () => {
    const rows = playRows(doubleElim(8, true), { choose: STYLES.chalk }).rows;
    const r = read("double_elim", 8, rows);
    const exitAt = (rank: number) => r.groups.find((g) => g.rank === rank)!.holders.map((h) => h.exit);
    // rulebook §10, n = 8: 3rd out in the losers' final (LB round 4), 4th in LB round 3, 5th = in LB round 2, 7th = in LB round 1.
    expect(exitAt(1)).toEqual([{ kind: "won_final" }]);
    expect(exitAt(2)).toEqual([{ kind: "lost_final" }]);
    expect(exitAt(3)).toEqual([{ kind: "out", role: { kind: "losers_final" } }]);
    expect(exitAt(4)).toEqual([{ kind: "out", role: { kind: "losers_round", n: 3 } }]);
    expect(exitAt(5)).toEqual([{ kind: "out", role: { kind: "losers_round", n: 2 } }, { kind: "out", role: { kind: "losers_round", n: 2 } }]);
    expect(exitAt(7)).toEqual([{ kind: "out", role: { kind: "losers_round", n: 1 } }, { kind: "out", role: { kind: "losers_round", n: 1 } }]);
    const pub = withoutExits(r);
    const exits = pub.groups.flatMap((g) => g.holders.map((h) => h.exit));
    expect(exits.length, "anti-vacuity: the public read still lists every holder").toBe(8);
    expect(exits.every((e) => e === null)).toBe(true);
    expect(JSON.stringify(pub)).not.toMatch(/won_final|lost_final|losers_round|losers_final/);
  });

  it("a knockout's staff lines: won / lost the final, out in the semi-finals; with a play-off, won / lost the third-place match", () => {
    const shared = read("knockout", 8, playRows(knockout(8, false), { choose: STYLES.chalk }).rows);
    expect(shared.groups.find((g) => g.rank === 1)!.holders[0]!.exit).toEqual({ kind: "won_final" });
    expect(shared.groups.find((g) => g.rank === 2)!.holders[0]!.exit).toEqual({ kind: "lost_final" });
    expect(shared.groups.find((g) => g.rank === 3)!.holders.map((h) => h.exit)).toEqual([
      { kind: "out", role: { kind: "semi_final" } },
      { kind: "out", role: { kind: "semi_final" } },
    ]);
    const playOff = read("knockout", 8, playRows(knockout(8, true), { choose: STYLES.chalk }).rows);
    expect(playOff.groups.find((g) => g.rank === 3)!.holders[0]!.exit).toEqual({ kind: "won_third" });
    expect(playOff.groups.find((g) => g.rank === 4)!.holders[0]!.exit).toEqual({ kind: "lost_third" });
  });
});
