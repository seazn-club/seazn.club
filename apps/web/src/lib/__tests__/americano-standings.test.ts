// W7a Task 8 (RB7-L1–L5, L4a, L8, B5, B7, B8 data, B10, E11, E15, O1, O3, T3; pre-flight F13): the one americano/mexicano standings
// function, pure. EVERY expected row below is hand-worked from the rulebook (rulebook-W7-americano-mexicano-ladder.md §5, §7, §9, §12) and the
// plan's "The rules stated once" — the arithmetic is written beside each case — never read back from the function.
//
// A row is written as a tuple, in this column order:
//   [name, place, shared, points, credit, total, diff, won, games, byes, credits]
// points = counted points (decided + finalized); credit = sit-outs × own average, half-up to one decimal (L4a); total = points + credit;
// diff = won − conceded over counted matches (L2: a credit adds 0); won = own score above the opponent's (T3: level is neither);
// games = counted matches; byes = rounds sat (B7, F13); credits = off-script credits (O1, O3; B10: a sit-out, never a game).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { AmericanoSettings } from "@/lib/americano-settings";
import { mergePresenceFields, neverInField } from "@/lib/americano-presence-rules";
import {
  TIE_LINE_KEY,
  americanoStandings,
  countsPoints,
  inFieldByPresence,
  joinedBeforeRoundByTime,
  roundIsTerminal,
  type StandingsFixture,
  type StandingsPerson,
  type StandingsRow,
} from "@/lib/americano-standings";

const AVERAGE: AmericanoSettings = { byeCredit: "average", matchLength: "game_out", roundMinutes: null };
const NONE: AmericanoSettings = { byeCredit: "none", matchLength: "game_out", roundMinutes: null };
/** App PR B Task 9 (RB7-T1): a timed session (R24 pick 3 opens the minutes at 12). */
const TIMED: AmericanoSettings = { byeCredit: "average", matchLength: "timed", roundMinutes: 12 };

/** Round r is drawn at 10:00 + 5r minutes; every player below is in the field from round 1 unless the case says otherwise (app PR B Task 7:
 *  by round, `joined_before_round`, off V578 `americano_presence`). */
const drawnAt = (round: number, plusMinutes = 0) => new Date(Date.UTC(2026, 11, 1, 10, round * 5 + plusMinutes)).toISOString();
const EARLY = new Date(Date.UTC(2026, 11, 1, 9, 0)).toISOString();

type Seat = readonly [string, string];
type Tuple = [string, number, boolean, number, number, number, number, number, number, number, number];

/** persons from `id:Name` pairs, all active, in the field from round 1, never left. */
function roster(...spec: string[]): StandingsPerson[] {
  return spec.map((s) => {
    const [person_id, name] = s.split(":") as [string, string];
    return { person_id, name, active: true, joined_before_round: 1, left_at: null };
  });
}

let seq = 0;
/** The winner a decided generic match's fold names: the higher score; level (or no score) names none (T3). */
const winnerOf = ([h, a]: readonly [number | null, number | null]): "home" | "away" | null =>
  h === null || a === null || h === a ? null : h > a ? "home" : "away";

/** One court of a round: `home` and `away` are the two pairs (person ids), `score` the pairs' recorded points; its winner is the
 *  higher score unless `extra.winner` says otherwise (a sport PR A reads no points for, an organiser's settle). */
function court(
  round: number,
  home: Seat,
  away: Seat,
  score: readonly [number | null, number | null],
  status = "decided",
  extra: Partial<StandingsFixture> = {},
): StandingsFixture {
  seq += 1;
  return {
    id: `f${seq}`,
    round_no: round,
    created_at: drawnAt(round),
    status,
    expunged: false,
    home: { entrant_id: `pair-h${seq}`, persons: home, score: score[0] },
    away: { entrant_id: `pair-a${seq}`, persons: away, score: score[1] },
    forfeit_by: null,
    absent: [],
    winner: winnerOf(score),
    ...extra,
  };
}

/** A walkover (`core.forfeit {by}`): `by` the side holding the absentees, or both; `absent` the fixture_absences rows (Task 7). */
function walkover(round: number, home: Seat, away: Seat, by: "home" | "away" | "both", absent: string[] = [], status = "forfeited"): StandingsFixture {
  const f = court(round, home, away, [null, null], status);
  return { ...f, forfeit_by: by === "both" ? "both" : f[by].entrant_id, absent };
}

const flat = (rows: readonly StandingsRow[]): Tuple[] =>
  rows.map((r) => [r.name, r.place, r.shared, r.points, r.credit, r.total, r.diff, r.won, r.games, r.byes, r.credits]);
const byName = (rows: readonly StandingsRow[]) => new Map(rows.map((r) => [r.name, r]));

describe("americanoStandings — the empty case first (R13)", () => {
  it("RB7-E11 no counted match: every person at 0, all share place 1, the table is not empty", () => {
    // differential: today [] — `personalPointsLeaderboard` joins match_states over decided/finalized only, so no counted match = no rows.
    // Names run against the ids (p1 Hal … p8 Al), so the by-name display is not the input order.
    const persons = roster("p1:Hal", "p2:Gus", "p3:Fay", "p4:Eve", "p5:Dee", "p6:Cy", "p7:Bo", "p8:Al");
    const zero = (name: string): Tuple => [name, 1, true, 0, 0, 0, 0, 0, 0, 0, 0];
    const expected = ["Al", "Bo", "Cy", "Dee", "Eve", "Fay", "Gus", "Hal"].map(zero);
    // nothing drawn at all
    expect(flat(americanoStandings(persons, [], AVERAGE))).toEqual(expected);
    // round 1 drawn, nothing played yet: still everyone at 0, and nobody sat a bye (the round is not terminal)
    const round1 = [court(1, ["p1", "p2"], ["p3", "p4"], [null, null], "scheduled"), court(1, ["p5", "p6"], ["p7", "p8"], [3, 1], "in_play")];
    const rows = americanoStandings(persons, round1, AVERAGE);
    expect(rows).toHaveLength(8);
    expect(flat(rows)).toEqual(expected);
  });

  it("RB7-E11 an empty roster is an empty table, and one lone player holds place 1 unshared", () => {
    expect(americanoStandings([], [], AVERAGE)).toEqual([]);
    expect(flat(americanoStandings(roster("p1:Ann"), [], AVERAGE))).toEqual([["Ann", 1, false, 0, 0, 0, 0, 0, 0, 0, 0]]);
  });
});

