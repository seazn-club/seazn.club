// W4 app B, Task 14 (brief Step 2b): the app's bracketPlaceLabels against the bracket-progression ORACLE (@seazn/reference,
// from rulebook-W4-knockout.md). The oracle says who holds which place; the labels must carry that rank, and call a place
// SHARED exactly where the rulebook declares one (RB4-T2 two 3rds, RB4-T6 two 4ths, RB4-C3 two 2nds, RB4-C4 two 1sts).
// Lives here, not in tools/matrix: this file needs the app's `@/` alias. The oracle is imported by relative path - it is a
// pure, engine-free package (apps/web does not depend on @seazn/reference).
// single-sport: none - the labels read ranks only, no sport field.
import { describe, expect, it } from "vitest";
import { bracketPlaceLabels } from "@/lib/bracket-places";
import { bracketProgression, placesRB6, type DoubleElimTitle, type RankInput } from "../../../../../packages/reference/src/index.ts";

describe("bracketPlaceLabels vs the oracle's places (RB4-T2, T6, C3, C4)", () => {
  it("over title x third-place x semi-final shape: the rank is the oracle's, and `shared` is the rulebook's (counted)", () => {
    let checked = 0;
    let sharedRows = 0;
    const titles: RankInput["title"][] = [
      { kind: "champion", champion: "A", runnerUp: "B" },
      { kind: "joint", winners: ["A", "B"] },
      { kind: "vacant", finalists: ["A", "B"] },
    ];
    const thirds: Pick<RankInput, "thirdPlace" | "semiLosers" | "playoff">[] = [
      { thirdPlace: "shared", semiLosers: [] }, // n = 2
      { thirdPlace: "shared", semiLosers: ["C"] }, // n = 3: one semi is a bye
      { thirdPlace: "shared", semiLosers: ["C", "D"] }, // RB4-T2
      { thirdPlace: "playoff", semiLosers: ["C", "D"], playoff: { kind: "decided", winner: "C", loser: "D" } },
      { thirdPlace: "playoff", semiLosers: ["C", "D"], playoff: { kind: "walkover", winner: "D", loser: "C" } },
      { thirdPlace: "playoff", semiLosers: ["C", "D"], playoff: { kind: "both_out" } }, // RB4-T6
    ];
    for (const title of titles) {
      for (const third of thirds) {
        const others = [{ entrant: "E", eliminatedRound: 0, seed: 5 }, { entrant: "F", eliminatedRound: 0, seed: 6 }];
        const places = bracketProgression.ranks({ title, others, ...third });
        const labels = bracketPlaceLabels(places.map((p) => ({ entrantId: p.entrant, rank: p.rank })), "knockout");
        // the rulebook's shared places, from the stage's shape - not from the ranks under test
        const sharedEntrants = new Set<string>([
          ...(title.kind === "joint" ? title.winners : title.kind === "vacant" ? title.finalists : []),
          ...(third.semiLosers.length === 2 && (third.thirdPlace === "shared" || third.playoff?.kind === "both_out") ? third.semiLosers : []),
        ]);
        const tag = `${title.kind} / ${third.thirdPlace} / ${third.semiLosers.length} semis / ${third.playoff?.kind ?? "-"}`;
        expect(labels.size, tag).toBe(places.length);
        for (const p of places) {
          expect(labels.get(p.entrant)?.rank, `${tag} ${p.entrant}`).toBe(p.rank);
          expect(labels.get(p.entrant)?.shared, `${tag} ${p.entrant} shared`).toBe(sharedEntrants.has(p.entrant));
          checked++;
          if (sharedEntrants.has(p.entrant)) sharedRows++;
        }
      }
    }
    expect(checked).toBe(3 * (4 + 5 + 6 + 6 + 6 + 6)); // rows examined: title x (finalists + semi losers + two others) per shape
    expect(sharedRows).toBeGreaterThan(0);
  });
});

