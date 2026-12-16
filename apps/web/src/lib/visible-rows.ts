// A long list's search and "Show more", as one pure rule (Task 22, #278 #279): the rows to draw and how many there are to find.
// The query is applied BEFORE the limit, so a name low in a list of 200 is found even though its row is not on the first page;
// the rows keep the order they were given (a standings table is in place order, not name order). Pure and client-safe.
import { foldName } from "@/lib/team-suggestions";

/** The page size of every long list: above this many rows a list gets a search box and "Show more". */
export const LIST_PAGE_SIZE = 50;

export function visibleRows<T>(
  rows: readonly T[],
  i: { query: string; nameOf: (row: T) => string; limit: number },
): { rows: T[]; total: number } {
  const q = foldName(i.query.trim());
  const found = q === "" ? [...rows] : rows.filter((row) => foldName(i.nameOf(row)).includes(q));
  return { rows: found.slice(0, i.limit), total: found.length };
}
