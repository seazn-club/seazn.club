// Schedule board, exact times (Task 5): where a match sits on a grid whose rows are 5, 10, 15 or 30 minutes. The numbers are the
// plan's worked examples (docs/superpowers/plans/2026-12-06-schedule-board-redesign.md, Task 5), worked by hand from "a row is
// `rowPx` tall and `rowMinutes` long" — never read back from the function under test.
import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROW_MINUTES,
  ROW_SIZES,
  ROW_STORAGE_KEY,
  cardBox,
  overlapLanes,
  readRowMinutes,
  dropRowIndex,
  rowIndexAt,
  snapToRow,
  type RowMinutes,
} from "../minute-layout";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY0 = Date.UTC(2027, 0, 9); // a wall clock in UTC: "09:20" is DAY0 + 9h20m
const at = (h: number, m = 0) => DAY0 + h * HOUR + m * MIN;

const GRID_FROM = at(9);
const GRID_TO = at(22);
const base = { gridFromMs: GRID_FROM, gridToMs: GRID_TO, rowPx: 48 };

describe("cardBox", () => {
  it("draws a 09:20 match of 30 minutes at the minute it starts, on a 15-minute row", () => {
    expect(cardBox({ ...base, startMs: at(9, 20), matchMinutes: 30, rowMinutes: 15 })).toEqual({ topPx: 64, heightPx: 96 });
  });

  it("draws the same match three times taller per minute on 5-minute rows", () => {
    expect(cardBox({ ...base, startMs: at(9, 20), matchMinutes: 30, rowMinutes: 5 })).toEqual({ topPx: 192, heightPx: 288 });
  });

  it("keeps an odd start inside its row: 09:07 for 10 minutes on a 30-minute row", () => {
    const box = cardBox({ ...base, startMs: at(9, 7), matchMinutes: 10, rowMinutes: 30 });
    expect(box!.topPx).toBeCloseTo(11.2, 6);
    expect(box!.heightPx).toBeCloseTo(16, 6);
  });

  it("cuts a card at the grid's edges, and draws nothing for a match wholly outside it", () => {
    // Starts 10 minutes before the grid and lasts 30: the 20 minutes inside the grid are drawn from the top.
    expect(cardBox({ ...base, startMs: at(8, 50), matchMinutes: 30, rowMinutes: 15 })).toEqual({ topPx: 0, heightPx: 64 });
    // Runs past the end: cut at gridTo (21:50 to 22:00 is 10 minutes).
    expect(cardBox({ ...base, startMs: at(21, 50), matchMinutes: 30, rowMinutes: 15 })!.heightPx).toBeCloseTo(32, 6);
    expect(cardBox({ ...base, startMs: at(22, 5), matchMinutes: 30, rowMinutes: 15 })).toBeNull();
    expect(cardBox({ ...base, startMs: at(7, 0), matchMinutes: 30, rowMinutes: 15 })).toBeNull();
  });

  it("draws the part of a late match that is before midnight and no more (grid 09:00 to 24:00)", () => {
    const box = cardBox({ ...base, gridToMs: at(24), startMs: at(23, 50), matchMinutes: 20, rowMinutes: 15 });
    expect(box!.heightPx).toBeCloseTo(32, 6); // the 10 minutes before midnight
  });
});

describe("snapToRow", () => {
  it("is the row line at or before the minute", () => {
    expect(snapToRow(at(9, 22), GRID_FROM, 5)).toBe(at(9, 20));
    expect(snapToRow(at(9, 22), GRID_FROM, 15)).toBe(at(9, 15));
    expect(snapToRow(at(9, 22), GRID_FROM, 30)).toBe(at(9));
    expect(snapToRow(at(9, 15), GRID_FROM, 15)).toBe(at(9, 15)); // already on a line
    expect(snapToRow(at(8, 50), GRID_FROM, 15)).toBe(at(8, 45)); // before the grid: still the line below it
  });
});

describe("rowIndexAt", () => {
  it("names the row under the pointer, and never one off the grid", () => {
    expect(rowIndexAt(0, 36, 8)).toBe(0);
    expect(rowIndexAt(35, 36, 8)).toBe(0);
    expect(rowIndexAt(36, 36, 8)).toBe(1);
    expect(rowIndexAt(-5, 36, 8)).toBe(0);
    expect(rowIndexAt(9999, 36, 8)).toBe(7);
    expect(rowIndexAt(10, 36, 0)).toBe(-1);
  });
});

