// The compact day-over table's pure half (hall TV court screens, Task 6b part C): the stored rows -> the lines a hall screen draws.
// The cells are the engine's own (`pointsText`, `rankText`, `LEVEL_RANK`), so each expected value here is the engine's declared text
// for the number, never this module's output fed back in. The DB half (which stage, which pool, the mask, the publish gate) is
// `court-view.test.ts`.
import { describe, expect, it } from "vitest";
import { LEVEL_RANK, PLAIN_LAYOUT, rankText } from "@seazn/engine/competition";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { FIELD_ENTRANT_STATUSES } from "@/lib/entrant-field";
import { competingPlaces, STANDINGS_ROWS, standingLinesOf, TV_TABLE_KINDS, withoutDeparted, type SnapshotRow } from "../standings";

const row = (entrantId: string, over: Partial<SnapshotRow> = {}): SnapshotRow => ({ entrantId, played: 7, won: 0, drawn: 0, lost: 0, points: 0, ...over });
const names = (ids: string[]) => new Map(ids.map((id) => [id, `Name ${id}`]));

describe("standingLinesOf: the stored table as the lines a hall screen draws", () => {
  it("best first by the engine's own rank, whatever order the table was stored in (the order is the rank's, not the storage's)", () => {
    const stored = [row("c", { rank: 3, points: 4 }), row("a", { rank: 1, points: 9 }), row("b", { rank: 2, points: 7 })];
    const lines = standingLinesOf(stored, names(["a", "b", "c"]), PLAIN_LAYOUT);
    expect(lines.map((l) => l.name)).toEqual(["Name a", "Name b", "Name c"]);
    expect(lines.map((l) => l.rank)).toEqual(["1", "2", "3"]);
    expect(lines.map((l) => l.points)).toEqual(["9", "7", "4"]);
    expect(lines.map((l) => l.played), "the played cell is the count itself").toEqual(["7", "7", "7"]);
    expect(lines.length, "anti-vacuity: three lines checked").toBe(3);
  });

  it("level ranks keep their stored order and print the engine's own rank (1, 1, 3), nobody dropped or merged", () => {
    const stored = [row("a", { rank: 1 }), row("b", { rank: 1 }), row("c", { rank: 3 }), row("d", { rank: 3 })];
    const lines = standingLinesOf(stored, names(["a", "b", "c", "d"]), PLAIN_LAYOUT);
    expect(lines.map((l) => l.name)).toEqual(["Name a", "Name b", "Name c", "Name d"]);
    expect(lines.map((l) => l.rank)).toEqual(["1", "1", "3", "3"]);
  });

  it("a table with no counted match is LEVEL: no places (the engine's en dash), the stored order, no guessed leader", () => {
    const stored = [row("z", { level: true, played: 0 }), row("y", { level: true, played: 0 }), row("x", { level: true, played: 0 })];
    const lines = standingLinesOf(stored, names(["x", "y", "z"]), PLAIN_LAYOUT);
    expect(lines.map((l) => l.rank)).toEqual([LEVEL_RANK, LEVEL_RANK, LEVEL_RANK]);
    expect(lines.map((l) => l.name)).toEqual(["Name z", "Name y", "Name x"]);
    expect(LEVEL_RANK, "premise: the engine's level mark is a dash, not a place").not.toMatch(/\d/);
  });

  it("a row the ranking pass left no place for follows the ranked ones and prints NO place: the engine's own empty text, never an invented one", () => {
    const lines = standingLinesOf([row("a"), row("b", { rank: 1 })], names(["a", "b"]), PLAIN_LAYOUT);
    expect(lines.map((l) => l.name)).toEqual(["Name b", "Name a"]);
    expect(lines.map((l) => l.rank)).toEqual(["1", rankText({}, false)]);
    expect(rankText({}, false), "premise: the engine's text for no place is empty (its declaration)").toBe("");
    // Several without a place: none gets a number of this module's making.
    const none = standingLinesOf([row("a"), row("b"), row("c")], names(["a", "b", "c"]), PLAIN_LAYOUT);
    expect(none.map((l) => l.rank)).toEqual(["", "", ""]);
    expect(none.map((l) => l.name), "stored order kept").toEqual(["Name a", "Name b", "Name c"]);
  });

  it("at most `limit` lines (eight by default), the top of the table by rank: ten rows draw the best eight", () => {
    const ids = Array.from({ length: 10 }, (_, i) => `e${i + 1}`);
    const stored = ids.map((id, i) => row(id, { rank: i + 1, points: 30 - i }));
    const lines = standingLinesOf([...stored].reverse(), names(ids), PLAIN_LAYOUT);
    expect(STANDINGS_ROWS, "the declared cut").toBe(8);
    expect(lines.map((l) => l.name)).toEqual(ids.slice(0, 8).map((id) => `Name ${id}`));
    expect(standingLinesOf(stored, names(ids), PLAIN_LAYOUT, 3).length, "an explicit limit cuts there").toBe(3);
    expect(standingLinesOf(stored, names(ids), PLAIN_LAYOUT, 0), "a zero limit draws nothing, never everything").toEqual([]);
    expect(standingLinesOf([], names([]), PLAIN_LAYOUT), "no rows, no lines").toEqual([]);
    expect(standingLinesOf([row("only", { rank: 1 })], names(["only"]), PLAIN_LAYOUT).length, "one row, one line").toBe(1);
  });

  it("an entrant nobody named reads as a dash, never as its id", () => {
    const [line] = standingLinesOf([row("e-17", { rank: 1 })], new Map(), PLAIN_LAYOUT);
    expect(line!.name).toBe("—");
    expect(line!.name).not.toContain("e-17");
  });

  it("a half-point table (chess) prints its points in halves, as the public table does: 3 stored half-points read 1½, never 3", () => {
    const layout = { ...PLAIN_LAYOUT, unit: "half" as const };
    const lines = standingLinesOf([row("a", { rank: 1, points: 3 }), row("b", { rank: 2, points: 4 })], names(["a", "b"]), layout);
    expect(lines.map((l) => l.points)).toEqual(["1½", "2"]);
    expect(standingLinesOf([row("a", { rank: 1, points: 3 })], names(["a"]), PLAIN_LAYOUT)[0]!.points, "the whole-point table prints the stored number").toBe("3");
  });
});

