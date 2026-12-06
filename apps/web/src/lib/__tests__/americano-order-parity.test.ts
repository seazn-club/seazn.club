// W7a app PR B Task 6 (X-AM-8; RB7-L1–L5, L4a, B9, B10, L6; rulings 311, 328): the table's order is the ENGINE's one order
// (`rankAmericano`, @seazn/engine/scheduling) — the same comparator the mexicano draw ranks by — and PR A's own comparator is gone.
//
// EXPECTED VALUES. Three independent oracles, none of them the code under test:
//  - PR A's comparator, frozen below VERBATIM from lib/americano-standings.ts at 5f3d053bb9 (Task 6 deletes it from the product): parity
//    over a generated corpus proves the swap changes no order PR A shipped (PR A's own hand-worked corpus, americano-standings.test.ts, stays
//    green unchanged beside this file);
//  - the reference family's model 3 (`referenceOrder`, packages/reference, written from the rulebook alone);
//  - the rulebook's arithmetic, written beside each hand case (L4a: ⌊(20·byes·points + games) / (2·games)⌋ tenths, ruling 328).
import fc from "fast-check";
import { describe, expect, it } from "vitest";
// The oracle by relative path: a pure package apps/web does not depend on (as bracket-places-oracle.test.ts imports it).
import { referenceOrder } from "../../../../../packages/reference/src/index.ts";
import type { AmericanoSettings } from "@/lib/americano-settings";
import { americanoPlaces, americanoRowsOf, americanoStandings, type StandingsPerson, type StandingsRow } from "@/lib/americano-standings";

const AVERAGE: AmericanoSettings = { byeCredit: "average", matchLength: "game_out", roundMinutes: null };
const NONE: AmericanoSettings = { byeCredit: "none", matchLength: "game_out", roundMinutes: null };

/** A tallied row, as `americanoStandings` hands it to the order: the counts set, every placed field still 0. */
function tally(person_id: string, name: string, t: { points: number; diff: number; won: number; games: number; byes?: number; credits?: number }): StandingsRow {
  return {
    person_id, name, place: 0, shared: false, split: false, points: t.points, credit: 0, total: 0, pointsTenths: 0, creditTenths: 0,
    diff: t.diff, won: t.won, drawn: 0, games: t.games, byes: t.byes ?? 0, credits: t.credits ?? 0,
  };
}

/** PR A's comparator, frozen from lib/americano-standings.ts at 5f3d053bb9 (lines 268-303): the credit in whole tenths over sit-outs (byes +
 *  credits), then total, diff, won; place = 1 + the rows strictly better; display by place, then name, then id. */
function prAOrder(rows: readonly StandingsRow[], settings: AmericanoSettings): { person_id: string; place: number; shared: boolean; totalTenths: number }[] {
  const ranked = rows.map((t) => {
    const sitOuts = t.byes + t.credits;
    const creditTenths = settings.byeCredit === "none" || t.games === 0 ? 0 : Math.floor((20 * sitOuts * t.points + t.games) / (2 * t.games));
    return { totalTenths: t.points * 10 + creditTenths, row: { ...t } };
  });
  type Ranked = (typeof ranked)[number];
  const better = (a: Ranked, b: Ranked) => b.totalTenths - a.totalTenths || b.row.diff - a.row.diff || b.row.won - a.row.won;
  for (const x of ranked) {
    x.row.place = 1 + ranked.filter((y) => better(y, x) < 0).length;
    x.row.shared = ranked.some((y) => y !== x && better(x, y) === 0);
  }
  return ranked
    .sort((a, b) => better(a, b) || a.row.name.localeCompare(b.row.name, "en") || (a.row.person_id < b.row.person_id ? -1 : a.row.person_id > b.row.person_id ? 1 : 0))
    .map((x) => ({ person_id: x.row.person_id, place: x.row.place, shared: x.row.shared, totalTenths: x.totalTenths }));
}

/** A consistent tallied table: small ranges, so shared places and credits are common. Names collide with no id order on purpose. */
const tableArb = fc
  .array(
    fc.record({
      games: fc.integer({ min: 0, max: 6 }),
      perGame: fc.integer({ min: 0, max: 7 }),
      conceded: fc.integer({ min: 0, max: 40 }),
      winsBy: fc.integer({ min: 0, max: 6 }),
      byes: fc.integer({ min: 0, max: 3 }),
      credits: fc.integer({ min: 0, max: 2 }),
      name: fc.constantFrom("Ann", "Bob", "Cat", "Dan", "Eve", "Fay", "Gus"),
    }),
    { minLength: 1, maxLength: 12 },
  )
  .map((specs) =>
    specs.map((s, i) => {
      const points = s.games === 0 ? 0 : s.games * s.perGame;
      const conceded = s.games === 0 ? 0 : s.conceded;
      // ids run against the names (z…a), so by-id and by-name order differ.
      return tally(`p${String.fromCharCode(122 - i)}`, s.name, { points, diff: points - conceded, won: Math.min(s.winsBy, s.games), games: s.games, byes: s.byes, credits: s.credits });
    }),
  );

