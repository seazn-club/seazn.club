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
import {
  TIE_LINE_KEY,
  americanoStandings,
  roundIsTerminal,
  type StandingsFixture,
  type StandingsPerson,
  type StandingsRow,
} from "@/lib/americano-standings";

const AVERAGE: AmericanoSettings = { byeCredit: "average", matchLength: "game_out", roundMinutes: null };
const NONE: AmericanoSettings = { byeCredit: "none", matchLength: "game_out", roundMinutes: null };

/** Round r is drawn at 10:00 + 5r minutes; every player below joined at 09:00 unless the case says otherwise. */
const drawnAt = (round: number, plusMinutes = 0) => new Date(Date.UTC(2026, 11, 1, 10, round * 5 + plusMinutes)).toISOString();
const EARLY = new Date(Date.UTC(2026, 11, 1, 9, 0)).toISOString();

type Seat = readonly [string, string];
type Tuple = [string, number, boolean, number, number, number, number, number, number, number, number];

/** persons from `id:Name` pairs, all active, joined before round 1, never left. */
function roster(...spec: string[]): StandingsPerson[] {
  return spec.map((s) => {
    const [person_id, name] = s.split(":") as [string, string];
    return { person_id, name, active: true, joined_at: EARLY, left_at: null };
  });
}

let seq = 0;
/** One court of a round: `home` and `away` are the two pairs (person ids), `score` the pairs' recorded points. */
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

  it("RB7-B7 a person who joined after round 2 was drawn has no bye in rounds 1–2", () => {
    // Fay's entrant was created one minute after round 2 was drawn. r1: Ann, Bob 21–15 Cat, Dan (Eve sits); r2: Ann, Cat 21–15 Bob, Eve
    // (Dan sits); r3 (six now, one court, Ann and Bob sit): Cat, Fay 21–15 Dan, Eve.
    // Fay: 21 / 15, +6, won 1, 1 game, NO bye (rounds 1–2 were missed, not sat) ⇒ credit 0, total 21.
    // Eve, on time, for contrast: sat r1 (a bye), 15+15=30 / 21+21=42, −12, 1 bye × 30/2 = 15 ⇒ total 45.
    const persons = [...five(), { person_id: "f", name: "Fay", active: true, joined_at: drawnAt(2, 1), left_at: null }];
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
  const cases: { name: string; persons?: StandingsPerson[]; fixture: () => StandingsFixture; settings?: AmericanoSettings; message: RegExp }[] = [
    { name: "a seated person who is not on the roster", fixture: () => court(1, ["a", "b"], ["c", "x"], [21, 15]), message: /not on the roster/ },
    { name: "a person listed twice on the roster", persons: [...roster("a:Ann", "b:Bob", "c:Cat", "d:Dan"), ...roster("a:Ann")], fixture: base, message: /twice/ },
    { name: "expunged at a status other than abandoned", fixture: () => ({ ...base(), expunged: true }), message: /expunged/ },
    { name: "a walkover side on a status that holds none", fixture: () => ({ ...base(), forfeit_by: base().home.entrant_id }), message: /walkover/ },
    { name: "a walkover by a side that is not in the fixture", fixture: () => ({ ...walkover(1, ["a", "b"], ["c", "d"], "home"), forfeit_by: "pair-x" }), message: /side/ },
    { name: "an absentee not seated on the forfeiting side", fixture: () => walkover(1, ["a", "b"], ["c", "d"], "home", ["c"]), message: /absent/ },
    { name: "absence rows without a standing walkover", fixture: () => ({ ...base(), absent: ["a"] }), message: /absent/ },
    { name: "a forfeited fixture that names no side", fixture: () => court(1, ["a", "b"], ["c", "d"], [null, null], "forfeited"), message: /side/ },
    { name: "a counted match with one score missing", fixture: () => court(1, ["a", "b"], ["c", "d"], [21, null]), message: /score/ },
    { name: "a counted score that is not a whole number of points", fixture: () => court(1, ["a", "b"], ["c", "d"], [21.5, 15]), message: /score/ },
    { name: "a negative counted score", fixture: () => court(1, ["a", "b"], ["c", "d"], [-1, 15]), message: /score/ },
    {
      name: "an abandon in timed mode (RB7-O2 arrives with app PR B)",
      fixture: () => court(1, ["a", "b"], ["c", "d"], [3, 1], "abandoned"),
      settings: { byeCredit: "average", matchLength: "timed", roundMinutes: 12 },
      message: /RB7-O2/,
    },
    { name: "a fixture time that is not a time", fixture: () => ({ ...base(), created_at: "yesterday" }), message: /time/ },
    {
      name: "a join time that is not a time",
      persons: four().map((p) => (p.person_id === "a" ? { ...p, joined_at: "soon" } : p)),
      fixture: base,
      message: /time/,
    },
  ];

  it("RB7-L3 each broken assumption throws by name instead of ranking a wrong table", () => {
    let checked = 0;
    for (const c of cases) {
      expect(() => americanoStandings(c.persons ?? four(), [c.fixture()], c.settings ?? AVERAGE), c.name).toThrow(c.message);
      checked++;
    }
    expect(checked).toBe(14);
  });

  it("RB7-L3 a counted match with no score recorded at all is a game at 0–0 (a sport whose points unit PR B reads)", () => {
    // PR A reads `state.score` only; a non-generic sport's decided match has none. It counts as the game it was — no points, no win.
    const rows = byName(americanoStandings(four(), [court(1, ["a", "b"], ["c", "d"], [null, null])], AVERAGE));
    expect(["Ann", "Cat"].map((n) => [rows.get(n)!.points, rows.get(n)!.diff, rows.get(n)!.won, rows.get(n)!.games])).toEqual([
      [0, 0, 0, 1],
      [0, 0, 0, 1],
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
          joined_at: EARLY,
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
});
