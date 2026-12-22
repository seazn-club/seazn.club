// The Directory's Players list keeps its whole state in the address, so a search can be shared and Back returns to it. This module is
// the one place that reads that address and the one that writes it: the page, the search bar and the pager all go through it.
import { pageNumberOf } from "@/lib/ledger-page";
import { routes } from "@/lib/routes";

/** People on a page. The first is the default, and the size the pager is drawn for: a list that fits on one has no pager. */
export const PLAYERS_PER_PAGE = [25, 50, 100] as const;

/** The longest search text read from an address or typed. As long as the longest name (`PERSON_NAME_MAX`). */
export const PLAYERS_SEARCH_MAX = 200;

/** `?added=30`: added in the last 30 days. */
const ADDED_RECENTLY = "30";

export interface PlayersFilters {
  q: string;
  /** A club's id, or "" for every club. */
  club: string;
  added: boolean;
}

export interface PlayersQuery extends PlayersFilters {
  page: number;
  per: number;
}

type SearchParams = Record<string, string | string[] | undefined>;

/** The state an address names. Total: anything missing or malformed is the default, never an error. */
export function playersQueryOf(sp: SearchParams): PlayersQuery {
  const first = (key: string): string => {
    const v = sp[key];
    return (Array.isArray(v) ? v[0] : v) ?? "";
  };
  const per = PLAYERS_PER_PAGE.find((size) => String(size) === first("per")) ?? PLAYERS_PER_PAGE[0];
  return {
    // Postgres refuses a NUL in a text value, and `%00` in an address is one.
    q: first("q").replaceAll("\0", "").trim().slice(0, PLAYERS_SEARCH_MAX),
    club: first("club"),
    added: first("added") === ADDED_RECENTLY,
    page: pageNumberOf(first("page")),
    per,
  };
}

/** A state as an address's query. Only what differs from the default is written. */
function listSearchOf(state: Partial<PlayersQuery>): string {
  const params = new URLSearchParams();
  const q = state.q?.trim();
  if (q) params.set("q", q);
  if (state.club) params.set("club", state.club);
  if (state.added) params.set("added", ADDED_RECENTLY);
  if (state.page !== undefined && state.page > 1) params.set("page", String(state.page));
  if (state.per !== undefined && state.per !== PLAYERS_PER_PAGE[0]) params.set("per", String(state.per));
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** The list's address for a state. */
export function playersHref(orgSlug: string, state: Partial<PlayersQuery>): string {
  return routes.orgDirectory(orgSlug, "players") + listSearchOf(state);
}

/** A player's page, carrying the state of the list it is opened from: its way back is the same page of the same search. */
export function playerHref(orgSlug: string, personId: string, state: Partial<PlayersQuery>): string {
  return routes.directoryPlayer(orgSlug, personId) + listSearchOf(state);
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
