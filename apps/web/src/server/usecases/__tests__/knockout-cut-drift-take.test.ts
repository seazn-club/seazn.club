// W4 knockout app PR B, Task 7 (X-PL-6): what an UNDECIDED knockout source proves for each take kind (`provenBy`,
// knockout-cut-drift.ts) — the take-reader sweep's arm for `firstLosses`. Pure, no DB.
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { provenBy } from "../knockout-cut-drift";

const line = (round_no: number, home: string, away: string, winner: string | null, is_final = false) => ({
  round_no,
  is_final,
  third_place: false,
  outcome: winner === null ? null : { kind: "win", winner, loser: winner === home ? away : home },
  home_entrant_id: home,
  away_entrant_id: away,
  ext_key: null,
  status: winner === null ? "scheduled" : "decided",
});
// an 8-draw, round 1 decided, one quarter-final line decided
const LINES = [line(1, "a", "b", "a"), line(1, "c", "d", "d"), line(1, "e", "f", "e"), line(1, "g", "h", "g"), line(2, "a", "d", "a"), line(2, "e", "g", null)];

describe("provenBy — what a decided result proves while the source is undecided, per take kind", () => {
  it("roundLosers proves that round's losers (the legacy plate) — the positive pair", () => {
    const read = provenBy(LINES, [{ kind: "roundLosers", round: 1 }], "knockout");
    expect([...(read?.proven ?? [])].sort()).toEqual(["b", "c", "f", "h"]);
  });

  it("X-PL-6 firstLosses proves nobody and says it cannot tell (null): a first loss depends on byes and forfeits across the draw", () => {
    let checked = 0;
    for (const take of [[{ kind: "firstLosses" }], [{ kind: "rankRange", from: 1, to: 4 }, { kind: "firstLosses" }], [{ kind: "firstLosses" }, { kind: "roundLosers", round: 1 }]]) {
      expect(provenBy(LINES, take, "knockout"), JSON.stringify(take)).toBeNull();
      checked++;
    }
    expect(provenBy(LINES, [], "knockout")?.proven.size, "empty take: nothing proven, but readable").toBe(0);
    expect(checked).toBe(3);
  });
});

