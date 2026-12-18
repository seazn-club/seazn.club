// A long list's search and "Show more", as one pure rule (Task 22, #278 #279): the rows to draw and how many there are to find.
// The query is applied BEFORE the limit, so a name low in a list of 200 is found even though its row is not on the first page;
// the rows keep the order they were given (a standings table is in place order, not name order). Pure and client-safe.
import { foldName } from "@/lib/team-suggestions";

/** The page size of every long list (owner, 2026-12-16): above this many rows a list gets a search box and "Show more"; it draws this many
 *  rows first and each press adds this many. It depends on the row count only, never on the plan. The one place the figure lives. */
export const LIST_PAGE_SIZE = 20;

/** How many rows the next "Show more" press adds: a page, or what is left of the list (the button names this number); 0 once all are drawn. */
export const nextPageSize = (total: number, shown: number): number => Math.max(0, Math.min(LIST_PAGE_SIZE, total - shown));

export function visibleRows<T>(
  rows: readonly T[],
  i: { query: string; nameOf: (row: T) => string; limit: number },
): { rows: T[]; total: number } {
  const q = foldName(i.query.trim());
  const found = q === "" ? [...rows] : rows.filter((row) => foldName(i.nameOf(row)).includes(q));
  return { rows: found.slice(0, i.limit), total: found.length };
}