describe("americanoStandings — which results count (L3)", () => {
  it("RB7-L3 decided and finalized count; scheduled, in_play and needs_decision do not; expunged is not counted and credits nothing", () => {
    const persons = roster(
      "p01:Ann", "p02:Bob", "p03:Cat", "p04:Dan", "p05:Eda", "p06:Fox", "p07:Gil", "p08:Hap", "p09:Ivy", "p10:Jo", "p11:Kit", "p12:Lu", "p13:Mo",
    );
    const fixtures = [
      // round 1, terminal: decided 21–15, finalized 21–10, and a withdrawal's expunge (abandoned, expunged) that carried a 5–2 score
      court(1, ["p01", "p02"], ["p03", "p04"], [21, 15], "decided"),
      court(1, ["p05", "p06"], ["p07", "p08"], [21, 10], "finalized"),
      court(1, ["p09", "p10"], ["p11", "p12"], [5, 2], "abandoned", { expunged: true }),
      // round 2, open: scheduled, in_play 7–3, needs_decision 15–15 — recorded scores that must not count
      court(2, ["p01", "p03"], ["p05", "p07"], [null, null], "scheduled"),
      court(2, ["p02", "p04"], ["p06", "p08"], [7, 3], "in_play"),
      court(2, ["p09", "p11"], ["p10", "p12"], [15, 15], "needs_decision"),
    ];
    // Eda, Fox 21 (+11, won 1); Ann, Bob 21 (+6, won 1); Cat, Dan 15 (−6); Gil, Hap 10 (−11); the expunged four 0 with no game and no credit
    // (seated, so no bye either); Mo sat round 1 (terminal: one bye, 0 games ⇒ average 0 ⇒ credit 0) and round 2 (open: no bye).
    expect(flat(americanoStandings(persons, fixtures, AVERAGE))).toEqual<Tuple[]>([
      ["Eda", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
      ["Fox", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
      ["Ann", 3, true, 21, 0, 21, 6, 1, 1, 0, 0],
      ["Bob", 3, true, 21, 0, 21, 6, 1, 1, 0, 0],
      ["Cat", 5, true, 15, 0, 15, -6, 0, 1, 0, 0],
      ["Dan", 5, true, 15, 0, 15, -6, 0, 1, 0, 0],
      ["Gil", 7, true, 10, 0, 10, -11, 0, 1, 0, 0],
      ["Hap", 7, true, 10, 0, 10, -11, 0, 1, 0, 0],
      ["Ivy", 9, true, 0, 0, 0, 0, 0, 0, 0, 0],
      ["Jo", 9, true, 0, 0, 0, 0, 0, 0, 0, 0],
      ["Kit", 9, true, 0, 0, 0, 0, 0, 0, 0, 0],
      ["Lu", 9, true, 0, 0, 0, 0, 0, 0, 0, 0],
      ["Mo", 9, true, 0, 0, 0, 0, 0, 0, 1, 0],
    ]);
  });
});

// The rung datasets: each one's right order differs from BOTH by-name and by-person-id order (L8, class 19).
const RUNG1 = {
  // c1: Cat, Dan 21–26 Eve, Fay; c2: Ann, Bob 15–10 Gus, Hal. Cat/Dan out-point Ann/Bob (21 > 15) on a worse diff (−5 < +5) and fewer wins
  // (0 < 1): points are read first.
  persons: roster("p1:Ann", "p2:Bob", "p3:Cat", "p4:Dan", "p5:Eve", "p6:Fay", "p7:Gus", "p8:Hal"),
  fixtures: () => [court(1, ["p3", "p4"], ["p5", "p6"], [21, 26]), court(1, ["p1", "p2"], ["p7", "p8"], [15, 10])],
  expected: [
    ["Eve", 1, true, 26, 0, 26, 5, 1, 1, 0, 0],
    ["Fay", 1, true, 26, 0, 26, 5, 1, 1, 0, 0],
    ["Cat", 3, true, 21, 0, 21, -5, 0, 1, 0, 0],
    ["Dan", 3, true, 21, 0, 21, -5, 0, 1, 0, 0],
    ["Ann", 5, true, 15, 0, 15, 5, 1, 1, 0, 0],
    ["Bob", 5, true, 15, 0, 15, 5, 1, 1, 0, 0],
    ["Gus", 7, true, 10, 0, 10, -5, 0, 1, 0, 0],
    ["Hal", 7, true, 10, 0, 10, -5, 0, 1, 0, 0],
  ] as Tuple[],
};
const RUNG2 = {
  // c1: Yan, Zed 21–10 Uma, Vic; c2: Abe, Ben 21–19 Cy, Dee. Yan/Zed and Abe/Ben level on points (21) and wins (1); diff +11 > +2.
  persons: roster("p1:Abe", "p2:Ben", "p3:Cy", "p4:Dee", "p5:Uma", "p6:Vic", "p7:Yan", "p8:Zed"),
  fixtures: () => [court(1, ["p7", "p8"], ["p5", "p6"], [21, 10]), court(1, ["p1", "p2"], ["p3", "p4"], [21, 19])],
  expected: [
    ["Yan", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
    ["Zed", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
    ["Abe", 3, true, 21, 0, 21, 2, 1, 1, 0, 0],
    ["Ben", 3, true, 21, 0, 21, 2, 1, 1, 0, 0],
    ["Cy", 5, true, 19, 0, 19, -2, 0, 1, 0, 0],
    ["Dee", 5, true, 19, 0, 19, -2, 0, 1, 0, 0],
    ["Uma", 7, true, 10, 0, 10, -11, 0, 1, 0, 0],
    ["Vic", 7, true, 10, 0, 10, -11, 0, 1, 0, 0],
  ] as Tuple[],
};
const RUNG3 = {
  // r1 c1: Bo, Al 21–15 Dee, Cy;  r1 c2: Hal, Gus 21–18 Eve, Fay;
  // r2 c1: Bo, Dee 15–15 Al, Cy (level at Time, T3);  r2 c2: Hal, Eve 15–12 Gus, Fay.
  // Hal 21+15=36, conceded 18+12=30, +6, won 2.   Al, Bo 21+15=36, conceded 15+15=30, +6, won 1 (the level game is no win).
  // Eve 18+15=33 / 21+12=33, 0, won 1.  Gus 21+12=33 / 18+15=33, 0, won 1.
  // Cy, Dee 15+15=30 / 21+15=36, −6, won 0 (the level game is no loss either).  Fay 18+12=30 / 21+15=36, −6, won 0.
  // Places 1, 2=, 2=, 4=, 4=, 6=, 6=, 6= (L4); within a shared place by name — Al (p2) before Bo (p1), Cy (p4) before Dee (p3).
  persons: roster("p1:Bo", "p2:Al", "p3:Dee", "p4:Cy", "p5:Eve", "p6:Fay", "p7:Gus", "p8:Hal"),
  fixtures: () => [
    court(1, ["p1", "p2"], ["p3", "p4"], [21, 15]),
    court(1, ["p8", "p7"], ["p5", "p6"], [21, 18]),
    court(2, ["p1", "p3"], ["p2", "p4"], [15, 15]),
    court(2, ["p8", "p5"], ["p7", "p6"], [15, 12]),
  ],
  expected: [
    ["Hal", 1, false, 36, 0, 36, 6, 2, 2, 0, 0],
    ["Al", 2, true, 36, 0, 36, 6, 1, 2, 0, 0],
    ["Bo", 2, true, 36, 0, 36, 6, 1, 2, 0, 0],
    ["Eve", 4, true, 33, 0, 33, 0, 1, 2, 0, 0],
    ["Gus", 4, true, 33, 0, 33, 0, 1, 2, 0, 0],
    ["Cy", 6, true, 30, 0, 30, -6, 0, 2, 0, 0],
    ["Dee", 6, true, 30, 0, 30, -6, 0, 2, 0, 0],
    ["Fay", 6, true, 30, 0, 30, -6, 0, 2, 0, 0],
  ] as Tuple[],
};

describe("americanoStandings — the one order (L1, L2, L4, L5, L8, T3)", () => {
  it("RB7-L1 rung 1: points first — more points on a worse diff and fewer wins still ranks above (L8)", () => {
    expect(flat(americanoStandings(RUNG1.persons, RUNG1.fixtures(), AVERAGE))).toEqual(RUNG1.expected);
  });

  it("RB7-L2 rung 2: on equal points the point difference decides (L1, L8)", () => {
    expect(flat(americanoStandings(RUNG2.persons, RUNG2.fixtures(), AVERAGE))).toEqual(RUNG2.expected);
  });

  it("RB7-L1 rung 3: on equal points and diff the matches won decide, and a 15–15 level game is no win (T3, L8)", () => {
    expect(flat(americanoStandings(RUNG3.persons, RUNG3.fixtures(), AVERAGE))).toEqual(RUNG3.expected);
  });

  it("RB7-T3 a level score is neither a win nor a loss for matches won", () => {
    // The 15–15 game (Bo, Dee v Al, Cy): each of the four keeps exactly the wins of round 1 — Bo 1, Al 1, Dee 0, Cy 0 — and a 0 diff from it.
    const rows = byName(americanoStandings(RUNG3.persons, RUNG3.fixtures(), AVERAGE));
    expect(["Bo", "Al", "Dee", "Cy"].map((n) => [n, rows.get(n)!.won, rows.get(n)!.games])).toEqual([
      ["Bo", 1, 2],
      ["Al", 1, 2],
      ["Dee", 0, 2],
      ["Cy", 0, 2],
    ]);
  });

  it("RB7-L8 every rung's case differs from by-name order and from by-person-id order", () => {
    let checked = 0;
    for (const { persons, expected } of [RUNG1, RUNG2, RUNG3]) {
      const right = expected.map((t) => t[0]);
      const nameOrder = [...persons].sort((a, b) => a.name.localeCompare(b.name, "en")).map((p) => p.name);
      const idOrder = [...persons].sort((a, b) => (a.person_id < b.person_id ? -1 : 1)).map((p) => p.name);
      expect(right).not.toEqual(nameOrder);
      expect(right).not.toEqual(idOrder);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("RB7-L4 a full tie shares the place: 2=, 2=, 4; displayed by name within", () => {
    const rows = americanoStandings(RUNG3.persons, RUNG3.fixtures(), AVERAGE);
    expect(rows.map((r) => [r.name, r.place, r.shared])).toEqual([
      ["Hal", 1, false],
      ["Al", 2, true],
      ["Bo", 2, true],
      ["Eve", 4, true],
      ["Gus", 4, true],
      ["Cy", 6, true],
      ["Dee", 6, true],
      ["Fay", 6, true],
    ]);
  });

  it("RB7-L5 head-to-head never separates a tie", () => {
    // r1 c1: Bea, Cal 21–15 Ada, Dot (Bea beat Ada head to head);  r1 c2: Eli, Fin 21–15 Gil, Hob;
    // r2 c1: Ada, Eli 21–15 Cal, Gil;  r2 c2: Bea, Hob 15–21 Dot, Fin.
    // Ada, Bea, Cal, Dot each 36 for / 36 against, diff 0, won 1 ⇒ one shared place 3, by name — Bea's head-to-head win lifts her nowhere,
    // and Bea's id (p1) sorting first does not either.  Eli, Fin 42 / 30, +12, won 2.  Gil, Hob 30 / 42, −12, won 0.
    const persons = roster("p1:Bea", "p2:Ada", "p3:Cal", "p4:Dot", "p5:Eli", "p6:Fin", "p7:Gil", "p8:Hob");
    const fixtures = [
      court(1, ["p1", "p3"], ["p2", "p4"], [21, 15]),
      court(1, ["p5", "p6"], ["p7", "p8"], [21, 15]),
      court(2, ["p2", "p5"], ["p3", "p7"], [21, 15]),
      court(2, ["p1", "p8"], ["p4", "p6"], [15, 21]),
    ];
    expect(flat(americanoStandings(persons, fixtures, AVERAGE))).toEqual<Tuple[]>([
      ["Eli", 1, true, 42, 0, 42, 12, 2, 2, 0, 0],
      ["Fin", 1, true, 42, 0, 42, 12, 2, 2, 0, 0],
      ["Ada", 3, true, 36, 0, 36, 0, 1, 2, 0, 0],
      ["Bea", 3, true, 36, 0, 36, 0, 1, 2, 0, 0],
      ["Cal", 3, true, 36, 0, 36, 0, 1, 2, 0, 0],
      ["Dot", 3, true, 36, 0, 36, 0, 1, 2, 0, 0],
      ["Gil", 7, true, 30, 0, 30, -12, 0, 2, 0, 0],
      ["Hob", 7, true, 30, 0, 30, -12, 0, 2, 0, 0],
    ]);
  });

  it("RB7-L7 the tie line is one dictionary key", () => {
    expect(TIE_LINE_KEY).toBe("americano.tieLine");
  });
});

describe("americanoStandings — byes and the bye credit (B5, B7, B10, L4a, F13)", () => {
  const five = () => roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve");

  it("RB7-B5 own average — the sitter of round 1 has 0 games and credit 0; after scoring 21 in round 2 the credit is 21", () => {
    // Five players, one court. r1: Ann, Bob 21–10 Cat, Dan; Eve sits.
    const r1 = [court(1, ["a", "b"], ["c", "d"], [21, 10])];
    expect(flat(americanoStandings(five(), r1, AVERAGE))).toEqual<Tuple[]>([
      ["Ann", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
      ["Bob", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
      ["Cat", 3, true, 10, 0, 10, -11, 0, 1, 0, 0],
      ["Dan", 3, true, 10, 0, 10, -11, 0, 1, 0, 0],
      // rulebook §12: "Credit 0 after round 1, recomputed once they play" — 1 bye × (0 points ÷ 0 games ⇒ average 0)
      ["Eve", 5, false, 0, 0, 0, 0, 0, 0, 1, 0],
    ]);
    // r2: Eve, Ann 21–12 Bob, Cat; Dan sits.
    // Ann 21+21=42 / 10+12=22, +20, won 2.  Eve 21 / 12, +9, won 1, 1 bye × 21/1 = 21 ⇒ total 42 (below Ann on diff).
    // Bob 21+12=33 / 10+21=31, +2, won 1.  Cat 10+12=22 / 21+21=42, −20.  Dan 10 / 21, −11, 1 bye × 10/1 = 10 ⇒ total 20.
    const r2 = [...r1, court(2, ["e", "a"], ["b", "c"], [21, 12])];
    expect(flat(americanoStandings(five(), r2, AVERAGE))).toEqual<Tuple[]>([
      ["Ann", 1, false, 42, 0, 42, 20, 2, 2, 0, 0],
      ["Eve", 2, false, 21, 21, 42, 9, 1, 1, 1, 0],
      ["Bob", 3, false, 33, 0, 33, 2, 1, 2, 0, 0],
      ["Cat", 4, false, 22, 0, 22, -20, 0, 2, 0, 0],
      ["Dan", 5, false, 10, 10, 20, -11, 0, 1, 1, 0],
    ]);
  });

  it("RB7-B5 byeCredit none: credit 0", () => {
    // The same two rounds with the credit set to nothing: Eve 21, Dan 10, byes still counted (the Byes column, B8).
    const fixtures = [court(1, ["a", "b"], ["c", "d"], [21, 10]), court(2, ["e", "a"], ["b", "c"], [21, 12])];
    expect(flat(americanoStandings(five(), fixtures, NONE))).toEqual<Tuple[]>([
      ["Ann", 1, false, 42, 0, 42, 20, 2, 2, 0, 0],
      ["Bob", 2, false, 33, 0, 33, 2, 1, 2, 0, 0],
      ["Cat", 3, false, 22, 0, 22, -20, 0, 2, 0, 0],
      ["Eve", 4, false, 21, 0, 21, 9, 1, 1, 1, 0],
      ["Dan", 5, false, 10, 0, 10, -11, 0, 1, 1, 0],
    ]);
  });

  it("RB7-L4a an own-average credit is ranked and shown to one decimal", () => {
    // Session 1 — r1: Ann, Bob 19–10 Cat, Dan (Eve sits); r2: Ann, Cat 3–11 Bob, Eve (Dan sits); r3: Ann, Eve 10–4 Bob, Dan (Cat sits).
    // Eve 11+10=21 over 2 games, 1 bye ⇒ 21/2 = 10.5 ⇒ total 31.5; conceded 3+4=7, +14.  Ann 19+3+10=32 / 10+11+4=25, +7, won 2.
    // Bob 19+11+4=34 / 10+3+10=23, +11.  Dan 10+4=14 / 19+10=29, −15, 14/2 = 7 ⇒ 21.  Cat 10+3=13 / 19+11=30, −17, 13/2 = 6.5 ⇒ 19.5.
    // 31.5 ranks BELOW Ann's 32: rounded up to a whole 32 it would tie her and win on diff (+14 > +7).
    const s1 = [
      court(1, ["a", "b"], ["c", "d"], [19, 10]),
      court(2, ["a", "c"], ["b", "e"], [3, 11]),
      court(3, ["a", "e"], ["b", "d"], [10, 4]),
    ];
    expect(flat(americanoStandings(five(), s1, AVERAGE))).toEqual<Tuple[]>([
      ["Bob", 1, false, 34, 0, 34, 11, 2, 3, 0, 0],
      ["Ann", 2, false, 32, 0, 32, 7, 2, 3, 0, 0],
      ["Eve", 3, false, 21, 10.5, 31.5, 14, 2, 2, 1, 0],
      ["Dan", 4, false, 14, 7, 21, -15, 0, 2, 1, 0],
      ["Cat", 5, false, 13, 6.5, 19.5, -17, 0, 2, 1, 0],
    ]);
    // Session 2 — r1: Ann, Bob 11–5 Cat, Dan (Eve sits); r2: Ann, Cat 10–11 Bob, Eve (Dan sits); r3: Ann, Eve 10–9 Bob, Dan (Cat sits).
    // Eve 11+10=21 / 10+9=19, +2, 10.5 ⇒ 31.5.  Ann 11+10+10=31 / 5+11+9=25, +6, won 2.  Bob 11+11+9=31 / 5+10+10=25, +6, won 2.
    // Cat 5+10=15 / 11+11=22, −7, 15/2 = 7.5 ⇒ 22.5.  Dan 5+9=14 / 11+10=21, −7, 7 ⇒ 21.
    // 31.5 ranks ABOVE the 31s: rounded down to a whole 31 it would tie them and lose on diff (+2 < +6).
    const s2 = [
      court(1, ["a", "b"], ["c", "d"], [11, 5]),
      court(2, ["a", "c"], ["b", "e"], [10, 11]),
      court(3, ["a", "e"], ["b", "d"], [10, 9]),
    ];
    expect(flat(americanoStandings(five(), s2, AVERAGE))).toEqual<Tuple[]>([
      ["Eve", 1, false, 21, 10.5, 31.5, 2, 2, 2, 1, 0],
      ["Ann", 2, true, 31, 0, 31, 6, 2, 3, 0, 0],
      ["Bob", 2, true, 31, 0, 31, 6, 2, 3, 0, 0],
      ["Cat", 4, false, 15, 7.5, 22.5, -7, 0, 2, 1, 0],
      ["Dan", 5, false, 14, 7, 21, -7, 0, 2, 1, 0],
    ]);
  });

  it("RB7-L4a a credit is rounded half-up to one decimal: 21 over 4 games with 1 bye is 5.25, credited 5.3", () => {
    // Five players, five rounds, each sits once. Ann plays r1–r4 scoring 5, 5, 5, 6 = 21 and sits r5 ⇒ 1 × 21/4 = 5.25 ⇒ 5.3 ⇒ total 26.3.
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [5, 21]),
      court(2, ["a", "c"], ["b", "e"], [5, 21]),
      court(3, ["a", "d"], ["b", "e"], [5, 21]),
      court(4, ["a", "e"], ["c", "d"], [6, 21]),
      court(5, ["b", "c"], ["d", "e"], [21, 10]),
    ];
    const ann = byName(americanoStandings(five(), fixtures, AVERAGE)).get("Ann")!;
    expect([ann.points, ann.games, ann.byes, ann.credit, ann.total]).toEqual([21, 4, 1, 5.3, 26.3]);
  });

  it("RB7-L4a the rounded credit is the ranked one: two exact totals inside one tenth share it, and the diff orders them", () => {
    // OWNER 328: shown AND ranked to one decimal. Eve joined after round 1 was drawn: in the field from round 2 (round 1 missed, B7).
    // r1 (Eve not yet in): Ann, Bob 4–1 Cat, Dan;  r2 (Dan sits): Ann, Cat 4–6 Bob, Eve;  r3 (Cat sits): Ann, Eve 5–3 Bob, Dan;
    // r4 (Ann sits): Bob, Cat 6–5 Dan, Eve;  r5 (Eve sits): Ann, Dan 4–1 Bob, Cat.
    // Ann: 4+4+5+4 = 17 / 1+6+3+1 = 11, +6, won 3 (r1, r3, r5), 4 games, 1 bye ⇒ 17/4 = 4.25 ⇒ 4.3 ⇒ 21.3 (exact 21.25).
    // Eve: 6+5+5 = 16 / 4+3+6 = 13, +3, won 2 (r2, r3), 3 games, 1 bye (r5) ⇒ 16/3 = 5.333 ⇒ 5.3 ⇒ 21.3 (exact 21.333…).
    // Exact, Eve (21.333) is above Ann (21.25); on the shown, ranked 21.3 they are level and Ann's +6 beats Eve's +3.
    // Bob: 4+6+3+6+1 = 20 / 1+4+5+5+4 = 19, +1, won 3 (r1, r2, r4), 5 games, no bye ⇒ 20.
    // Dan: 1+3+5+4 = 13 / 4+5+6+1 = 16, −3, won 1 (r5), 4 games, 1 bye (r2) ⇒ 13/4 = 3.25 ⇒ 3.3 ⇒ 16.3.
    // Cat: 1+4+6+1 = 12 / 4+6+5+4 = 19, −7, won 1 (r4), 4 games, 1 bye (r3) ⇒ 12/4 = 3 ⇒ 15.
    const persons = five().map((p) => (p.person_id === "e" ? { ...p, joined_before_round: 2 } : p));
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [4, 1]),
      court(2, ["a", "c"], ["b", "e"], [4, 6]),
      court(3, ["a", "e"], ["b", "d"], [5, 3]),
      court(4, ["b", "c"], ["d", "e"], [6, 5]),
      court(5, ["a", "d"], ["b", "c"], [4, 1]),
    ];
    expect(flat(americanoStandings(persons, fixtures, AVERAGE))).toEqual<Tuple[]>([
      ["Ann", 1, false, 17, 4.3, 21.3, 6, 3, 4, 1, 0],
      ["Eve", 2, false, 16, 5.3, 21.3, 3, 2, 3, 1, 0],
      ["Bob", 3, false, 20, 0, 20, 1, 3, 5, 0, 0],
      ["Dan", 4, false, 13, 3.3, 16.3, -3, 1, 4, 1, 0],
      ["Cat", 5, false, 12, 3, 15, -7, 1, 4, 1, 0],
    ]);
  });

  it("RB7-B7 a person who joined after round 2 was drawn has no bye in rounds 1–2", () => {
    // Fay joined after round 2 was drawn: in the field from round 3. r1: Ann, Bob 21–15 Cat, Dan (Eve sits); r2: Ann, Cat 21–15 Bob, Eve
    // (Dan sits); r3 (six now, one court, Ann and Bob sit): Cat, Fay 21–15 Dan, Eve.
    // Fay: 21 / 15, +6, won 1, 1 game, NO bye (rounds 1–2 were missed, not sat) ⇒ credit 0, total 21.
    // Eve, on time, for contrast: sat r1 (a bye), 15+15=30 / 21+21=42, −12, 1 bye × 30/2 = 15 ⇒ total 45.
    const persons = [...five(), { person_id: "f", name: "Fay", active: true, joined_before_round: 3, left_at: null }];
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [21, 15]),
      court(2, ["a", "c"], ["b", "e"], [21, 15]),
      court(3, ["c", "f"], ["d", "e"], [21, 15]),
    ];
    const rows = byName(americanoStandings(persons, fixtures, AVERAGE));
    const pick = (n: string) => {
      const r = rows.get(n)!;
      return [r.points, r.diff, r.won, r.games, r.byes, r.credits, r.credit, r.total];
    };
    expect(pick("Fay")).toEqual([21, 6, 1, 1, 0, 0, 0, 21]);
    expect(pick("Eve")).toEqual([30, -12, 0, 2, 1, 0, 15, 45]);
  });

  it("RB7-O8 a person who withdrew in round 4 keeps their round-2 bye and sits no bye after leaving (F13)", () => {
    // Eve withdrew one minute after round 4 was drawn (left_at), so her entrant is no longer active.
    // r1: Ann, Eve 10–21 Bob, Cat (Dan sits); r2: Ann, Bob 21–15 Cat, Dan (EVE SITS); r3: Bob, Eve 12–21 Ann, Dan (Cat sits);
    // r4: Cat, Eve 8–21 Ann, Dan (Bob sits); r5, r6 without her: Ann, Bob 21–15 Cat, Dan; Ann, Cat 21–15 Bob, Dan.
    // Eve: 10+12+8 = 30 / 21×3 = 63, −33, won 0, 3 games; byes = 1 (round 2 only — rounds 5 and 6 came after she left) ⇒ 1 × 30/3 = 10 ⇒ 40.
    const persons = five().map((p) => (p.person_id === "e" ? { ...p, active: false, left_at: drawnAt(4, 1) } : p));
    const fixtures = [
      court(1, ["a", "e"], ["b", "c"], [10, 21]),
      court(2, ["a", "b"], ["c", "d"], [21, 15]),
      court(3, ["b", "e"], ["a", "d"], [12, 21]),
      court(4, ["c", "e"], ["a", "d"], [8, 21]),
      court(5, ["a", "b"], ["c", "d"], [21, 15]),
      court(6, ["a", "c"], ["b", "d"], [21, 15]),
    ];
    const eve = byName(americanoStandings(persons, fixtures, AVERAGE)).get("Eve")!;
    expect([eve.points, eve.diff, eve.won, eve.games, eve.byes, eve.credits, eve.credit, eve.total]).toEqual([30, -33, 0, 3, 1, 0, 10, 40]);
  });

  it("RB7-O8 an americano drawn upfront (every round one draw time): a leaver keeps the bye before their last seat and none after it (Task 9 I1)", () => {
    // All six rounds share round 1's draw time (one insert). Eve withdrew after round 4; the loader knows her leave by round
    // (left_before_round 5: the round after her last seat) and by a time after every draw. Same rounds as the O8 case above.
    // By hand: byes = 1 (round 2, before her round-3 and round-4 seats); rounds 5 and 6 are after she left ⇒ none ⇒ 30 + 10 = 40.
    // differential: by time alone every round reads "drawn before she left" ⇒ 3 byes ⇒ 3 × 10 = 30 credit ⇒ 60.
    const one = drawnAt(1);
    const persons = five().map((p) => (p.person_id === "e" ? { ...p, active: false, left_at: drawnAt(1, 1), left_before_round: 5 } : p));
    const fixtures = [
      court(1, ["a", "e"], ["b", "c"], [10, 21]),
      court(2, ["a", "b"], ["c", "d"], [21, 15]),
      court(3, ["b", "e"], ["a", "d"], [12, 21]),
      court(4, ["c", "e"], ["a", "d"], [8, 21]),
      court(5, ["a", "b"], ["c", "d"], [21, 15]),
      court(6, ["a", "c"], ["b", "d"], [21, 15]),
    ].map((f) => ({ ...f, created_at: one }));
    const eve = byName(americanoStandings(persons, fixtures, AVERAGE)).get("Eve")!;
    expect([eve.byes, eve.credit, eve.total]).toEqual([1, 10, 40]);
    // Without the round, the time alone keeps every bye (the defect I1 names).
    const byTime = persons.map((p) => (p.person_id === "e" ? { ...p, left_before_round: null } : p));
    expect(byName(americanoStandings(byTime, fixtures, AVERAGE)).get("Eve")!.byes).toBe(3);
  });

  it("RB7-B7 boundaries: a round is drawn at its earliest court; joined at the draw instant is in the field, left at it is not (F13)", () => {
    // Round 1 seats eight on two courts created three minutes apart (10:05 and 10:08); the round was drawn at 10:05, its earliest.
    // A person with no presence row is read by time (`joinedBeforeRoundByTime`, PR A's reading, the loader's fallback):
    // Ivy joined at 10:06 — after the draw, before the second court: missed, not sat (B7) ⇒ in the field from round 2 ⇒ 0 byes.
    // Jo joined at 10:05 exactly — the same instant (one transaction) as the draw: the plan's created_at ≤ draw ⇒ round 1 ⇒ 1 bye.
    // Kit left at 10:05 exactly — gone when the draw read the field (in the field ⇔ joined ≤ draw < left) ⇒ 0 byes.
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [21, 15]),
      { ...court(1, ["e", "f"], ["g", "h"], [21, 15]), created_at: drawnAt(1, 3) },
    ];
    expect(joinedBeforeRoundByTime(drawnAt(1, 1), fixtures), "Ivy").toBe(2);
    expect(joinedBeforeRoundByTime(drawnAt(1), fixtures), "Jo").toBe(1);
    expect(joinedBeforeRoundByTime(EARLY, fixtures), "before every draw").toBe(1);
    expect(joinedBeforeRoundByTime(drawnAt(1, 4), fixtures), "after the second court too: still round 1's draw that was missed").toBe(2);
    expect(joinedBeforeRoundByTime(EARLY, []), "the empty case: no round drawn, round 1").toBe(1);
    const persons = [
      ...roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eda", "f:Fox", "g:Gil", "h:Hap"),
      { person_id: "i", name: "Ivy", active: true, joined_before_round: joinedBeforeRoundByTime(drawnAt(1, 1), fixtures), left_at: null },
      { person_id: "j", name: "Jo", active: true, joined_before_round: joinedBeforeRoundByTime(drawnAt(1), fixtures), left_at: null },
      { person_id: "k", name: "Kit", active: false, joined_before_round: 1, left_at: drawnAt(1) },
    ];
    const rows = byName(americanoStandings(persons, fixtures, AVERAGE));
    expect(["Ivy", "Jo", "Kit"].map((n) => [n, rows.get(n)!.byes])).toEqual([
      ["Ivy", 0],
      ["Jo", 1],
      ["Kit", 0],
    ]);
  });

  it("RB7-B7 the round, never the draw time: an americano drawn upfront (every round one instant) still knows who joined in round 3", () => {
    // app PR B Task 7 (V578): every round of an americano is inserted at one instant, so no time can say a person joined before round 3.
    // Fay (joined_before_round 3) missed rounds 1–2 and sat round 4. Gus joined before round 1 and sat rounds 1, 2 and 4.
    // r1: Ann, Bob 21–15 Cat, Dan (Eve, Gus sit); r2: Ann, Cat 21–15 Bob, Eve (Dan, Gus sit); r3: Cat, Fay 21–15 Dan, Gus (Ann, Bob, Eve
    // sit); r4: Ann, Bob 21–15 Cat, Eve (Dan, Fay, Gus sit).
    // Fay: 1 bye (r4) — by time alone (drawn ≥ joined) rounds 1 and 2 would read as sat too ⇒ 3.  // differential: by time 3, by round 1
    // Gus: 3 byes (r1, r2, r4).
    const one = drawnAt(1);
    const persons = [...five(), { person_id: "f", name: "Fay", active: true, joined_before_round: 3, left_at: null }, { person_id: "g", name: "Gus", active: true, joined_before_round: 1, left_at: null }];
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [21, 15]),
      court(2, ["a", "c"], ["b", "e"], [21, 15]),
      court(3, ["c", "f"], ["d", "g"], [21, 15]),
      court(4, ["a", "b"], ["c", "e"], [21, 15]),
    ].map((f) => ({ ...f, created_at: one }));
    const rows = byName(americanoStandings(persons, fixtures, AVERAGE));
    expect([rows.get("Fay")!.byes, rows.get("Gus")!.byes]).toEqual([1, 3]);
    // Fay's credit: 1 bye × 21/1 = 21 ⇒ total 42.
    expect([rows.get("Fay")!.credit, rows.get("Fay")!.total]).toEqual([21, 42]);
  });

  it("RB7-O5 a recorded leave by round (left_after_round): no bye after the last round in the field, the byes before it kept", () => {
    // Eve's presence row says she was in the field to round 2 (left_after_round 2); her entrant is still active (the leave is recorded by
    // round only). r1: Ann, Bob 21–15 Cat, Dan (Eve sits: a bye); r2: Ann, Cat 21–15 Bob, Eve; r3: Ann, Bob 21–15 Cat, Dan (Eve gone: none).
    // Eve: 15 / 21, 1 game, 1 bye ⇒ 15 credit ⇒ 30. Without the leave: 2 byes ⇒ 30 credit ⇒ 45.
    const persons = five().map((p) => (p.person_id === "e" ? { ...p, left_after_round: 2 } : p));
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [21, 15]),
      court(2, ["a", "c"], ["b", "e"], [21, 15]),
      court(3, ["a", "b"], ["c", "d"], [21, 15]),
    ];
    const eve = byName(americanoStandings(persons, fixtures, AVERAGE)).get("Eve")!;
    expect([eve.byes, eve.credit, eve.total]).toEqual([1, 15, 30]);
    const stayed = byName(americanoStandings(five(), fixtures, AVERAGE)).get("Eve")!;
    expect([stayed.byes, stayed.total], "premise: without the leave she sits round 3 too").toEqual([2, 45]);
  });

  it("RB7-O5 a joiner who leaves before playing (left_after_round = joined_before_round - 1, V578's floor) is read, never refused", () => {
    // App PR B Task 8 (Task 7 review m-2): Eve joins before round 3 and leaves before it starts - the row V578's CHECK admits at its floor
    // (left 2 = join 3 - 1). She was in the field for no round: no bye in r1, r2 (missed, B7) nor r3 (gone), 0 points, and the table is
    // read whole. One below the floor (left 1) is the refusal the L3 list pins.
    const persons = five().map((p) => (p.person_id === "e" ? { ...p, joined_before_round: 3, left_after_round: 2 } : p));
    const fixtures = [court(1, ["a", "b"], ["c", "d"], [21, 15]), court(2, ["a", "c"], ["b", "d"], [21, 15]), court(3, ["a", "d"], ["b", "c"], [21, 15])];
    const rows = americanoStandings(persons, fixtures, AVERAGE);
    expect(rows.length, "the whole table is read").toBe(5);
    const eve = byName(rows).get("Eve")!;
    expect([eve.byes, eve.points, eve.games, eve.total]).toEqual([0, 0, 0, 0]);
  });

  it("RB7-B10 a credit is not a game in the average", () => {
    // r1: Ann, Bob 21–15 Cat, Dan (Eve sits); r2: Ann, Cat v Bob, Eve abandoned in game-out mode at 4–2 (Dan sits) ⇒ all four credited;
    // r3: Bob, Cat 21–10 Dan, Eve (Ann sits).
    // Ann: 21 / 15, +6, won 1, ONE game; sit-outs = 1 bye + 1 credit = 2 ⇒ 2 × 21/1 = 42 ⇒ total 63. (As a game: 2 × 21/2 = 21.)
    const fixtures = [
      court(1, ["a", "b"], ["c", "d"], [21, 15]),
      court(2, ["a", "c"], ["b", "e"], [4, 2], "abandoned"),
      court(3, ["b", "c"], ["d", "e"], [21, 10]),
    ];
    const ann = byName(americanoStandings(five(), fixtures, AVERAGE)).get("Ann")!;
    expect([ann.points, ann.diff, ann.won, ann.games, ann.byes, ann.credits, ann.credit, ann.total]).toEqual([21, 6, 1, 1, 1, 1, 42, 63]);
  });
});

