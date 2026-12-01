// Swiss per-round facts (engine 11.1 X-SW-32; FIDE C.04.3 (1 Feb 2026) Art. 1.4.2-1.4.4): the PURE builder, `buildSwissHistory`'s
// `rounds`. The DB-backed counterpart (a real stored stage through Generate / Pair next) is swiss-round-facts-db.test.ts.
//
// The contract is the installed engine's (`SwissHistory.rounds`, `SwissRoundFacts`, rule row X-SW-32): every earlier round of the
// stage, oldest first, each board with BOTH sides' score before that round, a `forfeit` marker naming the side that won a board
// nobody played ("home" | "away", or "none" for a double forfeit), and the pairing-allocated bye. The engine refuses facts that
// miss a meeting in `played`, so `played` and `rounds` must be one fold - the "real consumer" check below hands every built
// history to the real `pairRound`, which is the engine's own guard, never a copy of it.
//
// Every expected value is written out by hand from those declarations (and the app's own rule that a pair has MET only when a
// board was played, X-SW-15) - never read back from the builder. Who floated which way is read through the engine's own
// `swissRoundFloats`, so a change to the engine's definition moves these tests with it.
import { describe, expect, it } from "vitest";
import { pairRound, swissRoundFloats, type SwissHistory, type SwissRoundFacts } from "@seazn/engine/scheduling";
import { buildSwissHistory } from "../stages";
import type { ActiveEntrant, SwissExistingFixture } from "../stages/types";

const field = (...ids: string[]): ActiveEntrant[] => ids.map((id, i) => ({ id, seed: i + 1, swiss_first_round: null }));

/** round -> entrant -> table points going into it (what `stageTablePointsBefore` hands the builder). */
const cut = (rounds: Record<number, Record<string, number>>) =>
  new Map(Object.entries(rounds).map(([r, pts]) => [Number(r), new Map(Object.entries(pts))]));

function row(
  id: string,
  round: number,
  seq: number,
  home: string | null,
  away: string | null,
  outcome: unknown,
  status = "decided",
): SwissExistingFixture {
  return { id, ext_key: null, round_no: round, seq_in_round: seq, status, home_entrant_id: home, away_entrant_id: away, outcome, scheduled_at: null, court_id: null, venue_id: null, schedule_locked: false };
}

const wins = (winner: string, loser: string) => ({ kind: "win", winner, loser });
const bye = (id: string) => ({ kind: "award", winner: id, loser: null, reason: "bye" });
const walkover = (winner: string, loser: string) => ({ kind: "award", winner, loser, reason: "walkover" });

/** How many histories the real engine was handed (anti-vacuity: a sweep that checked none proves nothing). */
let engineChecked = 0;

/** The engine's own guard, as the real consumer: it throws CONFIG_INVALID on facts that miss a meeting, seat an entrant twice or
 *  give a non-finite score. A refusal to PAIR (a rematch, no bye candidate) is a legal answer here, only a throw is a defect. */
function engineAccepts(history: SwissHistory, ids: readonly string[]): void {
  const standings = ids.map((entrantId, i) => ({ entrantId, score: 0, rank: i + 1 }));
  expect(() => pairRound(standings, history), "the real pairRound reads the built history").not.toThrow();
  engineChecked++;
}

const floatsOf = (round: SwissRoundFacts): [string, string][] => [...swissRoundFloats(round)].sort((a, b) => (a[0] < b[0] ? -1 : 1));

