import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { LIST_PAGE_SIZE, nextPageSize, visibleRows } from "../visible-rows";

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

// Owner decision 2026-12-16: a long list shows 20 rows first and each "Show more" adds 20; the button names the real number.
describe("the page size of a long list", () => {
  it("21 rows draw 20 and the button says \"Show 1 more\"; 20 rows or fewer are the whole list with nothing to press", () => {
    const rows = Array.from({ length: 21 }, (_, i) => ({ id: i + 1, name: `Player ${i + 1}` }));
    expect(LIST_PAGE_SIZE, "the owner's figure").toBe(20);
    const first = visibleRows(rows, { query: "", nameOf, limit: LIST_PAGE_SIZE });
    expect(first.rows).toHaveLength(20);
    expect(first.total).toBe(21);
    expect(nextPageSize(first.total, first.rows.length)).toBe(1);
    expect(t(en as Dict, "paging.list.more", { count: nextPageSize(first.total, first.rows.length) })).toBe("Show 1 more");
    // 46 matches: 20 shown, a press adds 20 (the button says 20), the last press says 6.
    expect(nextPageSize(46, 20)).toBe(20);
    expect(nextPageSize(46, 40)).toBe(6);
    // Everything drawn: nothing to press.
    expect(nextPageSize(21, 21)).toBe(0);
    const whole = visibleRows(rows.slice(0, 20), { query: "", nameOf, limit: LIST_PAGE_SIZE });
    expect(whole.rows).toHaveLength(20);
    expect(nextPageSize(whole.total, whole.rows.length)).toBe(0);
  });
});