describe("X-AM-8 the table's order is the engine's one order (RB7-L1)", () => {
  it("X-AM-8 RB7-L1 the engine order equals PR A's order on PR A's corpus", () => {
    // differential: today PR A's own comparator orders the table; the engine's `rankAmericano` serves the table and the draw after Task 6.
    let tables = 0;
    let rows = 0;
    let sharedPlaces = 0;
    let credited = 0;
    for (const settings of [AVERAGE, NONE]) {
      for (const table of fc.sample(tableArb, { numRuns: 1000, seed: 6 })) {
        const placed = americanoPlaces(table, settings);
        const want = prAOrder(table, settings);
        expect(placed.map((r) => [r.person_id, r.place, r.shared, r.pointsTenths])).toEqual(want.map((w) => [w.person_id, w.place, w.shared, w.totalTenths]));
        // The third oracle (the rulebook model): the same place for every player.
        const ref = new Map(
          referenceOrder(
            table.map((t) => ({ id: t.person_id, pointsWon: t.points, pointsConceded: t.points - t.diff, matchesWon: t.won, gamesPlayed: t.games, byes: t.byes + t.credits })),
            settings.byeCredit,
          ).map((p) => [p.id, p.place]),
        );
        for (const r of placed) expect(r.place, r.person_id).toBe(ref.get(r.person_id));
        tables++;
        rows += placed.length;
        sharedPlaces += placed.filter((r) => r.shared).length;
        credited += placed.filter((r) => r.creditTenths > 0).length;
      }
    }
    // Anti-vacuity (R25): the corpus's size, and that it held shared places and credited rows at all.
    expect(tables).toBe(2000);
    expect(rows).toBeGreaterThan(2000);
    expect(sharedPlaces, "shared places met").toBeGreaterThan(100);
    expect(credited, "credited rows met (average only)").toBeGreaterThan(100);
  });

  it("X-AM-8 RB7-L1 the tallying function orders through the same order (PR A's hand-worked RUNG 3, re-asserted with the engine's tenths)", () => {
    // RUNG 3 of americano-standings.test.ts: Hal 36 +6 won 2; Al, Bo 36 +6 won 1 (2=); Eve, Gus 33 0 (4=); Cy, Dee, Fay 30 −6 (6=).
    const roster: StandingsPerson[] = ["p1:Bo", "p2:Al", "p3:Dee", "p4:Cy", "p5:Eve", "p6:Fay", "p7:Gus", "p8:Hal"].map((s) => {
      const [person_id, name] = s.split(":") as [string, string];
      return { person_id, name, active: true, joined_at: "2026-12-01T09:00:00.000Z", left_at: null };
    });
    let n = 0;
    const court = (round: number, home: [string, string], away: [string, string], h: number, a: number) => ({
      id: `f${++n}`, round_no: round, created_at: `2026-12-01T10:0${round}:00.000Z`, status: "decided", expunged: false,
      home: { entrant_id: `h${n}`, persons: home, score: h }, away: { entrant_id: `a${n}`, persons: away, score: a },
      forfeit_by: null, absent: [], winner: h === a ? null : h > a ? ("home" as const) : ("away" as const),
    });
    const rows = americanoStandings(roster, [
      court(1, ["p1", "p2"], ["p3", "p4"], 21, 15), court(1, ["p8", "p7"], ["p5", "p6"], 21, 18),
      court(2, ["p1", "p3"], ["p2", "p4"], 15, 15), court(2, ["p8", "p5"], ["p7", "p6"], 15, 12),
    ], AVERAGE);
    expect(rows.map((r) => [r.name, r.place, r.shared, r.pointsTenths, r.creditTenths])).toEqual([
      ["Hal", 1, false, 360, 0], ["Al", 2, true, 360, 0], ["Bo", 2, true, 360, 0], ["Eve", 4, true, 330, 0], ["Gus", 4, true, 330, 0],
      ["Cy", 6, true, 300, 0], ["Dee", 6, true, 300, 0], ["Fay", 6, true, 300, 0],
    ]);
  });
});