// W6 app PR B, Task 3 (X-FR-7, X-FR-9; RB6-R3, R5, R10): the same labels against the double-elimination oracle, `placesRB6`. The oracle takes
// who went OUT WHERE (the losers'-bracket round of each exit), never a rank, and says which place each holds; the labels must carry that
// rank and call a place shared exactly where the rulebook shares one - every entrant out in one round shares it, so three or more may
// (a double walkover in a losers' round), a joint title shares 1st and a vacant one 2nd. "Shared" is read from the exits' own grouping
// (the rulebook's sentence), never from the ranks under test. Single-sport: none - the labels read ranks only.
describe("bracketPlaceLabels vs the double-elimination oracle (RB6-R3, R5, R10)", () => {
  /** Exits as the rulebook counts them: `[entrants out in LB round 1, in round 2, ...]` (the field size is nominal: a title adds its own holders). */
  const SHAPES: { name: string; perRound: number[] }[] = [
    { name: "n = 8: 2, 2, 1, 1", perRound: [2, 2, 1, 1] },
    { name: "n = 16: 4, 4, 2, 2, 1, 1", perRound: [4, 4, 2, 2, 1, 1] },
    { name: "n = 5: 1, 1, 1", perRound: [1, 1, 1] },
    { name: "n = 6: 2, 1, 1", perRound: [2, 1, 1] },
    { name: "n = 7: 1, 2, 1, 1", perRound: [1, 2, 1, 1] },
    { name: "a double walkover in LB 2.1 (three out in round 2): 2, 3, 0, 1", perRound: [2, 3, 0, 1] },
    { name: "a double walkover in the LB final (two out in round 4, both seats): 2, 2, 1, 2", perRound: [2, 2, 1, 2] },
  ];
  const TITLES: DoubleElimTitle[] = [
    { kind: "champion", champion: "A", runnerUp: "B" },
    { kind: "champion", champion: "A", runnerUp: null }, // RB6-R10: the champion won the deciding match unopposed
    { kind: "joint", winners: ["A", "B"] },
    { kind: "vacant", finalists: ["A", "B"] },
  ];

  it("over title x shape: the rank is the oracle's and `shared` is the rulebook's - 'every entrant out in one round, or two named by one title' (counted)", () => {
    let checked = 0;
    let sharedRows = 0;
    let threePlus = 0;
    for (const title of TITLES) {
      for (const shape of SHAPES) {
        let n = 0;
        const exits = shape.perRound.flatMap((count, i) => Array.from({ length: count }, () => ({ entrantId: `x${n++}`, lbRound: i + 1 })));
        // a "deciding" finalist named by the title is placed by the title, not by an exit round
        const titled = (title.kind === "champion" ? [title.champion, ...(title.runnerUp === null ? [] : [title.runnerUp])] : title.kind === "joint" ? [...title.winners] : [...title.finalists]);
        const places = placesRB6({ title, exits: [...exits, ...titled.map((entrantId) => ({ entrantId, lbRound: "deciding" as const }))] });
        const labels = bracketPlaceLabels([...places].map(([entrantId, rank]) => ({ entrantId, rank })), "double_elim");
        const tag = `${title.kind}${title.kind === "champion" && title.runnerUp === null ? " (no runner-up)" : ""} / ${shape.name}`;
        // the rulebook's share, from the grouping: one LB round's exits, and the title's two holders when it names two at one place
        const groupOf = (id: string): string =>
          titled.includes(id) && (title.kind === "joint" || title.kind === "vacant") ? "title" : titled.includes(id) ? `title-${id}` : `lb-${exits.find((e) => e.entrantId === id)!.lbRound}`;
        const sizeOf = new Map<string, number>();
        for (const id of places.keys()) sizeOf.set(groupOf(id), (sizeOf.get(groupOf(id)) ?? 0) + 1);
        expect(labels.size, tag).toBe(places.size);
        for (const [id, rank] of places) {
          expect(labels.get(id)?.rank, `${tag} ${id}`).toBe(rank);
          const shared = sizeOf.get(groupOf(id))! > 1;
          expect(labels.get(id)?.shared, `${tag} ${id} shared`).toBe(shared);
          checked++;
          if (shared) sharedRows++;
          if (sizeOf.get(groupOf(id))! >= 3) threePlus++;
        }
      }
    }
    expect(checked, "rows examined: every title x every shape").toBeGreaterThan(100);
    expect(sharedRows).toBeGreaterThan(0);
    expect(threePlus, "the three-or-more share (the double walkover shape) was reached").toBeGreaterThan(0);
  });

  it("differential: the oracle's 8-draw places are 1, 2, 3, 4, 5, 5, 7, 7 - never the by-seed 1..8 a positional label would print", () => {
    const exits = [1, 1, 2, 2, 3, 4].map((lbRound, i) => ({ entrantId: `x${i}`, lbRound }));
    const places = placesRB6({
      title: { kind: "champion", champion: "A", runnerUp: "B" },
      exits: [...exits, { entrantId: "A", lbRound: "deciding" as const }, { entrantId: "B", lbRound: "deciding" as const }],
    });
    expect([...places.values()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 5, 7, 7]);
  });
});
