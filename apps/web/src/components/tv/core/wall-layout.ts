// The court wall's arithmetic (hall TV court screens, Task 8; spec §5.4, owner ruling 2026-12-06): how many courts a screen holds and how
// they are laid out. PURE, no React and no clock, so the rule is one table the wall's stage, its clock and its tests all read.
//
//  - A screen holds at most NINE courts (3 by 3). More are paged, in groups of nine, in the order the read model gave; no court is hidden
//    and none is on two pages.
//  - `N` courts of 1 to 9 are `ceil(sqrt(N))` columns (1, then 2 for 2 to 4, then 3 for 5 to 9) and as many rows as that takes.
//  - A wall of more than nine is 3 by 3 on EVERY page, the last included: a last page that is not full keeps the same tracks (the cell does
//    not grow to fill the screen), and the rest of its grid is empty.

/** The most courts one screen shows (the ruling): a 3 by 3 grid. */
export const WALL_MAX_CELLS = 9;
/** How long a page stays up before the next one turns in (the ruling). */
export const WALL_PAGE_MS = 15_000;

export interface WallGrid {
  cols: number;
  rows: number;
  /** How many pages the wall turns through: 0 for a wall with no court. */
  pages: number;
}

/** The grid of a wall of `courtCount` courts. A wall with none is one empty cell and no page. */
export function wallGridOf(courtCount: number): WallGrid {
  if (courtCount <= 0) return { cols: 1, rows: 1, pages: 0 };
  if (courtCount > WALL_MAX_CELLS) return { cols: 3, rows: 3, pages: Math.ceil(courtCount / WALL_MAX_CELLS) };
  const cols = Math.ceil(Math.sqrt(courtCount));
  return { cols, rows: Math.ceil(courtCount / cols), pages: 1 };
}

/** The courts split into the pages the wall turns through: nine to a page, in order, every court on exactly one. */
export function wallPagesOf<T>(courts: readonly T[]): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < courts.length; i += WALL_MAX_CELLS) pages.push(courts.slice(i, i + WALL_MAX_CELLS));
  return pages;
}