describe("X-AM-8 RB7-L4a the credit is shown and ranked to one decimal (ruling 328)", () => {
  // 21 points over 4 games with 1 bye: credit 21/4 = 5.25 → ⌊(20·1·21 + 4) / 8⌋ = 53 tenths → total 263 (26.3; exact 26.25).
  // 23 points over 7 games with 1 bye: credit 23/7 = 3.2857… → ⌊(20·1·23 + 7) / 14⌋ = 33 tenths → total 263 (26.3; exact 26.2857…).
  const a = (diff: number) => tally("pa", "Ada", { points: 21, diff, won: 2, games: 4, byes: 1 });
  const b = (diff: number) => tally("pb", "Bea", { points: 23, diff, won: 2, games: 7, byes: 1 });

  it("X-AM-8 RB7-L4a 26.25 and 26.2857 share a place on the table", () => {
    // differential: an order by the exact fraction puts Bea (26.2857) above Ada (26.25) and shares nothing.
    const placed = americanoPlaces([b(0), a(0)], AVERAGE);
    expect(placed.map((r) => [r.name, r.place, r.shared, r.pointsTenths, r.creditTenths, r.total, r.credit])).toEqual([
      ["Ada", 1, true, 263, 53, 26.3, 5.3],
      ["Bea", 1, true, 263, 33, 26.3, 3.3],
    ]);
    // With Task 0's diffs (+6 against 0) the +6 row is first, whichever player holds it — the diff decides, never the exact credit.
    expect(americanoPlaces([a(0), b(6)], AVERAGE).map((r) => [r.name, r.place, r.shared])).toEqual([["Bea", 1, false], ["Ada", 2, false]]);
    expect(americanoPlaces([b(0), a(6)], AVERAGE).map((r) => [r.name, r.place, r.shared])).toEqual([["Ada", 1, false], ["Bea", 2, false]]);
  });

  it("RB7-L4 a shared place displays by name, never by playerId", () => {
    // Ids run against the names (Zed holds the smallest id): the engine lists a shared place by playerId, the table by name (L4).
    const rows = [tally("a1", "Zed", { points: 10, diff: 2, won: 1, games: 1 }), tally("z9", "Ann", { points: 10, diff: 2, won: 1, games: 1 }), tally("m5", "Kai", { points: 12, diff: 2, won: 1, games: 1 })];
    expect(americanoPlaces(rows, AVERAGE).map((r) => [r.name, r.place, r.shared])).toEqual([["Kai", 1, false], ["Ann", 2, true], ["Zed", 2, true]]);
  });

  it("RB7-L4 the table refuses a player listed twice (the engine's ranking does not: never pass it duplicate rows)", () => {
    const one = tally("p1", "Ann", { points: 1, diff: 0, won: 0, games: 1 });
    expect(() => americanoPlaces([one, { ...one, name: "Ann again" }], AVERAGE)).toThrow(/p1.*twice/);
  });

  it("RB7-E11 an empty table places nobody", () => {
    expect(americanoPlaces([], AVERAGE)).toEqual([]);
  });
});

describe("the draw's rows (RB7-B9, B10; americanoRowsOf)", () => {
  it("RB7-B10 RB7-B9 byes are seats withheld plus credited sit-outs; rotation adds the joiner baseline; no presence row reads baseline 0", () => {
    // Ann: 21 points, +6, 2 won, 3 games, 1 bye and 1 credit (a no-show partner) ⇒ byes 2; baseline 3 ⇒ rotation 5.
    // Bob: no presence row (a stage with no row reads {1, 0, null}) ⇒ rotation = byes = 1.
    const rows = [tally("a", "Ann", { points: 21, diff: 6, won: 2, games: 3, byes: 1, credits: 1 }), tally("b", "Bob", { points: 9, diff: -4, won: 0, games: 2, byes: 1 })];
    expect(americanoRowsOf(rows, new Map([["a", { sit_out_baseline: 3 }]]))).toEqual([
      { playerId: "a", pointsWon: 21, pointsConceded: 15, matchesWon: 2, gamesPlayed: 3, byes: 2, rotation: 5 },
      { playerId: "b", pointsWon: 9, pointsConceded: 13, matchesWon: 0, gamesPlayed: 2, byes: 1, rotation: 1 },
    ]);
    expect(americanoRowsOf([], new Map())).toEqual([]);
  });
});

describe("RB7-L6 a seed-split run is labelled while it is still a shared place", () => {
  const roster: StandingsPerson[] = ["a:Ann", "b:Bob", "c:Cat", "d:Dan", "e:Eve"].map((s) => {
    const [person_id, name] = s.split(":") as [string, string];
    return { person_id, name, active: true, joined_at: "2026-12-01T09:00:00.000Z", left_at: null };
  });
  // r1 (Eve sits): Ann, Bob 21–15 Cat, Dan. Ann = Bob (21, +6, 1) share place 1; Cat = Dan (15, −6) share 3; Eve 0 alone at 5.
  const r1 = [{
    id: "f1", round_no: 1, created_at: "2026-12-01T10:00:00.000Z", status: "decided", expunged: false,
    home: { entrant_id: "h1", persons: ["a", "b"], score: 21 }, away: { entrant_id: "a1", persons: ["c", "d"], score: 15 },
    forfeit_by: null, absent: [], winner: "home" as const,
  }];

  it("RB7-L6 the draw's split runs mark their players split; a run whose players no longer share a place marks nobody", () => {
    const split = (runs: string[][]) => americanoStandings(roster, r1, AVERAGE, runs).map((r) => [r.name, r.split]);
    expect(split([]), "empty first: no draw split anyone").toEqual([["Ann", false], ["Bob", false], ["Cat", false], ["Dan", false], ["Eve", false]]);
    expect(split([["c", "d"]])).toEqual([["Ann", false], ["Bob", false], ["Cat", true], ["Dan", true], ["Eve", false]]);
    // A stored run of players the table no longer ties (Ann 21 against Cat 15) is a stale draw's: no label. A run naming someone off the
    // roster labels nobody either.
    expect(split([["a", "c"], ["e", "zz"]]).filter(([, s]) => s)).toEqual([]);
  });
});
