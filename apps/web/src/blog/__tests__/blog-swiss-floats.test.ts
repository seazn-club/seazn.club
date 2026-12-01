// The Swiss posts' example harness (examples/swiss-run.ts) pairs every round on the history the APP sends to the engine, and
// since engine 11.1 (X-SW-32) that history carries `rounds`: the facts of every earlier round (each board with both sides' score
// before it, the winner of a board nobody played, the round's pairing-allocated bye), from which the engine derives who floated
// which way (`swissRoundFloats`). A harness that leaves `rounds` out pairs the late rounds the way the app did before that change
// (a count of floats, then nothing), so a post can print boards the product no longer seats.
//
// The expected values here are NOT the app's function run again. They come from two other places:
//   - the boards the post itself prints: each board's `before` pair, who walked over whom, and the printed bye;
//   - the engine's own declaration, `SwissRound.floated` ("entrants that downfloated this round"): what the engine itself listed
//     for each earlier round, and FIDE C.04.3 Art. 1.4.3, which adds a bye and a forfeit win to the downfloaters.
// The runs are the posts' own: every `runSwiss` the three Swiss examples make, recorded through a pass-through mock.
import { swissRoundFloats, type SwissRoundBoard } from "@seazn/engine/scheduling";
import { describe, expect, it, vi } from "vitest";
import { buildSwissByeRounds } from "@/blog/examples/swiss-bye";
import { buildSwissLate } from "@/blog/examples/swiss-late-and-withdraw";
import { buildSwissPairing } from "@/blog/examples/swiss-pairing";
import type { SwissRun } from "@/blog/examples/swiss-run";

const { runs } = vi.hoisted(() => ({ runs: [] as import("@/blog/examples/swiss-run").SwissRun[] }));

vi.mock("@/blog/examples/swiss-run", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/blog/examples/swiss-run")>();
  return {
    ...real,
    runSwiss: (input: Parameters<typeof real.runSwiss>[0]) => {
      const run = real.runSwiss(input);
      runs.push(run);
      return run;
    },
  };
});

const sortedIds = (ids: Iterable<string>): string[] => [...ids].sort();

/** What the printed boards of one run round say its boards were, in the engine's fact shape. */
function printedBoards(run: SwissRun, round: number): SwissRoundBoard[] {
  const r = run.rounds.find((x) => x.round === round)!;
  return r.boards.map((b) => ({
    home: b.home,
    away: b.away,
    homeScore: b.before[0],
    awayScore: b.before[1],
    // A printed walkover names who it was walked over to; the other side forfeited (a double forfeit is not in these posts).
    ...(b.walkoverTo !== undefined ? { forfeit: (b.walkoverTo === b.home ? "home" : "away") as "home" | "away" } : {}),
  }));
}

/** Who the printed round says downfloated: the higher side of a played board between different scores, a forfeit's winner, the bye. */
function printedDownfloaters(run: SwissRun, round: number): string[] {
  const r = run.rounds.find((x) => x.round === round)!;
  const out: string[] = [];
  for (const b of r.boards) {
    if (b.walkoverTo !== undefined) out.push(b.walkoverTo);
    else if (b.before[0] !== b.before[1]) out.push(b.before[0] > b.before[1] ? b.home : b.away);
  }
  if (r.bye !== null) out.push(r.bye.entrant);
  return sortedIds(out);
}

