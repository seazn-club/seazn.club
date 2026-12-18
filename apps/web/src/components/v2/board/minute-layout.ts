// Schedule board, exact times (Task 5): the grid's geometry, in one pure place. A row is `rowMinutes` long and `rowPx` tall, and a match
// is drawn from the minute it really starts for the minutes it really lasts, so a 09:07 start sits 7 minutes into its row rather than
// being rounded onto a line. No React, no zone: every argument is an instant (epoch ms) or a number, so it can be tested by arithmetic.
// The zone enters only where the caller builds `gridFromMs` / `gridToMs` (the zoned helpers in `lib/schedule-board`).
//
// This is the DRAWING step, not the solver's. The solver's own lattice (`gridStepMinutes`, the engine's `gcd(match, gap)`) is a different
// thing and is not read here.

/** The row sizes an organiser can pick, in minutes. */
export const ROW_SIZES = [5, 10, 15, 30] as const;
export type RowMinutes = (typeof ROW_SIZES)[number];
export const DEFAULT_ROW_MINUTES: RowMinutes = 15;
/** Where the choice is remembered on this device. */
export const ROW_STORAGE_KEY = "seazn.board.rowMinutes";

const MIN = 60_000;

/** A saved row size, or 15 for anything that is not one of the four (nothing saved, an old or hand-edited value). */
export function readRowMinutes(raw: string | null): RowMinutes {
  return ROW_SIZES.find((r) => String(r) === raw) ?? DEFAULT_ROW_MINUTES;
}

/**
 * How tall one row is, in px. Finer rows are shorter but never under the 24px WCAG 2.5.8 target floor once the row's own border is taken off (a row is a real
 * place target once a match is picked), and a coarser row is taller so a 30-minute match still has room for its two lines.
 */
export function rowPxFor(rowMinutes: RowMinutes): number {
  return { 5: 26, 10: 28, 15: 36, 30: 48 }[rowMinutes];
}

export interface CardBoxInput {
  startMs: number;
  /** This match's own length: a later task passes the stage's, so it is an argument and never read from one board-wide constant here. */
  matchMinutes: number;
  gridFromMs: number;
  gridToMs: number;
  rowMinutes: RowMinutes;
  rowPx: number;
}

/**
 * Where a match is drawn inside a court column: its top and height in px from the column's top. Cut to the grid where it crosses an
 * edge (the part of a 23:50 match after midnight is not drawn on this day), `null` when none of it is inside the grid.
 */
export function cardBox(i: CardBoxInput): { topPx: number; heightPx: number } | null {
  const end = i.startMs + i.matchMinutes * MIN;
  const from = Math.max(i.startMs, i.gridFromMs);
  const to = Math.min(end, i.gridToMs);
  // `!(to > from)` also answers null for a NaN anywhere, so a bad number draws nothing here and is caught by the caller's count.
  if (!(to > from)) return null;
  // Whole minutes first, then one multiply and one divide: 7 minutes of 30-minute rows at 48px is exactly 11.2, not 11.200000000000001.
  return {
    topPx: (((from - i.gridFromMs) / MIN) * i.rowPx) / i.rowMinutes,
    heightPx: (((to - from) / MIN) * i.rowPx) / i.rowMinutes,
  };
}

/** The row line at or before `ms` (a line is `gridFromMs` plus a whole number of rows; a minute before the grid snaps to the line below). */
export function snapToRow(ms: number, gridFromMs: number, rowMinutes: RowMinutes): number {
  const step = rowMinutes * MIN;
  return gridFromMs + Math.floor((ms - gridFromMs) / step) * step;
}

/** Which row a pointer is over, from its distance below the column's top. Always a real row (clamped to the first and last), so a drop
 *  on the edge of the column never proposes a time that is not on the grid. -1 for a grid with no rows. */
export function rowIndexAt(offsetPx: number, rowPx: number, rowCount: number): number {
  if (rowCount <= 0 || !(rowPx > 0)) return -1;
  return Math.min(rowCount - 1, Math.max(0, Math.floor(offsetPx / rowPx)));
}

export interface LaneItem {
  id: string;
  startMs: number;
  endMs: number;
}

/**
 * Side-by-side lanes for matches that overlap on one court: every match in a connected overlap group shares the group's width, so none
 * hides another. A match that only touches the previous one (ends as the next starts) is not an overlap and keeps the full width.
 * `lanes` is the group's widest moment, so a lane freed by a short match is reused instead of narrowing everything.
 */
export function overlapLanes(items: readonly LaneItem[]): Map<string, { lane: number; lanes: number }> {
  const out = new Map<string, { lane: number; lanes: number }>();
  const sorted = [...items].sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id));
  let group: { id: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;
  const flush = () => {
    for (const g of group) out.set(g.id, { lane: g.lane, lanes: laneEnds.length });
    group = [];
    laneEnds = [];
    groupEnd = -Infinity;
  };
  for (const it of sorted) {
    if (it.startMs >= groupEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= it.startMs);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = it.endMs;
    groupEnd = Math.max(groupEnd, it.endMs);
    group.push({ id: it.id, lane });
  }
  flush();
  return out;
}

/** The row a dropped card's TOP lands in: the pointer's y, minus where on the card it was grabbed (`grabPx`, 0 when unknown or not a
 *  finite number), measured from the column's top. -1 when there are no rows. */
export function dropRowIndex(pointerY: number, grabPx: number, columnTop: number, rowPx: number, rowCount: number): number {
  return rowIndexAt(pointerY - (Number.isFinite(grabPx) ? grabPx : 0) - columnTop, rowPx, rowCount);
}
