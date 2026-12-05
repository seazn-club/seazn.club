// WHERE a tennis ledger opens its breaks - the premise the groups 1-2 seam walkthrough's T1 drives (`e2e/walkthrough/group12-overlay-seam.spec.ts`).
// That spec once waited for a changeover card after the SET'S FIRST game and timed out in CI: ITF Rule 29(a) gives no rest after the first game of
// a set, and the engine opens its first changeover after the THIRD. The walkthrough now finds each changeover where the engine opens it; this holds
// the engine's declaration to the RULEBOOK, through the loader's own derivation (`replayDerived`, the one every break card is raised from), on the
// walkthrough's own script (a game through deuce and advantage, then home takes every game), so a rule change names this file before CI's browser does.
//
// Expected values are the rulebook's (ITF Rule 29(a): no rest after the first game of each set, a changeover of at most 90 s after every later odd
// game; Rule 10: ends change after the first, third and every later odd game, and a set ends in a set break of at most 120 s), never the engine's
// own constants read back. DB-free.
import { describe, expect, it } from "vitest";
import { correctionRootOf, replayDerived } from "@/server/overlay/recent";
import { AWAY, HOME, newLedger } from "./_ledgers";

interface Opened {
  /** The 1-based set this point closed a game in. */
  set: number;
  /** The 1-based game in that set this point closed. */
  game: number;
  kinds: string[];
}

/** The T1 script: game 1 love, game 2 through deuce and advantage to home, then home takes every game for `sets` sets (each 6-0). Answers the break
 *  kinds opened by each point that CLOSED a game, and the kinds opened by every other point (which must be none). */
function playScript(sets: number): { atGameEnd: Opened[]; midGame: string[][]; points: number; matchOver: boolean } {
  const rig = newLedger("tennis", {});
  rig.add("tennis.toss", { serving: HOME });
  rig.add("core.start", {});
  const atGameEnd: Opened[] = [];
  const midGame: string[][] = [];
  const deuceGame = "AHAHAH" + "H" + "A" + "HH"; // 40-40, Ad-40, deuce again, then home's two points close it
  const love = "HHHH";
  let points = 0;
  let lastGames = 0;
  let gamesInSet = 0;
  let setNo = 1;
  const send = (by: "H" | "A"): void => {
    rig.add("tennis.point", { by: by === "H" ? HOME : AWAY });
    points++;
    const folded = rig.fold();
    const replay = replayDerived({ sportKey: rig.key, module: rig.module, cfg: rig.cfg, lineups: rig.lineups, active: folded.active, rootOf: correctionRootOf(rig.events) });
    const kinds = ((replay.bySeq.get(rig.events.length) as { breaksOpened?: { kind: string }[] } | undefined)?.breaksOpened ?? []).map((b) => b.kind);
    const detail = (rig.summary() as unknown as { detail: { sets: { home: number; away: number; closed: boolean }[]; games: { home: number; away: number } } }).detail;
    const closedSets = detail.sets.filter((s) => s.closed).length;
    // A game closed when the games of the open set rose, or the set itself closed on this point.
    const gamesNow = detail.sets.reduce((n, s) => n + s.home + s.away, 0);
    const prev = lastGames;
    lastGames = gamesNow;
    if (gamesNow > prev) {
      gamesInSet++;
      atGameEnd.push({ set: setNo, game: gamesInSet, kinds });
      if (closedSets >= setNo) {
        setNo++;
        gamesInSet = 0;
      }
    } else midGame.push(kinds);
  };
  const game = (script: string): void => [...script].forEach((c) => send(c as "H" | "A"));
  for (let s = 0; s < sets; s++) {
    if (s === 0) {
      game(love); // game 1
      game(deuceGame); // game 2: A H A H A H (40-40) H (Ad-40) A (deuce) H H
    } else {
      game(love);
      game(love);
    }
    for (let g = 0; g < 4; g++) game(love); // games 3..6: the set closes 6-0
  }
  return { atGameEnd, midGame, points, matchOver: rig.fold().outcome !== null };
}

describe("a tennis ledger opens its breaks where the rulebook says (the T1 walkthrough's premise)", () => {
  it("none after the set's first game or its second; a changeover after the third and fifth; the set's end after the sixth (even total: no changeover with it)", () => {
    const { atGameEnd } = playScript(1);
    expect(atGameEnd, "anti-vacuity: six games closed").toHaveLength(6);
    const kindsAt = (game: number): string[] => atGameEnd.find((g) => g.game === game)!.kinds;
    expect(kindsAt(1), "ITF 29(a): no rest after the first game of a set").toEqual([]);
    expect(kindsAt(2), "an even game: no change of ends").toEqual([]);
    expect(kindsAt(3), "the third game: the first changeover (Rule 10: the first, third and every later odd game; 29(a): a rest from the third)").toEqual(["changeover"]);
    expect(kindsAt(4)).toEqual([]);
    expect(kindsAt(5), "every later odd game").toEqual(["changeover"]);
    expect(kindsAt(6), "6-0: the set closes on an even total, so the set break alone").toEqual(["set_end"]);
  });

  it("the next set starts the count again: no rest after ITS first game either, and the first changeover is again the third (counted)", () => {
    const { atGameEnd, midGame, points, matchOver } = playScript(2);
    expect(atGameEnd, "anti-vacuity: twelve games closed over two sets").toHaveLength(12);
    const second = atGameEnd.filter((g) => g.set === 2);
    expect(second, "the second set's games").toHaveLength(6);
    expect(second[0]!.kinds, "ITF 29(a), each set: none after the first game").toEqual([]);
    expect(second[1]!.kinds).toEqual([]);
    expect(second[2]!.kinds, "the third game of the second set").toEqual(["changeover"]);
    const opened = atGameEnd.flatMap((g) => g.kinds);
    expect(opened.filter((k) => k === "changeover"), "a changeover after games 3 and 5 of each set").toHaveLength(4);
    // Two 6-0 sets win a best-of-3 match: the second set's closing point ENDS THE MATCH, and a finished match has no break after it.
    expect(matchOver, "premise: the engine's own fold says the second set ended the match").toBe(true);
    expect(second[5]!.kinds, "nothing opens when the event ends the match").toEqual([]);
    expect(opened.filter((k) => k === "set_end"), "a set break after the first set only (the second ended the match)").toHaveLength(1);
    // A point that did not close a game opens nothing, ever (the empty case of every break rule).
    expect(midGame.length, "anti-vacuity: mid-game points were checked").toBeGreaterThan(30);
    expect(midGame.every((k) => k.length === 0), "no break opens mid-game").toBe(true);
    expect(atGameEnd.length + midGame.length, "every point is one or the other").toBe(points);
  });
});