// W6 app PR B Task 16 A1: a DOUBLE ELIMINATION's reading. EXPECTED values are the rulebook's, read by hand off the lines: places 1 and 2 are the
// two finalists (RB6-R3); the champion is the grand final's winner unless the reset is owed, in which case it is not yet known (X-DE-11, ruling
// 298: the reset is told by its stored form). `a` is the winners' champion (home of the grand final), `b` the losers' champion.
describe("provenBy — a double elimination (W6 A1)", () => {
  type Seats = { home: string | null; away: string | null };
  const row = (ext_key: string, status: string, seats: Seats, winner: string | null) => ({
    round_no: ext_key === "gf" ? 14 : 15,
    is_final: false,
    third_place: false,
    outcome: winner === null ? null : { kind: "win", winner, loser: winner === seats.home ? seats.away : seats.home },
    home_entrant_id: seats.home,
    away_entrant_id: seats.away,
    ext_key,
    status,
  });
  const both: Seats = { home: "a", away: "b" };
  const nobody: Seats = { home: null, away: null };
  // the lanes' own lines carry no weight in this reading; one is here so a reading that took the knockout's "the single-line round" would grab it
  const WB_FINAL = { ...line(2, "a", "c", "a"), ext_key: "wb-r1-i0" };
  const gf = (winner: string | null, seats: Seats = both) => row("gf", winner === null ? "scheduled" : "decided", seats, winner);
  const reset = {
    ifNeeded: row("gf-reset", "scheduled", nobody, null),
    owed: row("gf-reset", "scheduled", both, null),
    notOwed: row("gf-reset", "abandoned", nobody, null),
    playedBy: (w: string) => row("gf-reset", "decided", both, w),
    cancelled: row("gf-reset", "cancelled", both, null),
  };
  const CHAMPION = [{ kind: "rankRange", from: 1, to: 1 }];
  const proven = (lines: readonly ReturnType<typeof row>[], take: readonly { kind: string; from?: unknown; to?: unknown }[]) => {
    const read = provenBy([WB_FINAL, ...lines], take, "double_elim");
    return read === null ? null : [...read.proven].sort();
  };

  it("the champion (Top 1) is proven only when the title is settled - told by the reset's stored form, per row of the rulebook", () => {
    const table: [string, ReturnType<typeof row>[], string[] | null][] = [
      ["Single match, GF1 won by the winners' champion", [gf("a")], ["a"]],
      ["Single match, GF1 open", [gf(null)], []],
      ["reset ON, GF1 won by the winners' champion: the reset is not owed (a stored void line)", [gf("a"), reset.notOwed], ["a"]],
      ["reset ON, GF1 won by the LOSERS' champion: the reset is owed - nobody is the champion yet", [gf("b"), reset.owed], []],
      ["reset ON, GF1 not played: the reset is only 'if needed'", [gf(null), reset.ifNeeded], []],
      ["reset played, the winners' champion took it after losing GF1: the reset's winner, not GF1's", [gf("b"), reset.playedBy("a")], ["a"]],
      ["reset played, the losers' champion took it", [gf("b"), reset.playedBy("b")], ["b"]],
      ["a reset row whose stored shape is none of the four forms: cannot tell", [gf("a"), reset.cancelled], null],
    ];
    let checked = 0;
    for (const [what, lines, want] of table) {
      expect(proven(lines, CHAMPION), what).toEqual(want);
      checked++;
    }
    expect(checked, "anti-vacuity: every row of the table was read").toBe(8);
  });

  it("the KIND is what routes it: the same owed-reset lines read as a knockout's final would prove the losers' champion (the defect this parameter closes)", () => {
    const owed = [WB_FINAL, { ...gf("b"), is_final: true }, reset.owed];
    expect([...(provenBy(owed, CHAMPION, "knockout")?.proven ?? [])], "premise: the knockout reading takes GF1's winner as proven").toEqual(["b"]);
    expect([...(provenBy(owed, CHAMPION, "double_elim")?.proven ?? ["x"])], "a double elimination does not: the reset can still change the champion").toEqual([]);
  });

  it("the top two (Top 2) are the grand final's two seats, wherever the grand final stands (RB6-R3)", () => {
    const table: [string, ReturnType<typeof row>[], string[]][] = [
      ["GF1 seated, not played", [gf(null), reset.ifNeeded], ["a", "b"]],
      ["GF1 played, the reset owed", [gf("b"), reset.owed], ["a", "b"]],
      ["GF1 played, the reset not owed", [gf("a"), reset.notOwed], ["a", "b"]],
      ["reset played", [gf("b"), reset.playedBy("a")], ["a", "b"]],
      ["only the winners' champion is seated yet", [gf(null, { home: "a", away: null }), reset.ifNeeded], ["a"]],
      ["nobody is seated yet", [gf(null, nobody), reset.ifNeeded], []],
    ];
    let checked = 0;
    for (const [what, lines, want] of table) {
      expect(proven(lines, [{ kind: "rankRange", from: 1, to: 2 }]), what).toEqual(want);
      checked++;
    }
    expect(checked, "anti-vacuity: every row of the table was read").toBe(6);
  });

  it("every other take cannot be told from a double elimination's undecided lines (null: the slate stands until it is decided again)", () => {
    const lines = [gf("a"), reset.notOwed];
    let checked = 0;
    for (const take of [
      [{ kind: "rankRange", from: 1, to: 4 }],
      [{ kind: "rankRange", from: 2, to: 2 }],
      [{ kind: "rankRange", from: 1, to: 1 }, { kind: "rankRange", from: 3, to: 4 }],
      [{ kind: "roundLosers", round: 1 }],
      [{ kind: "firstLosses" }],
    ]) {
      expect(proven(lines, take), JSON.stringify(take)).toBeNull();
      checked++;
    }
    expect(proven([WB_FINAL], CHAMPION), "no grand final line: nothing to read").toBeNull();
    expect(checked, "anti-vacuity").toBe(5);
  });
});