describe("readRowMinutes", () => {
  it("reads a saved row size, and gives 15 for anything else", () => {
    expect(readRowMinutes("5")).toBe(5);
    expect(readRowMinutes("30")).toBe(30);
    for (const raw of [null, "", "7", "abc", "15.5"]) expect(readRowMinutes(raw), String(raw)).toBe(15);
    expect(DEFAULT_ROW_MINUTES).toBe(15);
    expect(ROW_SIZES).toEqual([5, 10, 15, 30]);
    expect(ROW_STORAGE_KEY).toBe("seazn.board.rowMinutes");
  });
});

describe("every minute of one day, at every row size", () => {
  it("snaps to a line at or before the minute and rises with the minute", () => {
    let checked = 0;
    for (const rowMinutes of ROW_SIZES as readonly RowMinutes[]) {
      let lastTop = -1;
      for (let m = 0; m < 1440; m++) {
        const ms = DAY0 + m * MIN;
        const snapped = snapToRow(ms, DAY0, rowMinutes);
        expect(snapped <= ms && ms < snapped + rowMinutes * MIN, `${rowMinutes}-minute rows, minute ${m}`).toBe(true);
        expect(snapped % (rowMinutes * MIN), "a row line").toBe(DAY0 % (rowMinutes * MIN));
        const box = cardBox({ startMs: ms, matchMinutes: 1, gridFromMs: DAY0, gridToMs: DAY0 + 1441 * MIN, rowMinutes, rowPx: 48 });
        expect(box!.topPx).toBeGreaterThan(lastTop);
        lastTop = box!.topPx;
        checked++;
      }
    }
    expect(checked).toBe(1440 * ROW_SIZES.length); // 5760: a sweep that checked nothing would pass above
  });
});

describe("overlapLanes", () => {
  const item = (id: string, from: number, to: number) => ({ id, startMs: at(9, from), endMs: at(9, to) });

  it("puts two matches that overlap on one court side by side, and a third that does not overlap alone", () => {
    const lanes = overlapLanes([item("a", 0, 30), item("b", 20, 50), item("c", 60, 90)]);
    expect(lanes.get("a")).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.get("b")).toEqual({ lane: 1, lanes: 2 });
    expect(lanes.get("c")).toEqual({ lane: 0, lanes: 1 }); // starts after both end: full width
    expect(lanes.size).toBe(3);
  });

  it("gives matches that only touch (one ends as the next starts) a full row each", () => {
    const lanes = overlapLanes([item("a", 0, 30), item("b", 30, 60)]);
    expect(lanes.get("a")).toEqual({ lane: 0, lanes: 1 });
    expect(lanes.get("b")).toEqual({ lane: 0, lanes: 1 });
  });

  it("shares the width of a whole overlap group, and reuses a lane that has become free", () => {
    // a 0-60 and b 10-20 overlap; c 25-40 overlaps a only, so it takes b's freed lane: two lanes, not three.
    const lanes = overlapLanes([item("a", 0, 60), item("b", 10, 20), item("c", 25, 40)]);
    expect(lanes.get("a")).toEqual({ lane: 0, lanes: 2 });
    expect(lanes.get("b")).toEqual({ lane: 1, lanes: 2 });
    expect(lanes.get("c")).toEqual({ lane: 1, lanes: 2 });
  });

  it("is empty for no matches", () => {
    expect(overlapLanes([]).size).toBe(0);
  });
});

describe("dropRowIndex", () => {
  it("names the row the card's top lands in, not the row under the pointer", () => {
    // Column top at 100px, 36px rows. The pointer is at y=244 (144px down, row 4), but the card was held 72px below its own top, so its top
    // is at 72px down: row 2.
    expect(dropRowIndex(244, 72, 100, 36, 20)).toBe(2);
    // No grab offset (a tray card, or a missing value): the row under the pointer, as before.
    expect(dropRowIndex(244, Number(""), 100, 36, 20)).toBe(4);
    expect(dropRowIndex(244, Number.NaN, 100, 36, 20)).toBe(4);
  });
});
