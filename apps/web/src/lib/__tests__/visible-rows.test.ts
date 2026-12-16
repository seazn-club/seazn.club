import { describe, expect, it } from "vitest";
import { visibleRows } from "../visible-rows";

// 200 invented players, "Player 001" to "Player 200"; one with an accent so the matcher's accent blindness is read too.
const ROWS = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: i === 179 ? "Zoë Quentin 180" : `Player ${String(i + 1).padStart(3, "0")}` }));
const nameOf = (r: { name: string }) => r.name;

describe("visibleRows", () => {
  it("an empty search gives the first page of the whole list", () => {
    const got = visibleRows(ROWS, { query: "", nameOf, limit: 50 });
    expect(got.total).toBe(200);
    expect(got.rows).toHaveLength(50);
    expect(got.rows[0]!.id).toBe(1);
    expect(got.rows[49]!.id).toBe(50);
  });

  it("a search reaches a row below the page, before the limit is applied (row 180 of 200)", () => {
    const got = visibleRows(ROWS, { query: "zoe quentin", nameOf, limit: 50 });
    expect(got.total).toBe(1);
    expect(got.rows.map((r) => r.id)).toEqual([180]);
  });

  it("a search that matches many keeps their order and pages them: total counts every match, rows only the limit", () => {
    const got = visibleRows(ROWS, { query: "player 1", nameOf, limit: 5 });
    // "Player 1xx": ids 100 to 199, minus the accented 180 row - 99 rows, in list order.
    expect(got.total).toBe(99);
    expect(got.rows.map((r) => r.id)).toEqual([100, 101, 102, 103, 104]);
  });

  it("a search that matches nobody is empty, and says total 0", () => {
    expect(visibleRows(ROWS, { query: "nobody here", nameOf, limit: 50 })).toEqual({ rows: [], total: 0 });
  });
});