describe("americanoStandings — off-script (O1, O3, E15)", () => {
  const four = () => roster("a:Ann", "b:Bob", "c:Cat", "d:Dan");
  // Round 1, every case: Ann, Bob 21–15 Cat, Dan ⇒ averages Ann 21, Bob 21, Cat 15, Dan 15. Round 2 is the off-script court Ann, Cat v Bob, Dan.
  const r1 = () => court(1, ["a", "b"], ["c", "d"], [21, 15]);

  it("RB7-O1 a forfeit with one absentee: the absentee gets nothing, the other three one credit and no win", () => {
    // Walkover by Ann's pair, Ann absent: Ann 21 (no credit); Cat 15 + 15 = 30 (her partner is present); Bob 21 + 21 = 42; Dan 15 + 15 = 30.
    const rows = americanoStandings(four(), [r1(), walkover(2, ["a", "c"], ["b", "d"], "home", ["a"])], AVERAGE);
    expect(flat(rows)).toEqual<Tuple[]>([
      ["Bob", 1, false, 21, 21, 42, 6, 1, 1, 0, 1],
      ["Cat", 2, true, 15, 15, 30, -6, 0, 1, 0, 1],
      ["Dan", 2, true, 15, 15, 30, -6, 0, 1, 0, 1],
      ["Ann", 4, false, 21, 0, 21, 6, 1, 1, 0, 0],
    ]);
  });

  it("RB7-O1 a finalized walkover with its absence rows reads as the forfeited one (Task 7: the standing walkover after finalize)", () => {
    const rows = americanoStandings(four(), [r1(), walkover(2, ["a", "c"], ["b", "d"], "home", ["a"], "finalized")], AVERAGE);
    expect(flat(rows)).toEqual<Tuple[]>([
      ["Bob", 1, false, 21, 21, 42, 6, 1, 1, 0, 1],
      ["Cat", 2, true, 15, 15, 30, -6, 0, 1, 0, 1],
      ["Dan", 2, true, 15, 15, 30, -6, 0, 1, 0, 1],
      ["Ann", 4, false, 21, 0, 21, 6, 1, 1, 0, 0],
    ]);
  });

  it("RB7-O1 a forfeit without absence rows: the forfeiting pair absent, the other pair credited", () => {
    // Walkover by Ann, Cat with no rows: both absent. Bob 21 + 21 = 42; Dan 15 + 15 = 30; Ann 21; Cat 15.
    const rows = americanoStandings(four(), [r1(), walkover(2, ["a", "c"], ["b", "d"], "home")], AVERAGE);
    expect(flat(rows)).toEqual<Tuple[]>([
      ["Bob", 1, false, 21, 21, 42, 6, 1, 1, 0, 1],
      ["Dan", 2, false, 15, 15, 30, -6, 0, 1, 0, 1],
      ["Ann", 3, false, 21, 0, 21, 6, 1, 1, 0, 0],
      ["Cat", 4, false, 15, 0, 15, -6, 0, 1, 0, 0],
    ]);
  });

  it("RB7-O1 a double walkover credits nobody", () => {
    // by "both", no rows: all four absent. The table is round 1 alone, and the walkover is no bye for anyone (all four were seated).
    for (const status of ["forfeited", "finalized"]) {
      const rows = americanoStandings(four(), [r1(), walkover(2, ["a", "c"], ["b", "d"], "both", [], status)], AVERAGE);
      expect(flat(rows), status).toEqual<Tuple[]>([
        ["Ann", 1, true, 21, 0, 21, 6, 1, 1, 0, 0],
        ["Bob", 1, true, 21, 0, 21, 6, 1, 1, 0, 0],
        ["Cat", 3, true, 15, 0, 15, -6, 0, 1, 0, 0],
        ["Dan", 3, true, 15, 0, 15, -6, 0, 1, 0, 0],
      ]);
    }
  });

  it("RB7-O3 an ordinary abandon (game-out): all four credited, no game, no win", () => {
    // Abandoned at 3–1: the recorded score is not counted. Ann, Bob 21 + 21 = 42 (+6, won 1, 1 game); Cat, Dan 15 + 15 = 30.
    const rows = americanoStandings(four(), [r1(), court(2, ["a", "c"], ["b", "d"], [3, 1], "abandoned")], AVERAGE);
    expect(flat(rows)).toEqual<Tuple[]>([
      ["Ann", 1, true, 21, 21, 42, 6, 1, 1, 0, 1],
      ["Bob", 1, true, 21, 21, 42, 6, 1, 1, 0, 1],
      ["Cat", 3, true, 15, 15, 30, -6, 0, 1, 0, 1],
      ["Dan", 3, true, 15, 15, 30, -6, 0, 1, 0, 1],
    ]);
  });

  it("RB7-E15 a cancelled court is terminal, not a sit-out, and credits no one", () => {
    // Five players. r1: Ann, Bob 21–15 Cat, Dan (Eve sits). r2: Ann, Eve v Bob, Cat CANCELLED (Dan sits).
    // Round 2 is terminal, so Dan sat a bye there: 1 × 15/1 = 15 ⇒ 30. Ann, Eve, Bob, Cat were seated: no bye, no credit, no game.
    // Eve keeps her round-1 bye only: 1 × 0 ⇒ 0.
    const persons = roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve");
    const fixtures = [court(1, ["a", "b"], ["c", "d"], [21, 15]), court(2, ["a", "e"], ["b", "c"], [null, null], "cancelled")];
    expect(flat(americanoStandings(persons, fixtures, AVERAGE))).toEqual<Tuple[]>([
      ["Dan", 1, false, 15, 15, 30, -6, 0, 1, 1, 0],
      ["Ann", 2, true, 21, 0, 21, 6, 1, 1, 0, 0],
      ["Bob", 2, true, 21, 0, 21, 6, 1, 1, 0, 0],
      ["Cat", 4, false, 15, 0, 15, -6, 0, 1, 0, 0],
      ["Eve", 5, false, 0, 0, 0, 0, 0, 0, 1, 0],
    ]);
    expect(roundIsTerminal(fixtures, 2)).toBe(true);
  });
});

