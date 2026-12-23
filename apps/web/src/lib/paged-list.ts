// What the Directory's searched, paged lists share. Each keeps its whole state in its address; the filters of its own are read and written
// beside it (lib/players-list.ts, lib/clubs-list.ts).
import { pageNumberOf } from "@/lib/ledger-page";

/** Rows on a page. The first is the default, and the size the pager is drawn for: a list that fits on one has no pager. */
export const LIST_PER_PAGE = [15, 50, 100] as const;

/** The longest search text read from an address or typed. As long as the longest name (`PERSON_NAME_MAX`). */
export const LIST_SEARCH_MAX = 200;

export interface ListPaging {
  page: number;
  per: number;
}

export type ListSearch = ListPaging & { q: string };

export type SearchParams = Record<string, string | string[] | undefined>;

/** One value of an address: the first of a repeated key, "" for a missing one. */
export function firstOf(sp: SearchParams, key: string): string {
  const v = sp[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

/** The search, page and page size an address names. Total: anything missing or malformed is the default, never an error. */
export function listSearchOf(sp: SearchParams): ListSearch {
  return {
    // Postgres refuses a NUL in a text value, and `%00` in an address is one.
    q: firstOf(sp, "q").replaceAll("\0", "").trim().slice(0, LIST_SEARCH_MAX),
    page: pageNumberOf(firstOf(sp, "page")),
    per: LIST_PER_PAGE.find((size) => String(size) === firstOf(sp, "per")) ?? LIST_PER_PAGE[0],
  };
}

/** A state as an address's query: the search, the list's `own` filters, the page. Only what differs from the default is written, so an own
 *  filter at its default is passed as "". */
export function listQueryString(state: Partial<ListSearch>, own: Record<string, string>): string {
  const params = new URLSearchParams();
  const q = state.q?.trim();
  if (q) params.set("q", q);
  for (const [key, value] of Object.entries(own)) if (value) params.set(key, value);
  if (state.page !== undefined && state.page > 1) params.set("page", String(state.page));
  if (state.per !== undefined && state.per !== LIST_PER_PAGE[0]) params.set("per", String(state.per));
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** The pager's places: every page while there are seven or fewer, otherwise the first, the last and the ones round this page, always in
 *  seven places so the buttons do not move under the pointer. */
export function pagerItems(page: number, pages: number): (number | "gap")[] {
  const run = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  if (pages <= 7) return run(1, pages);
  if (page <= 4) return [...run(1, 5), "gap", pages];
  if (page >= pages - 3) return [1, "gap", ...run(pages - 4, pages)];
  return [1, "gap", ...run(page - 1, page + 1), "gap", pages];
}