describe("buildSwissHistory: the engine's per-round facts (X-SW-32)", () => {
  it("the empty case first: round 1 is handed an EMPTY list of rounds - not none - and nothing has met", () => {
    const h = buildSwissHistory([], field("a", "b", "c", "d"), new Map(), { target: 1, pointsBefore: new Map() });
    expect(h.rounds, "a list, so the engine applies the float criteria with nothing to minimise").toEqual([]);
    expect([...h.played], "nobody has met").toEqual([]);
    engineAccepts(h, ["a", "b", "c", "d"]);
  });

  it("without an ask the history carries no `rounds` at all (the late-entry bye check never needs floats)", () => {
    const h = buildSwissHistory([row("r1b1", 1, 1, "a", "b", wins("a", "b"))], field("a", "b"), new Map());
    expect("rounds" in h, "no key, so the engine reads the deprecated count path with nothing in it").toBe(false);
    expect([...h.played], "and `played` is the fold it always was").toEqual(["a|b"]);
  });

  it("each earlier round, oldest first: a played board carries both sides' score BEFORE it, a bye its round's `bye`", () => {
    // 5 players. Round 1: a-c, b-d, e has the bye (everyone on 0). Round 2 (a, b, e on 2; c, d on 0): a-e level, b-c unequal
    // (b is the higher side), d has the bye.
    const rows = [
      row("r1b1", 1, 1, "a", "c", wins("a", "c")),
      row("r1b2", 1, 2, "b", "d", wins("b", "d")),
      row("r1bye", 1, 3, "e", null, bye("e"), "forfeited"),
      row("r2b1", 2, 1, "a", "e", wins("a", "e")),
      row("r2b2", 2, 2, "b", "c", wins("b", "c")),
      row("r2bye", 2, 3, "d", null, bye("d"), "forfeited"),
    ];
    const pointsBefore = cut({ 1: { a: 0, b: 0, c: 0, d: 0, e: 0 }, 2: { a: 2, b: 2, c: 0, d: 0, e: 2 } });
    const h = buildSwissHistory(rows, field("a", "b", "c", "d", "e"), new Map(), { target: 3, pointsBefore });
    expect(h.rounds).toEqual([
      { boards: [{ home: "a", away: "c", homeScore: 0, awayScore: 0 }, { home: "b", away: "d", homeScore: 0, awayScore: 0 }], bye: "e" },
      { boards: [{ home: "a", away: "e", homeScore: 2, awayScore: 2 }, { home: "b", away: "c", homeScore: 2, awayScore: 0 }], bye: "d" },
    ]);
    // Who floated which way is the ENGINE's reading of those facts: the bye downfloats (Art. 1.4.3), a level board floats
    // nobody, and on b-c the higher side downfloats and the lower upfloats (Art. 1.4.2).
    expect(floatsOf(h.rounds![0]!), "round 1: only the bye downfloats").toEqual([["e", "down"]]);
    expect(floatsOf(h.rounds![1]!), "round 2: b down, c up, and the bye d down").toEqual([["b", "down"], ["c", "up"], ["d", "down"]]);
    expect([...h.played].sort(), "the four boards are the four meetings").toEqual(["a|c", "a|e", "b|c", "b|d"]);
    engineAccepts(h, ["a", "b", "c", "d", "e"]);
  });

  it("a forfeit WIN nobody played carries the winner's side, a double walkover `none`, and neither is a meeting", () => {
    // Round 1: a-b played; c-d a walkover to d (c did not show); a pre-W2b chess win by forfeit is the same fact.
    // Round 2: a-d a double walkover; b-c a retirement AFTER play, which is a played board.
    const rows = [
      row("r1b1", 1, 1, "a", "b", wins("a", "b")),
      row("r1b2", 1, 2, "c", "d", walkover("d", "c"), "forfeited"),
      row("r2b1", 2, 1, "a", "d", { kind: "double_walkover" }, "forfeited"),
      row("r2b2", 2, 2, "b", "c", { kind: "award", winner: "b", loser: "c", reason: "retirement" }, "forfeited"),
    ];
    const played = new Map([["r1b2", false], ["r2b2", true]]);
    const pointsBefore = cut({ 1: { a: 0, b: 0, c: 0, d: 0 }, 2: { a: 2, b: 0, c: 0, d: 2 } });
    const h = buildSwissHistory(rows, field("a", "b", "c", "d"), played, { target: 3, pointsBefore });
    expect(h.rounds).toEqual([
      { boards: [{ home: "a", away: "b", homeScore: 0, awayScore: 0 }, { home: "c", away: "d", homeScore: 0, awayScore: 0, forfeit: "away" }] },
      { boards: [{ home: "a", away: "d", homeScore: 2, awayScore: 2, forfeit: "none" }, { home: "b", away: "c", homeScore: 0, awayScore: 0 }] },
    ]);
    expect(floatsOf(h.rounds![0]!), "the forfeit winner d downfloats, the forfeit loser c floats nobody (Art. 1.4.3)").toEqual([["d", "down"]]);
    expect(floatsOf(h.rounds![1]!), "a double forfeit and a level played board: nobody (Art. 1.4.4)").toEqual([]);
    expect([...h.played].sort(), "only the two PLAYED boards are meetings (X-SW-15): c-d and a-d may meet again").toEqual(["a|b", "b|c"]);
    engineAccepts(h, ["a", "b", "c", "d"]);
  });

  it("the same retirement is a forfeit win before play and a played board after it - the ledger's fact decides", () => {
    // One outcome shape, two ledgers: `reason: "withdrew"` with nothing played is a forfeit (the winner downfloats, the pair
    // has not met); after play it is a result (the higher side downfloats on the scores, and the pair has met).
    const outcome = { kind: "award", winner: "b", loser: "a", reason: "withdrew" };
    const rows = [row("r1b1", 1, 1, "a", "b", outcome, "forfeited")];
    const pointsBefore = cut({ 1: { a: 0, b: 0 } });
    const before = buildSwissHistory(rows, field("a", "b"), new Map([["r1b1", false]]), { target: 2, pointsBefore });
    expect(before.rounds![0]!.boards, "nothing was played: the winner's side").toEqual([{ home: "a", away: "b", homeScore: 0, awayScore: 0, forfeit: "away" }]);
    expect([...before.played], "and they have not met").toEqual([]);
    const after = buildSwissHistory(rows, field("a", "b"), new Map([["r1b1", true]]), { target: 2, pointsBefore });
    expect(after.rounds![0]!.boards, "play happened: a board like any other").toEqual([{ home: "a", away: "b", homeScore: 0, awayScore: 0 }]);
    expect([...after.played], "and they have met").toEqual(["a|b"]);
    engineAccepts(before, ["a", "b"]);
    engineAccepts(after, ["a", "b"]);
  });

  it("a pre-W2b chess win by forfeit with nothing played is a forfeit win; with play recorded it is a played board", () => {
    // The stored shape is a `win` with method "forfeit", not an award (`forfeitShaped`), and the ledger decides as above.
    const LEGACY_CHESS_FORFEIT_WIN = { kind: "win", winner: "a", loser: "b", method: "forfeit" }; // legacy replay row: pre-W2b chess, still stored
    const rows = [row("r1b1", 1, 1, "a", "b", LEGACY_CHESS_FORFEIT_WIN, "decided")];
    const pointsBefore = cut({ 1: { a: 0, b: 0 } });
    const unplayed = buildSwissHistory(rows, field("a", "b"), new Map([["r1b1", false]]), { target: 2, pointsBefore });
    expect(unplayed.rounds![0]!.boards, "the winner is home").toEqual([{ home: "a", away: "b", homeScore: 0, awayScore: 0, forfeit: "home" }]);
    expect([...unplayed.played]).toEqual([]);
    const playedOn = buildSwissHistory(rows, field("a", "b"), new Map([["r1b1", true]]), { target: 2, pointsBefore });
    expect(playedOn.rounds![0]!.boards, "after play: a board").toEqual([{ home: "a", away: "b", homeScore: 0, awayScore: 0 }]);
    expect([...playedOn.played]).toEqual(["a|b"]);
    engineAccepts(unplayed, ["a", "b"]);
    engineAccepts(playedOn, ["a", "b"]);
  });

  it("a No-result board and a board with no result recorded are played boards, as they always were for `played`", () => {
    // The rules row names forfeits only: a board that is neither (a No-result, or an abandoned board nobody settled) is a board
    // the pair sat down to, so it is in `played` AND in the facts - the engine refuses facts that miss a meeting.
    const rows = [
      row("r1b1", 1, 1, "a", "b", { kind: "no_result" }),
      row("r1b2", 1, 2, "c", "d", null, "abandoned"),
    ];
    const pointsBefore = cut({ 1: { a: 0, b: 0, c: 0, d: 0 } });
    const h = buildSwissHistory(rows, field("a", "b", "c", "d"), new Map(), { target: 2, pointsBefore });
    expect(h.rounds![0]!.boards.map((b) => [b.home, b.away, b.forfeit]), "two boards, neither a forfeit").toEqual([["a", "b", undefined], ["c", "d", undefined]]);
    expect([...h.played].sort()).toEqual(["a|b", "c|d"]);
    engineAccepts(h, ["a", "b", "c", "d"]);
  });

  it("the list is POSITIONAL: a round with no rows is an empty entry, so the previous round is always the last one", () => {
    // The engine reads rounds[length - 1] as the previous round and rounds[length - 2] as the one before. Round 2 holds nothing
    // (and round 3 only a bye), so skipping the gaps would hand round 1's floats over as 'the previous round'.
    const rows = [
      row("r1b1", 1, 1, "a", "b", wins("a", "b")),
      row("r3bye", 3, 1, "c", null, bye("c"), "forfeited"),
    ];
    const pointsBefore = cut({ 1: { a: 0, b: 0, c: 0 } }); // no cut for round 3: a bye-only round reads no table
    const h = buildSwissHistory(rows, field("a", "b", "c"), new Map(), { target: 4, pointsBefore });
    expect(h.rounds!.length, "one entry per round before the target").toBe(3);
    expect(h.rounds).toEqual([{ boards: [{ home: "a", away: "b", homeScore: 0, awayScore: 0 }] }, { boards: [] }, { boards: [], bye: "c" }]);
    engineAccepts(h, ["a", "b", "c"]);
  });

  it("rows at or after the round being paired are NOT history: not in `rounds`, and not a meeting (a re-Pair of that round)", () => {
    // A seat left in the round being paired (a pre-Start deletion leaves its neighbours seated) or a later round is no earlier
    // board. Counting its pair as met would hand the engine a meeting no round holds, which it refuses, so a stage the old
    // builder could pair would stop pairing.
    const rows = [
      row("r1b1", 1, 1, "a", "b", wins("a", "b")),
      row("r2b1", 2, 1, "a", "c", null, "scheduled"), // round 2 is the round being paired: a seat from before the re-Pair
      row("r3b1", 3, 1, "b", "d", null, "scheduled"), // a later round's seat
    ];
    const pointsBefore = cut({ 1: { a: 0, b: 0, c: 0, d: 0 } });
    const asked = buildSwissHistory(rows, field("a", "b", "c", "d"), new Map(), { target: 2, pointsBefore });
    expect(asked.rounds!.length, "round 1 only").toBe(1);
    expect([...asked.played], "only round 1's meeting").toEqual(["a|b"]);
    engineAccepts(asked, ["a", "b", "c", "d"]);
    // The history WITHOUT the ask is the fold it always was: every two-seated row (the late-entry bye check reads it so).
    const plain = buildSwissHistory(rows, field("a", "b", "c", "d"), new Map());
    expect([...plain.played].sort(), "unchanged for a caller that asks for no rounds").toEqual(["a|b", "a|c", "b|d"]);
  });

  it("a late entrant's first board reads 0 (the cut does not list them), and a withdrawn entrant's boards still count", () => {
    // Round 1: a-b, c has the bye; d joins in round 2 (not in the round-1 cut). Round 2: a-d (d is the lower side: a downfloats),
    // b-c. Then b withdraws: b is out of the field, but its round-1 and round-2 boards are history, on the points b held.
    const rows = [
      row("r1b1", 1, 1, "a", "b", wins("a", "b")),
      row("r1bye", 1, 2, "c", null, bye("c"), "forfeited"),
      row("r2b1", 2, 1, "a", "d", wins("a", "d")),
      row("r2b2", 2, 2, "b", "c", wins("c", "b")),
    ];
    const pointsBefore = cut({ 1: { a: 0, b: 0, c: 0 }, 2: { a: 2, b: 0, c: 2 } }); // d is not in either cut; b has left but is kept
    const stillIn = field("a", "c", "d").map((e) => (e.id === "d" ? { ...e, swiss_first_round: 2 } : e));
    const h = buildSwissHistory(rows, stillIn, new Map(), { target: 3, pointsBefore });
    expect(h.rounds![1]!.boards, "d came in on 0, against a on 2").toEqual([
      { home: "a", away: "d", homeScore: 2, awayScore: 0 },
      { home: "b", away: "c", homeScore: 0, awayScore: 2 },
    ]);
    expect(floatsOf(h.rounds![1]!), "a down, d up, c down (the higher side of b-c, away), b up").toEqual([["a", "down"], ["b", "up"], ["c", "down"], ["d", "up"]]);
    expect([...h.played].sort(), "b's meetings stand though b has left").toEqual(["a|b", "a|d", "b|c"]);
    engineAccepts(h, ["a", "c", "d"]);
    // The same board with the latecomer on the HOME side: each side's score is read on its own, so d reads 0 there too.
    const dAtHome = rows.map((r) => (r.id === "r2b1" ? row("r2b1", 2, 1, "d", "a", wins("a", "d")) : r));
    const hd = buildSwissHistory(dAtHome, stillIn, new Map(), { target: 3, pointsBefore });
    expect(hd.rounds![1]!.boards[0], "d at home, on 0, against a on 2").toEqual({ home: "d", away: "a", homeScore: 0, awayScore: 2 });
  });

  it("refuses by name rather than guess: a board's round with no cut, two byes in one round, a forfeit winner who holds no seat", () => {
    const board = row("r1b1", 1, 1, "a", "b", wins("a", "b"));
    expect(() => buildSwissHistory([board], field("a", "b"), new Map(), { target: 2, pointsBefore: new Map() })).toThrow(/no table points before round 1/);
    const twoByes = [row("r1bye", 1, 1, "a", null, bye("a"), "forfeited"), row("r1bye2", 1, 2, "b", null, bye("b"), "forfeited")];
    expect(() => buildSwissHistory(twoByes, field("a", "b"), new Map(), { target: 2, pointsBefore: new Map() })).toThrow(/two byes/);
    const stray = row("r1b1", 1, 1, "a", "b", walkover("z", "b"), "forfeited");
    expect(() => buildSwissHistory([stray], field("a", "b"), new Map([["r1b1", false]]), { target: 2, pointsBefore: cut({ 1: { a: 0, b: 0 } }) })).toThrow(/forfeit/);
  });

  it("anti-vacuity: the real engine read every history the tests above built", () => {
    expect(engineChecked, "histories handed to the real pairRound").toBe(11);
  });
});