describe("roundIsTerminal — the one terminal set", () => {
  it("RB7-E15 every terminal status closes a round; scheduled, in_play and needs_decision hold it open; an undrawn round is not terminal", () => {
    // The rulebook's terminal list (plan "The rules stated once"; OWNER 327 for cancelled), typed here as the expected value.
    const terminal = ["decided", "finalized", "forfeited", "abandoned", "cancelled"];
    const open = ["scheduled", "in_play", "needs_decision"];
    let checked = 0;
    for (const s of terminal) {
      expect(roundIsTerminal([{ round_no: 1, status: "decided" }, { round_no: 1, status: s }], 1), s).toBe(true);
      checked++;
    }
    for (const s of open) {
      expect(roundIsTerminal([{ round_no: 1, status: "decided" }, { round_no: 1, status: s }], 1), s).toBe(false);
      checked++;
    }
    expect(checked).toBe(8);
    // Only the asked round is read: an open round 2 leaves round 1 terminal.
    expect(roundIsTerminal([{ round_no: 1, status: "decided" }, { round_no: 2, status: "in_play" }], 1)).toBe(true);
    // Empty case: a round with no fixture was never drawn — not finished (a vacuous "all terminal" would open the door on nothing).
    expect(roundIsTerminal([], 1)).toBe(false);
    expect(roundIsTerminal([{ round_no: 1, status: "decided" }], 2)).toBe(false);
  });
});

