// The compact day-over table's pure half (hall TV court screens, Task 6b part C): the stored rows -> the lines a hall screen draws.
// The cells are the engine's own (`pointsText`, `rankText`, `LEVEL_RANK`), so each expected value here is the engine's declared text
// for the number, never this module's output fed back in. The DB half (which stage, which pool, the mask, the publish gate) is
// `court-view.test.ts`.
import { describe, expect, it } from "vitest";
import { LEVEL_RANK, PLAIN_LAYOUT, rankText } from "@seazn/engine/competition";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { FIELD_ENTRANT_STATUSES } from "@/lib/entrant-field";
import { STANDINGS_ROWS, standingLinesOf, TV_TABLE_KINDS, withoutDeparted, type SnapshotRow } from "../standings";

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

describe("the table kinds a court shows", () => {
  it("a league, a group's pool and a Swiss have a table; a knockout, an americano and anything unknown have none", () => {
    expect([...TV_TABLE_KINDS].sort()).toEqual(["group", "league", "swiss"]);
    for (const kind of ["knockout", "double_elim", "americano", "ladder", ""]) expect(TV_TABLE_KINDS.has(kind), kind).toBe(false);
  });
});