describe("withoutDeparted: who is on a leader board", () => {
  it("leaves out every departed status the table's one vocabulary names, keeps the field, and keeps an entrant nobody has a status for", () => {
    const departed = [...DEPARTED_STATUS_KEYS];
    const competing = [...FIELD_ENTRANT_STATUSES];
    const rows = [...departed, ...competing].map((status, i) => ({ ...row(`e${i}`, { rank: i + 1 }), status }));
    const statusOf = new Map(rows.map((r) => [r.entrantId, r.status]));
    const kept = withoutDeparted([...rows, row("unknown", { rank: 99 })], statusOf);
    expect(kept.map((r) => r.entrantId)).toEqual([...competing.map((_, i) => `e${departed.length + i}`), "unknown"]);
    expect(departed.length, "anti-vacuity: both departed statuses were in the input").toBe(2);
    expect(competing.length, "anti-vacuity: the field statuses were in the input").toBeGreaterThan(0);
    for (const gone of departed) expect(kept.some((r) => (r as { status?: string }).status === gone), gone).toBe(false);
  });

  it("nobody departed leaves the table as it was, and an empty table stays empty", () => {
    const rows = [row("a", { rank: 1 }), row("b", { rank: 2 })];
    expect(withoutDeparted(rows, new Map([["a", "registered"], ["b", "confirmed"]]))).toEqual(rows);
    expect(withoutDeparted([], new Map())).toEqual([]);
  });
});

// ── places among those competing ─────────────────────────────────────────────────────────────────────────────────────────────────
// A leader board of who is competing, read from across a hall: a withdrawn second place must not leave a hole (1, 3, 4) that looks like a
// rendering bug. The oracle below is a DIFFERENT computation from the one under test: it walks the competing rows in stored order and
// gives each the place its position earns, a row tied with the one before keeping that row's place (standard competition ranking,
// "1224"), where the code subtracts the departed rows strictly ahead from the stored place.
const placesByWalking = (stored: { entrantId: string; rank?: number }[], departed: Set<string>): Map<string, number | undefined> => {
  const competing = stored.filter((r) => !departed.has(r.entrantId));
  const ranked = competing.filter((r) => r.rank !== undefined).sort((a, b) => a.rank! - b.rank!);
  const out = new Map<string, number | undefined>(competing.filter((r) => r.rank === undefined).map((r) => [r.entrantId, undefined]));
  let prev: { stored: number; place: number } | null = null;
  for (const [i, r] of ranked.entries()) {
    const place: number = prev !== null && prev.stored === r.rank ? prev.place : i + 1;
    out.set(r.entrantId, place);
    prev = { stored: r.rank!, place };
  }
  return out;
};
const statusMap = (departed: Set<string>, ids: string[]) => new Map(ids.map((id) => [id, departed.has(id) ? DEPARTED_STATUS_KEYS[0]! : "confirmed"]));