describe("americanoStandings — assumptions are guards", () => {
  const four = () => roster("a:Ann", "b:Bob", "c:Cat", "d:Dan");
  const base = () => court(1, ["a", "b"], ["c", "d"], [21, 15]);
  // Every message is matched by its own words, so no guard's case is satisfied by a neighbour's message (one guard masking another).
  const cases: { name: string; persons?: StandingsPerson[]; fixtures: () => StandingsFixture[]; settings?: AmericanoSettings; message: RegExp }[] = [
    { name: "a seated person who is not on the roster", fixtures: () => [court(1, ["a", "b"], ["c", "x"], [21, 15])], message: /seated person x is not on the roster/ },
    { name: "a person listed twice on the roster", persons: [...four(), ...roster("a:Ann")], fixtures: () => [base()], message: /person a is on the roster twice/ },
    { name: "expunged at a status other than abandoned", fixtures: () => [{ ...base(), expunged: true }], message: /expunged is a withdrawal's abandon/ },
    { name: "a walkover side on a status that holds none", fixtures: () => [{ ...base(), forfeit_by: "both" }], message: /a walkover side on a status that holds no walkover/ },
    { name: "a walkover by a side that is not in the fixture", fixtures: () => [{ ...walkover(1, ["a", "b"], ["c", "d"], "home"), forfeit_by: "pair-x" }], message: /side "pair-x" is neither pair/ },
    { name: "an absentee not seated on the forfeiting side", fixtures: () => [walkover(1, ["a", "b"], ["c", "d"], "home", ["c"])], message: /absent person c is not seated on the forfeiting side/ },
    { name: "absence rows without a standing walkover", fixtures: () => [{ ...base(), absent: ["a"] }], message: /absent persons with no standing walkover/ },
    { name: "a forfeited fixture that names no side", fixtures: () => [court(1, ["a", "b"], ["c", "d"], [null, null], "forfeited")], message: /a forfeited fixture names no side/ },
    { name: "a counted match with one score missing", fixtures: () => [court(1, ["a", "b"], ["c", "d"], [21, null])], message: /one side's score missing/ },
    { name: "a counted score that is not a whole number of points", fixtures: () => [court(1, ["a", "b"], ["c", "d"], [21.5, 15])], message: /recorded points 21\.5 are not a whole non-negative number/ },
    { name: "a negative counted score", fixtures: () => [court(1, ["a", "b"], ["c", "d"], [-1, 15])], message: /recorded points -1 are not a whole non-negative number/ },
    // App PR B Task 9 (RB7-O2): a timed session's abandon is counted or credited by whether play began - a fact the loader must hand over.
    {
      name: "an abandon in a timed session with no began fact",
      fixtures: () => [court(1, ["a", "b"], ["c", "d"], [3, 1], "abandoned")],
      settings: TIMED,
      message: /abandon in a timed session carries no began fact/,
    },
    {
      name: "a counted timed abandon that names a winner (an americano abandon is never settled)",
      fixtures: () => [court(1, ["a", "b"], ["c", "d"], [3, 1], "abandoned", { began: true, winner: "home" })],
      settings: TIMED,
      message: /abandoned fixture names a winner/,
    },
    // Task 4 review M2 (app PR B Task 9): a counted match with no points read is refused, never banked 0–0.
    { name: "a counted match with no points read", fixtures: () => [court(1, ["a", "b"], ["c", "d"], [null, null], "decided", { winner: "home" })], message: /counted match with no points read/ },
    { name: "a fixture time that is not a time", fixtures: () => [{ ...base(), created_at: "yesterday" }], message: /created_at "yesterday" is not a time/ },
    {
      name: "a join round that is not a round",
      persons: four().map((p) => (p.person_id === "a" ? { ...p, joined_before_round: 0 } : p)),
      fixtures: () => [base()],
      message: /joined_before_round 0 is not a round/,
    },
    {
      name: "a recorded leave before the person joined",
      persons: four().map((p) => (p.person_id === "a" ? { ...p, joined_before_round: 3, left_after_round: 1 } : p)),
      fixtures: () => [base()],
      message: /left_after_round 1 is before the round before joining \(round 2\)/,
    },
    {
      name: "a leave time that is not a time",
      persons: four().map((p) => (p.person_id === "a" ? { ...p, active: false, left_at: "later" } : p)),
      fixtures: () => [base()],
      message: /left_at "later" is not a time/,
    },
    {
      name: "a leave by round that is not a round",
      persons: four().map((p) => (p.person_id === "a" ? { ...p, active: false, left_at: drawnAt(1, 1), left_before_round: 0 } : p)),
      fixtures: () => [base()],
      message: /left_before_round 0 is not a round/,
    },
    {
      name: "a leave by round on a person who has not left",
      persons: four().map((p) => (p.person_id === "a" ? { ...p, left_before_round: 2 } : p)),
      fixtures: () => [base()],
      message: /person a carries left_before_round but has not left/,
    },
    // G4 (fix round 1): a person merge of two individual entrants of one division can leave one person on two seats.
    { name: "a person seated on both sides of one fixture", fixtures: () => [court(1, ["a", "b"], ["a", "d"], [21, 15])], message: /person a is seated twice in round 1/ },
    {
      name: "a person seated on two courts of one round",
      persons: roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve", "f:Fay", "g:Gus"),
      fixtures: () => [base(), court(1, ["e", "f"], ["g", "a"], [21, 15])],
      message: /person a is seated twice in round 1/,
    },
  ];

  it("RB7-L3 each broken assumption throws by name instead of ranking a wrong table", () => {
    let checked = 0;
    for (const c of cases) {
      expect(() => americanoStandings(c.persons ?? four(), c.fixtures(), c.settings ?? AVERAGE), c.name).toThrow(c.message);
      checked++;
    }
    expect(checked).toBe(22);
  });

  it("RB7-O2 RB7-O3 an abandon in a timed session counts its recorded points once play began; before play, and in game out, all four are credited", () => {
    // RB7-O2 "Abandoned, timed mode: the score as recorded stands" - the side ahead wins (RB7-L1 matches won), a level score is no win
    // (RB7-T3); RB7-O3 "Abandoned, game-out mode: all four players get the bye credit". Expected values are this test's own arithmetic.
    // differential: on the base, every timed abandon threw ("an abandon in timed mode is RB7-O2's") and took the whole table down.
    const tally = (rows: StandingsRow[]) => ["Ann", "Bob", "Cat", "Dan"].map((n) => {
      const r = byName(rows).get(n)!;
      return [n, r.points, r.diff, r.won, r.drawn, r.games, r.credits];
    });
    const ahead = court(1, ["a", "b"], ["c", "d"], [9, 4], "abandoned", { began: true, winner: null });
    expect(tally(americanoStandings(four(), [ahead], TIMED)), "timed, played, home ahead 9-4").toEqual([
      ["Ann", 9, 5, 1, 0, 1, 0],
      ["Bob", 9, 5, 1, 0, 1, 0],
      ["Cat", 4, -5, 0, 0, 1, 0],
      ["Dan", 4, -5, 0, 0, 1, 0],
    ]);
    const behind = court(1, ["a", "b"], ["c", "d"], [2, 6], "abandoned", { began: true, winner: null });
    expect(tally(americanoStandings(four(), [behind], TIMED)).map((r) => r[3]), "the AWAY side ahead wins").toEqual([0, 0, 1, 1]);
    const level = court(1, ["a", "b"], ["c", "d"], [5, 5], "abandoned", { began: true, winner: null });
    expect(tally(americanoStandings(four(), [level], TIMED)), "timed, played, level 5-5: counted, no win").toEqual([
      ["Ann", 5, 0, 0, 1, 1, 0],
      ["Bob", 5, 0, 0, 1, 1, 0],
      ["Cat", 5, 0, 0, 1, 1, 0],
      ["Dan", 5, 0, 0, 1, 1, 0],
    ]);
    // Fix round 1, I2 (controller ruling): play began at an active Start, so an abandon after a bare Start keeps its 0-0 - a counted
    // level game for all four, exactly what Start -> Time banks (RB7-T4) - never four credits.
    const bareStart = court(1, ["a", "b"], ["c", "d"], [0, 0], "abandoned", { began: true, winner: null });
    expect(tally(americanoStandings(four(), [bareStart], TIMED)), "timed, abandoned after a bare Start: 0-0 counted, no win, no credit").toEqual(
      ["Ann", "Bob", "Cat", "Dan"].map((n) => [n, 0, 0, 0, 1, 1, 0]),
    );
    const unplayed = court(1, ["a", "b"], ["c", "d"], [null, null], "abandoned", { began: false, winner: null });
    expect(tally(americanoStandings(four(), [unplayed], TIMED)), "timed, abandoned before its Start: a credit each, no game").toEqual(
      ["Ann", "Bob", "Cat", "Dan"].map((n) => [n, 0, 0, 0, 0, 0, 1]),
    );
    // Game out: the began fact is not read - all four credited whatever was recorded (O3).
    expect(tally(americanoStandings(four(), [{ ...ahead }], AVERAGE)), "game out, played: a credit each").toEqual(
      ["Ann", "Bob", "Cat", "Dan"].map((n) => [n, 0, 0, 0, 0, 0, 1]),
    );
    // The one predicate the loader asks before it reads points (`countsPoints`) agrees with the table, case by case.
    expect([ahead, level, bareStart, unplayed].map((f) => countsPoints(f, TIMED))).toEqual([true, true, true, false]);
    expect(countsPoints(ahead, AVERAGE)).toBe(false);
    expect(countsPoints({ ...ahead, expunged: true }, TIMED), "an expunge is nobody's, timed or not").toBe(false);
  });

  it("RB7-L1 matches won reads the decided winner, not the larger recorded score (a winner that is not the larger score)", () => {
    // A decided match recorded 5–7 whose engine fold names the home pair the winner (the producer PR B brings: a rally-point match, whose winner is decided apart from the points; an organiser's settle of an abandon is NOT one - an americano abandon takes no settle, SETTLE_NOT_APPLICABLE pair_round_abandon) is decided with winner home: Ann, Bob won it,
    // and the points stand as recorded — Ann, Bob 5 / 7 (−2), Cat, Dan 7 / 5 (+2). Order: Cat, Dan 7 above Ann, Bob 5.
    const fixture = court(1, ["a", "b"], ["c", "d"], [5, 7], "decided", { winner: "home" });
    expect(flat(americanoStandings(four(), [fixture], AVERAGE))).toEqual<Tuple[]>([
      ["Cat", 1, true, 7, 0, 7, 2, 0, 1, 0, 0],
      ["Dan", 1, true, 7, 0, 7, 2, 0, 1, 0, 0],
      ["Ann", 3, true, 5, 0, 5, -2, 1, 1, 0, 0],
      ["Bob", 3, true, 5, 0, 5, -2, 1, 1, 0, 0],
    ]);
  });
});

describe("americanoStandings — R27: a second call, and generated sessions", () => {
  it("RB7-L3 a second call returns the same table and mutates nothing", () => {
    const deepFreeze = <T>(o: T): T => {
      if (o !== null && typeof o === "object") {
        for (const v of Object.values(o)) deepFreeze(v);
        Object.freeze(o);
      }
      return o;
    };
    const persons = deepFreeze(RUNG3.persons.map((p) => ({ ...p })));
    const fixtures = deepFreeze(RUNG3.fixtures());
    const first = americanoStandings(persons, fixtures, AVERAGE);
    const second = americanoStandings(persons, fixtures, AVERAGE);
    expect(second).toEqual(first);
    expect(flat(first)).toEqual(RUNG3.expected);
  });

  it("RB7-L2 property: byeCredit none and no off-script fixture ⇒ total === points and Σ diff = 0, over ≥ 50 generated sessions", () => {
    // Generated sessions: 4–12 players, 1–6 rounds, up to ⌊n/4⌋ courts a round, each court decided/finalized (with a score),
    // scheduled, in_play or needs_decision. Beside the brief's two facts, two more read straight off the rules: every counted
    // match is one game for each of its four players (Σ games = 4 × counted) and a non-level counted match is one win for each of
    // its winning pair (Σ won = 2 × decisive), a level one none (T3). Every row is on the roster and in place order.
    const STATUSES = ["decided", "finalized", "scheduled", "in_play", "needs_decision"];
    const session = fc
      .record({
        n: fc.integer({ min: 4, max: 12 }),
        rounds: fc.integer({ min: 1, max: 6 }),
        seed: fc.array(fc.tuple(fc.integer({ min: 0, max: 1_000_000 }), fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 30 }), fc.integer({ min: 0, max: 30 })), {
          minLength: 18,
          maxLength: 18,
        }),
      })
      .map(({ n, rounds, seed }) => {
        const persons = Array.from({ length: n }, (_, i) => ({
          person_id: `p${String(i).padStart(2, "0")}`,
          name: `N${(i * 7) % n}-${i}`,
          active: true,
          joined_before_round: 1,
          left_at: null,
        }));
        const fixtures: StandingsFixture[] = [];
        let k = 0;
        for (let r = 1; r <= rounds; r++) {
          const order = [...persons.map((p) => p.person_id)];
          const [shuffle] = seed[k % seed.length]!;
          for (let i = order.length - 1; i > 0; i--) {
            const j = (shuffle + i * 31) % (i + 1);
            [order[i], order[j]] = [order[j]!, order[i]!];
          }
          for (let c = 0; c < Math.floor(n / 4); c++) {
            const [, st, hs, as] = seed[k % seed.length]!;
            k++;
            const status = STATUSES[st]!;
            const counted = status === STATUSES[0] || status === STATUSES[1];
            fixtures.push(
              court(r, [order[4 * c]!, order[4 * c + 1]!], [order[4 * c + 2]!, order[4 * c + 3]!], counted ? [hs, as] : [null, null], status),
            );
          }
        }
        return { persons, fixtures };
      });
    let sessions = 0;
    let withCounted = 0;
    fc.assert(
      fc.property(session, ({ persons, fixtures }) => {
        const rows = americanoStandings(persons, fixtures, NONE);
        const counted = fixtures.filter((f) => f.status === "decided" || f.status === "finalized");
        const decisive = counted.filter((f) => f.home.score !== f.away.score);
        expect(rows).toHaveLength(persons.length);
        expect(new Set(rows.map((r) => r.person_id))).toEqual(new Set(persons.map((p) => p.person_id)));
        for (const r of rows) {
          expect(r.total).toBe(r.points);
          expect(r.credit).toBe(0);
        }
        expect(rows.reduce((s, r) => s + r.diff, 0)).toBe(0);
        expect(rows.reduce((s, r) => s + r.games, 0)).toBe(4 * counted.length);
        expect(rows.reduce((s, r) => s + r.won, 0)).toBe(2 * decisive.length);
        for (let i = 1; i < rows.length; i++) expect(rows[i]!.place).toBeGreaterThanOrEqual(rows[i - 1]!.place);
        sessions++;
        if (counted.length > 0) withCounted++;
      }),
      { numRuns: 80, seed: 20261203 },
    );
    expect(sessions).toBeGreaterThanOrEqual(50);
    expect(withCounted).toBeGreaterThan(0);
  });
  it("RB7-B5 property: generated sessions with every off-script kind, joiners and leavers agree with test-side tallies and a place oracle", () => {
    // Fix round 1 (m6). Each session: 4–12 players, some joining after a round was drawn or leaving after one; 1–6 rounds seating only
    // those in the field at the draw; each court one of: decided/finalized (scored, or unscored with a winner), scheduled, in_play,
    // needs_decision, a walkover (by a pair or both, with or without absence rows; forfeited or finalized), an abandon, an expunge,
    // a cancelled court; the credit set to own average or nothing. Oracles, written from the rules (never from the module):
    //  Σ byes = Σ over terminal rounds (every court in the rulebook's five) of the persons in the field at the round's draw
    //    (joined ≤ draw < left, or active with no leave) and seated on none of its courts;
    //  Σ credits = Σ walkovers (seated − absent: the rows, else the forfeiting pair or all four) + 4 × abandons (not expunged);
    //  Σ games = 4 × counted; Σ won = 2 × counted with a winner; Σ diff = 0;
    //  per row: credit = (s × p / g) to one decimal, half-up (0 with no game or credit "none"), total = points + credit;
    //  place = 1 + rows strictly better on (total, diff, won); shared ⇔ another row ties all three; display by place then name.
    const TERMINAL_RULEBOOK = new Set(["decided", "finalized", "forfeited", "abandoned", "cancelled"]);
    const rng = (seed: number) => {
      let a = seed | 0;
      return () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    };
    const build = (seed: number) => {
      const r = rng(seed);
      const int = (k: number) => Math.floor(r() * k);
      const n = 4 + int(9);
      const rounds = 1 + int(6);
      // App PR B Task 9: a timed session too (RB7-O2), where an abandon after play counts.
      const settings: AmericanoSettings = { ...(r() < 0.5 ? AVERAGE : NONE), ...(r() < 0.5 ? { matchLength: "timed", roundMinutes: 12 } : {}) };
      const persons: StandingsPerson[] = Array.from({ length: n }, (_, i) => {
        const late = r() < 0.2 && rounds > 1;
        const leaves = r() < 0.2;
        return {
          person_id: `p${String(i).padStart(2, "0")}`,
          name: `N${(i * 5) % n}`,
          active: !leaves,
          // Joined after round k was drawn: in the field from round k + 1.
          joined_before_round: late ? 2 + int(rounds - 1) : 1,
          left_at: leaves ? drawnAt(1 + int(rounds), 2) : null,
        };
      });
      const inField = (p: StandingsPerson, rd: number) =>
        rd >= p.joined_before_round && (p.left_at === null ? p.active : Date.parse(drawnAt(rd)) < Date.parse(p.left_at));
      const fixtures: StandingsFixture[] = [];
      for (let rd = 1; rd <= rounds; rd++) {
        const present = persons.filter((p) => inField(p, rd)).map((p) => p.person_id);
        for (let i = present.length - 1; i > 0; i--) {
          const j = int(i + 1);
          [present[i], present[j]] = [present[j]!, present[i]!];
        }
        const courts = Math.floor(present.length / 4) - (r() < 0.2 ? 1 : 0);
        for (let c = 0; c < courts; c++) {
          const home: Seat = [present[4 * c]!, present[4 * c + 1]!];
          const away: Seat = [present[4 * c + 2]!, present[4 * c + 3]!];
          const kind = int(11);
          const score: [number, number] = [int(22), int(22)];
          if (kind <= 2) fixtures.push(court(rd, home, away, score, kind === 2 ? "finalized" : "decided"));
          // A decided court whose fold names its winner apart from the larger score (a rally-point match; never unscored since Task 9 M2).
          else if (kind === 3) fixtures.push(court(rd, home, away, score, "decided", { winner: r() < 0.5 ? "home" : "away" }));
          else if (kind === 4) fixtures.push(court(rd, home, away, [null, null], ["scheduled", "in_play", "needs_decision"][int(3)]!));
          else if (kind <= 6) {
            const by = (["home", "away", "both"] as const)[int(3)];
            const side = by === "both" ? [...home, ...away] : by === "home" ? [...home] : [...away];
            const absent = r() < 0.5 ? [] : side.filter(() => r() < 0.6);
            fixtures.push(walkover(rd, home, away, by, absent, kind === 6 ? "finalized" : "forfeited"));
          } else if (kind <= 8) fixtures.push(court(rd, home, away, score, "abandoned", { expunged: kind === 8, winner: null, began: r() < 0.5 }));
          else fixtures.push(court(rd, home, away, [null, null], "cancelled"));
        }
      }
      return { persons, fixtures, settings };
    };

    let sessions = 0;
    const reached = { byes: 0, credits: 0, creditValue: 0, shared: 0, joinOrLeave: 0, timedAbandon: 0 };
    fc.assert(
      fc.property(fc.integer(), (seed) => {
        const { persons, fixtures, settings } = build(seed);
        const rows = americanoStandings(persons, fixtures, settings);
        expect(rows).toHaveLength(persons.length);
        expect(new Set(rows.map((x) => x.person_id))).toEqual(new Set(persons.map((p) => p.person_id)));

        // Σ byes, round by round
        let byes = 0;
        for (const rd of new Set(fixtures.map((f) => f.round_no))) {
          const inRound = fixtures.filter((f) => f.round_no === rd);
          if (!inRound.every((f) => TERMINAL_RULEBOOK.has(f.status))) continue;
          const draw = Math.min(...inRound.map((f) => Date.parse(f.created_at)));
          const seated = new Set(inRound.flatMap((f) => [...f.home.persons, ...f.away.persons]));
          byes += persons.filter(
            (p) =>
              !seated.has(p.person_id) &&
              rd >= p.joined_before_round &&
              (p.left_at === null ? p.active : draw < Date.parse(p.left_at)),
          ).length;
        }
        expect(rows.reduce((s, x) => s + x.byes, 0), "Σ byes").toBe(byes);

        // Σ credits, Σ games, Σ won, Σ diff
        let credits = 0;
        let counted = 0;
        let withWinner = 0;
        for (const f of fixtures) {
          if (f.expunged) continue;
          if (f.forfeit_by !== null) credits += 4 - (f.absent.length > 0 ? f.absent.length : f.forfeit_by === "both" ? 4 : 2);
          else if (f.status === "abandoned" && settings.matchLength === "timed" && f.began === true) {
            // O2: counted at its recorded points; the side ahead wins, level is no win.
            counted++;
            if (f.home.score !== f.away.score) withWinner++;
            reached.timedAbandon++;
          } else if (f.status === "abandoned") credits += 4;
          else if (f.status === "decided" || f.status === "finalized") {
            counted++;
            if (f.winner !== null) withWinner++;
          }
        }
        expect(rows.reduce((s, x) => s + x.credits, 0), "Σ credits").toBe(credits);
        expect(rows.reduce((s, x) => s + x.games, 0), "Σ games").toBe(4 * counted);
        expect(rows.reduce((s, x) => s + x.won, 0), "Σ won").toBe(2 * withWinner);
        expect(rows.reduce((s, x) => s + x.diff, 0), "Σ diff").toBe(0);

        // per row: the credit and the total
        for (const x of rows) {
          const sitOuts = x.byes + x.credits;
          const credit = settings.byeCredit === "none" || x.games === 0 ? 0 : Math.round((10 * sitOuts * x.points) / x.games) / 10;
          expect([x.person_id, x.credit, x.total]).toEqual([x.person_id, credit, (10 * x.points + Math.round(10 * credit)) / 10]);
        }

        // the place oracle and the display order
        const strictlyBetter = (a: StandingsRow, b: StandingsRow) =>
          a.total > b.total || (a.total === b.total && (a.diff > b.diff || (a.diff === b.diff && a.won > b.won)));
        for (const x of rows) {
          expect(x.place, x.person_id).toBe(1 + rows.filter((y) => strictlyBetter(y, x)).length);
          expect(x.shared, x.person_id).toBe(rows.some((y) => y !== x && !strictlyBetter(y, x) && !strictlyBetter(x, y)));
        }
        for (let i = 1; i < rows.length; i++) {
          const [a, b] = [rows[i - 1]!, rows[i]!];
          expect(a.place < b.place || (a.place === b.place && a.name.localeCompare(b.name, "en") <= 0), `${a.name} before ${b.name}`).toBe(true);
        }

        sessions++;
        if (byes > 0) reached.byes++;
        if (credits > 0) reached.credits++;
        if (rows.some((x) => x.credit > 0)) reached.creditValue++;
        if (rows.some((x) => x.shared)) reached.shared++;
        if (persons.some((p) => p.joined_before_round !== 1 || p.left_at !== null)) reached.joinOrLeave++;
      }),
      { numRuns: 150, seed: 20261204 },
    );
    expect(sessions).toBeGreaterThanOrEqual(50);
    for (const [what, count] of Object.entries(reached)) expect(count, `sessions reaching ${what}`).toBeGreaterThan(0);
  });
});