describe("every round of the Swiss posts is paired on the per-round facts the app sends", () => {
  it("each round's history carries the earlier rounds' printed boards, forfeits and byes, and the floats read off them are the printed and the engine's own", () => {
    runs.length = 0;
    buildSwissPairing();
    buildSwissByeRounds();
    buildSwissLate();
    // The three posts' examples, each one run (a fourth would be an example this test does not know about).
    expect(runs.length, "runs recorded").toBe(3);
    let rounds = 0;
    let boardsChecked = 0;
    let downfloatsChecked = 0;
    let byesChecked = 0;
    let forfeitsChecked = 0;
    for (const [i, run] of runs.entries()) {
      for (const round of run.rounds) {
        const facts = round.paired.history.rounds;
        expect(facts, `run ${i} round ${round.round}: the history carries per-round facts`).toBeDefined();
        // One entry per earlier round, positional: the engine reads the last as the previous round and the one before as two before.
        expect(facts!.length, `run ${i} round ${round.round}: one entry per earlier round`).toBe(round.round - 1);
        for (const [k, entry] of facts!.entries()) {
          const earlier = k + 1;
          expect(entry.boards, `run ${i} round ${round.round}: round ${earlier}'s boards are the printed ones`).toEqual(printedBoards(run, earlier));
          const printed = run.rounds.find((x) => x.round === earlier)!;
          expect(entry.bye, `run ${i} round ${round.round}: round ${earlier}'s bye is the printed one`).toBe(printed.bye?.entrant);
          // Who floated down in that round, by the engine's own derivation over these facts, against what the post prints and what
          // the engine itself listed on a played board that round (+ the bye and a forfeit win, FIDE C.04.3 Art. 1.4.3).
          const derived = sortedIds([...swissRoundFloats(entry)].filter(([, way]) => way === "down").map(([id]) => id));
          expect(derived, `run ${i} round ${round.round}: round ${earlier}'s downfloaters are the printed boards'`).toEqual(printedDownfloaters(run, earlier));
          const listed = sortedIds([...printed.paired.floated, ...(printed.bye === null ? [] : [printed.bye.entrant]), ...printed.boards.flatMap((b) => (b.walkoverTo === undefined ? [] : [b.walkoverTo]))]);
          expect(derived, `run ${i} round ${round.round}: round ${earlier}'s downfloaters are what the engine listed (plus bye and forfeit win)`).toEqual(listed);
          boardsChecked += entry.boards.length;
          downfloatsChecked += derived.length;
          if (entry.bye !== undefined) byesChecked++;
          forfeitsChecked += entry.boards.filter((b) => b.forfeit !== undefined).length;
        }
        // A meeting is a played board: `played` is exactly the printed boards nobody walked over, before this round.
        const metPrinted = sortedIds(
          run.rounds
            .filter((x) => x.round < round.round)
            .flatMap((x) => x.boards.filter((b) => b.walkoverTo === undefined).map((b) => (b.home < b.away ? `${b.home}|${b.away}` : `${b.away}|${b.home}`))),
        );
        expect(sortedIds(round.paired.history.played), `run ${i} round ${round.round}: played is the printed played boards`).toEqual(metPrinted);
        rounds++;
      }
    }
    expect(rounds, "rounds checked").toBeGreaterThanOrEqual(10);
    // Anti-vacuity: an empty list equals an empty list, so the runs must float, seat a bye and forfeit a board for the equalities to mean anything.
    expect(boardsChecked, "earlier boards checked").toBeGreaterThan(0);
    expect(downfloatsChecked, "downfloaters over the runs' facts").toBeGreaterThan(0);
    expect(byesChecked, "byes in the facts").toBeGreaterThan(0);
    expect(forfeitsChecked, "walked-over boards in the facts").toBeGreaterThan(0);
  });

  it("round 1 has nothing to carry (an empty list of rounds, not an absent one) and a later round carries its earlier rounds", () => {
    runs.length = 0;
    buildSwissLate();
    expect(runs.length).toBe(1);
    const [run] = runs;
    expect(run!.rounds[0]!.paired.history.rounds, "round 1").toEqual([]);
    const sizes = run!.rounds.slice(1).map((r) => r.paired.history.rounds?.length);
    expect(sizes.length, "rounds from 2 onward").toBeGreaterThan(0);
    expect(sizes, "round n carries n - 1 entries").toEqual(run!.rounds.slice(1).map((r) => r.round - 1));
  });
});