describe("competingPlaces: the places of those competing, with the departed taken out of the count", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => `e${i + 1}`);

  it("a departed second place leaves no hole: 1, 3, 4, 5 read 1, 2, 3, 4 (worked by hand, then by the oracle)", () => {
    const stored = ids(5).map((id, i) => row(id, { rank: i + 1 }));
    const kept = competingPlaces(stored, statusMap(new Set(["e2"]), ids(5)));
    expect(kept.map((r) => [r.entrantId, r.rank])).toEqual([["e1", 1], ["e3", 2], ["e4", 3], ["e5", 4]]);
  });

  it("a departed LEADER makes the next place first; a departed LAST place moves nobody", () => {
    const stored = ids(4).map((id, i) => row(id, { rank: i + 1 }));
    expect(competingPlaces(stored, statusMap(new Set(["e1"]), ids(4))).map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(competingPlaces(stored, statusMap(new Set(["e4"]), ids(4))).map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(competingPlaces(stored, statusMap(new Set(["e1", "e2", "e3"]), ids(4))).map((r) => [r.entrantId, r.rank]), "three of four gone: the last is first").toEqual([["e4", 1]]);
  });

  it("ties stay ties and nothing is invented: 1, 2, 2, 4 with the leader gone is 1, 1, 3; with ONE of the tied pair gone it is 1, 2, 3", () => {
    const stored = [row("a", { rank: 1 }), row("b", { rank: 2 }), row("c", { rank: 2 }), row("d", { rank: 4 })];
    const leaderGone = competingPlaces(stored, statusMap(new Set(["a"]), ["a", "b", "c", "d"]));
    expect(leaderGone.map((r) => [r.entrantId, r.rank])).toEqual([["b", 1], ["c", 1], ["d", 3]]);
    const oneOfTheTied = competingPlaces(stored, statusMap(new Set(["b"]), ["a", "b", "c", "d"]));
    expect(oneOfTheTied.map((r) => [r.entrantId, r.rank]), "the departed tied row is not AHEAD of its partner: the partner keeps 2").toEqual([["a", 1], ["c", 2], ["d", 3]]);
  });

  it("a row the ranking pass left no place for stays without one, and a departed row without a place moves nobody", () => {
    const stored = [row("a", { rank: 1 }), row("x"), row("b", { rank: 2 }), row("y")];
    const out = competingPlaces(stored, statusMap(new Set(["a", "x"]), ["a", "x", "b", "y"]));
    expect(out.map((r) => [r.entrantId, r.rank])).toEqual([["b", 1], ["y", undefined]]);
    const withoutAPlace = competingPlaces([row("a", { rank: 1 }), row("x"), row("b", { rank: 2 })], statusMap(new Set(["x"]), ["a", "x", "b"]));
    expect(withoutAPlace.map((r) => r.rank), "the departed row had no place, so it was ahead of nobody").toEqual([1, 2]);
  });

  it("does not touch the rows it was given (a table read once is read again) and keeps every other field", () => {
    const stored = ids(3).map((id, i) => row(id, { rank: i + 1, points: 9 - i, played: 4 }));
    const frozen = JSON.stringify(stored);
    const out = competingPlaces(stored, statusMap(new Set(["e1"]), ids(3)));
    expect(JSON.stringify(stored), "the input is as it was").toBe(frozen);
    expect(out.map((r) => [r.points, r.played])).toEqual([[8, 4], [7, 4]]);
  });

  it("nobody departed leaves every place as stored; an empty table stays empty; everyone departed is no rows", () => {
    const stored = ids(3).map((id, i) => row(id, { rank: i + 1 }));
    expect(competingPlaces(stored, statusMap(new Set(), ids(3)))).toEqual(stored);
    expect(competingPlaces([], new Map())).toEqual([]);
    expect(competingPlaces(stored, statusMap(new Set(ids(3)), ids(3)))).toEqual([]);
  });

  it("an entrant nobody has a status for stays on the board with its place (it is not known to have left)", () => {
    const stored = ids(3).map((id, i) => row(id, { rank: i + 1 }));
    expect(competingPlaces(stored, new Map([["e1", DEPARTED_STATUS_KEYS[0]!]])).map((r) => [r.entrantId, r.rank])).toEqual([["e2", 1], ["e3", 2]]);
  });

  it("a counted sweep over every departed subset of tables of 1 to 6 rows, distinct places and a tied-pair table, equals the walking oracle", () => {
    let tables = 0;
    let cases = 0;
    const tieShapes: number[][] = [[1, 2, 3, 4, 5, 6], [1, 2, 2, 4, 5, 6], [1, 1, 3, 4, 4, 6], [1, 1, 1, 4, 5, 6], [1, 2, 3, 3, 3, 6]];
    for (let n = 1; n <= 6; n++) {
      for (const shape of tieShapes) {
        tables++;
        const entrants = ids(n);
        const stored = entrants.map((id, i) => row(id, { rank: shape[i]! }));
        for (let mask = 0; mask < 1 << n; mask++) {
          const departed = new Set(entrants.filter((_, i) => (mask >> i) & 1));
          const got = competingPlaces(stored, statusMap(departed, entrants));
          const want = placesByWalking(stored, departed);
          expect(new Map(got.map((r) => [r.entrantId, r.rank])), `n=${n} shape=${shape.join("")} departed=${[...departed].join(",")}`).toEqual(want);
          expect(got.length, "everyone not departed, in stored order").toBe(n - departed.size);
          cases++;
        }
      }
    }
    expect(tables, "anti-vacuity: 6 sizes x 5 shapes").toBe(30);
    expect(cases, "anti-vacuity: every subset of every table was checked").toBe(5 * (2 + 4 + 8 + 16 + 32 + 64));
  });

  it("feeds the printed places: the lines of the competing table read 1, 2, 3 after a second place leaves, from the engine's own text", () => {
    const stored = ids(4).map((id, i) => row(id, { rank: i + 1, points: 12 - i }));
    const lines = standingLinesOf(competingPlaces(stored, statusMap(new Set(["e2"]), ids(4))), names(ids(4)), PLAIN_LAYOUT);
    expect(lines.map((l) => l.rank)).toEqual([1, 2, 3].map((n) => rankText({ rank: n }, false)));
    expect(lines.map((l) => l.name)).toEqual(["Name e1", "Name e3", "Name e4"]);
    // A level table keeps the engine's dash whatever the departed did to the numbers.
    const level = ids(3).map((id) => row(id, { level: true, played: 0, rank: 1 }));
    expect(standingLinesOf(competingPlaces(level, statusMap(new Set(["e1"]), ids(3))), names(ids(3)), PLAIN_LAYOUT).map((l) => l.rank)).toEqual([LEVEL_RANK, LEVEL_RANK]);
  });
});

describe("the table kinds a court shows", () => {
  it("a league, a group's pool and a Swiss have a table; a knockout, an americano and anything unknown have none", () => {
    expect([...TV_TABLE_KINDS].sort()).toEqual(["group", "league", "swiss"]);
    for (const kind of ["knockout", "double_elim", "americano", "ladder", ""]) expect(TV_TABLE_KINDS.has(kind), kind).toBe(false);
  });
});

describe("standingLinesOf: a tie the lots settled (owner's decision of 2026-12-16)", () => {
  const ids = ["x", "y", "z"];
  const lots = () => ids.map((id, i) => row(id, { rank: i + 1, points: 1, tieUnbroken: true, tieBreak: { key: "lots", with: ids.filter((o) => o !== id) } }));
  it("reads =1 on the screen while the stage is played and 1, 2, 3 once it is complete", () => {
    expect(standingLinesOf(lots(), names(ids), PLAIN_LAYOUT).map((l) => l.rank)).toEqual(["=1", "=1", "=1"]);
    expect(standingLinesOf(lots(), names(ids), PLAIN_LAYOUT, STANDINGS_ROWS, true).map((l) => l.rank)).toEqual(["1", "2", "3"]);
  });
});