// Rulings "defect I-2" (fix round 1) and re-review N-1 / d-1 (fix round 2): a departed person NEVER in the field and seated on no court has no
// row - `neverInField`'s branches with no recorded leave, each with a value that decides it. Five play one court (Ann, Bob 21-10 Cat, Dan;
// Eve sits), Fay has left; the five's rows are RB7-B5's round-1 table above (Eve: 1 bye, credit 0 - no games yet).
describe("americanoStandings — a departed person never in the field has no row (I-2, N-1, d-1)", () => {
  const FIVE_R1: Tuple[] = [
    ["Ann", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
    ["Bob", 1, true, 21, 0, 21, 11, 1, 1, 0, 0],
    ["Cat", 3, true, 10, 0, 10, -11, 0, 1, 0, 0],
    ["Dan", 3, true, 10, 0, 10, -11, 0, 1, 0, 0],
    ["Eve", 5, false, 0, 0, 0, 0, 0, 0, 1, 0],
  ];
  const r1 = () => [court(1, ["a", "b"], ["c", "d"], [21, 10])];
  const withFay = (fay: Partial<StandingsPerson>) => [...roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve"), { person_id: "f", name: "Fay", active: false, joined_before_round: 1, left_at: null, ...fay }];

  it("N-1: derived out 1, joined 1 (withdrawn at round 1's draw, never seated) - no row", () => {
    // The loader's derived bound for a never-seated withdrawal: left at the first draw, out before round 1 (`derivedLeave`, americano.ts).
    expect(flat(americanoStandings(withFay({ left_at: drawnAt(1), left_before_round: 1 }), r1(), AVERAGE))).toEqual<Tuple[]>(FIVE_R1);
  });

  it("N-1: derived out 2, joined 1 (in the field for round 1, sat it) - her row stays, with round 1's bye", () => {
    // Fay was in the field at round 1's draw (left after it) and on no court: a bye (B7, F13), credit 0 (no games). She shares 5th with Eve.
    expect(flat(americanoStandings(withFay({ left_at: drawnAt(1, 1), left_before_round: 2 }), r1(), AVERAGE))).toEqual<Tuple[]>([
      ...FIVE_R1.slice(0, 4),
      ["Eve", 5, true, 0, 0, 0, 0, 0, 0, 1, 0],
      ["Fay", 5, true, 0, 0, 0, 0, 0, 0, 1, 0],
    ]);
  });

  it("d-1: before any round is drawn, a departed person with no leave time has no row; an active one keeps hers", () => {
    const names = (persons: StandingsPerson[]) => americanoStandings(persons, [], AVERAGE).map((r) => r.name);
    expect(names(withFay({})), "withdrawn before Generate: no row").toEqual(["Ann", "Bob", "Cat", "Dan", "Eve"]);
    expect(names(withFay({ active: true })), "control: still in the field - a row").toEqual(["Ann", "Bob", "Cat", "Dan", "Eve", "Fay"]);
  });
});

// T15 F4 (review I5, I7; V578 `earlier_gaps`): a person's field is every stint she played, not only the last one, and a departed person's
// open stint is never read past her departure.
describe("presence stints - every stint counts, a departure ends the open one (I5, I7)", () => {
  it("I7 RB7-B7 the field is [joined, ...) less every gap: an earlier gap stays missed after a second leave", () => {
    // Joined round 1, out after 1 and back before 3 (round 2 missed), out again after 4: in the field for 1, 3 and 4 only.
    const p = { joined_before_round: 1, earlier_gaps: [[1, 3]] as [number, number][], left_after_round: 4, returned_before_round: null };
    expect([1, 2, 3, 4, 5, 6].map((r) => inFieldByPresence(p, r))).toEqual([true, false, true, true, false, false]);
    // And back again before 6: round 5 missed too, 6 on in the field.
    const back = { ...p, returned_before_round: 6 };
    expect([1, 2, 3, 4, 5, 6, 7].map((r) => inFieldByPresence(back, r))).toEqual([true, false, true, true, false, true, true]);
  });

  it("I7 RB7-B7 a second leave keeps stint 1's bye: Fay sat round 1, missed round 2, sat round 3, left after 3", () => {
    // Five on one court a round (Ann, Bob, Cat, Dan, Eve) and Fay. Fay is in the field for rounds 1 and 3 (out after 1, back before 3, out
    // again after 3); she sits both (no court seats her), so 2 byes; round 2 is missed, round 4 she has left. differential: a reader blind
    // to the earlier gap pays round 2 too (3 byes); the writer's old answer (join rewritten to round 3) paid round 3 only (1 bye).
    const persons: StandingsPerson[] = [
      ...roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve"),
      { person_id: "f", name: "Fay", active: false, joined_before_round: 1, left_at: null, left_after_round: 3, returned_before_round: null, earlier_gaps: [[1, 3]] } as StandingsPerson,
    ];
    const fixtures = [court(1, ["a", "b"], ["c", "d"], [21, 10]), court(2, ["a", "e"], ["c", "b"], [21, 10]), court(3, ["d", "e"], ["a", "b"], [21, 10]), court(4, ["c", "e"], ["d", "a"], [21, 10])];
    const fay = americanoStandings(persons, fixtures, AVERAGE).find((r) => r.person_id === "f")!;
    expect(fay.byes, "rounds 1 and 3 sat; round 2 missed; round 4 gone").toBe(2);
  });

  it("I5 a departed player in an open returned stint earns no bye past her departure; the byes of her first stint stand", () => {
    // Fay: in the field for round 1 (sat it), out after 1, back before 3, then withdrawn with no leave recorded (a status flip). Round 3
    // seats the five; she is on no court. differential: today the recorded leave is read as authoritative and round 3 pays her a bye.
    const persons: StandingsPerson[] = [
      ...roster("a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve"),
      { person_id: "f", name: "Fay", active: false, joined_before_round: 1, left_at: null, left_after_round: 1, returned_before_round: 3 },
    ];
    const fixtures = [court(1, ["a", "b"], ["c", "d"], [21, 10]), court(2, ["a", "e"], ["c", "b"], [21, 10]), court(3, ["d", "e"], ["a", "b"], [21, 10])];
    const fay = americanoStandings(persons, fixtures, AVERAGE).find((r) => r.person_id === "f")!;
    expect(fay.byes, "round 1 only").toBe(1);
    // The other direction: back in the field (active), round 3 is a bye she sat.
    const active = americanoStandings(persons.map((p) => (p.person_id === "f" ? { ...p, active: true } : p)), fixtures, AVERAGE).find((r) => r.person_id === "f")!;
    expect(active.byes, "active: rounds 1 and 3").toBe(2);
  });

  it("I5 a presence row alone (no `active`, as writeJoin and the matrix twin read it) with no leave is in the field, never 'never in the field'", () => {
    expect(neverInField({ joined_before_round: 3 })).toBe(false);
    expect(neverInField({ joined_before_round: 3, left_after_round: null, returned_before_round: null })).toBe(false);
    // The control: the table's reading of a departed person with no leave time, before any draw.
    expect(neverInField({ joined_before_round: 1, active: false, left_at: null })).toBe(true);
  });

  it("I7 a person merge reads the UNION of the two fields: a gap only one record missed is no gap", () => {
    const encode = (a: Parameters<typeof mergePresenceFields>[0], b: Parameters<typeof mergePresenceFields>[0]) => mergePresenceFields(a, b);
    const S = { joined_before_round: 1, sit_out_baseline: 0, left_after_round: 1, returned_before_round: 3, earlier_gaps: [] };
    // differential: today a merge with a row that never left drops the survivor's gap (round 2 read as in the field: a bye).
    expect(encode(S, { joined_before_round: 5, sit_out_baseline: 2, left_after_round: null, returned_before_round: null, earlier_gaps: [] }), "joined after the night: the gap stays").toEqual({
      joined_before_round: 1, sit_out_baseline: 0, left_after_round: 1, returned_before_round: 3, earlier_gaps: [],
    });
    expect(encode(S, { joined_before_round: 2, sit_out_baseline: 1, left_after_round: null, returned_before_round: null, earlier_gaps: [] }), "the other record covers round 2: no gap").toEqual({
      joined_before_round: 1, sit_out_baseline: 0, left_after_round: null, returned_before_round: null, earlier_gaps: [],
    });
    expect(encode({ ...S, returned_before_round: null }, { joined_before_round: 1, sit_out_baseline: 0, left_after_round: 4, returned_before_round: null, earlier_gaps: [] }), "both left: the later leave").toEqual({
      joined_before_round: 1, sit_out_baseline: 0, left_after_round: 4, returned_before_round: null, earlier_gaps: [],
    });
    // Two gaps survive: the earlier one is kept beside the latest.
    expect(encode({ ...S, left_after_round: 5, returned_before_round: null, earlier_gaps: [[1, 3]] }, { joined_before_round: 9, sit_out_baseline: 0, left_after_round: 8, returned_before_round: null, earlier_gaps: [] }), "never in the field + two stints").toEqual({
      joined_before_round: 1, sit_out_baseline: 0, left_after_round: 5, returned_before_round: null, earlier_gaps: [[1, 3]],
    });
    expect(encode({ joined_before_round: 3, sit_out_baseline: 0, left_after_round: 2, returned_before_round: null, earlier_gaps: [] }, { joined_before_round: 2, sit_out_baseline: 0, left_after_round: 1, returned_before_round: null, earlier_gaps: [] }), "both never in the field: the floor").toEqual({
      joined_before_round: 2, sit_out_baseline: 0, left_after_round: 1, returned_before_round: null, earlier_gaps: [],
    });
  });
});

