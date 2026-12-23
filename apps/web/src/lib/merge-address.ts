// The address of the page that merges two records, and of the way back from it. It is opened from the Players list, from a player's page or
// from an official's, and carries the state of the list behind them, so that Back finds the same search on the same page of it. This page
// has a search of its own in `q`, so the list's is `list_q` here; the rest keep the names they have on the list.
import { officialsHref, officialsQueryOf, officialsQueryString, type OfficialsQuery } from "@/lib/officials-list";
import { firstOf, type SearchParams } from "@/lib/paged-list";
import { playersHref, playersQueryOf, playersQueryString, type PlayersQuery } from "@/lib/players-list";
import { routes } from "@/lib/routes";

/** The list the organiser came from, as they left it. */
export type ListBehind = { list: "players"; state: Partial<PlayersQuery> } | { list: "officials"; state: Partial<OfficialsQuery> };

/** Total, like the lists' own: an address that names no list is the Players list, as it opens. */
export function listBehindOf(sp: SearchParams): ListBehind {
  const own = { ...sp, q: sp.list_q };
  return firstOf(sp, "list") === "officials" ? { list: "officials", state: officialsQueryOf(own) } : { list: "players", state: playersQueryOf(own) };
}

/** What this page's address says of the list. */
export function listBehindParams(behind: ListBehind): Record<string, string> {
  const query = behind.list === "officials" ? officialsQueryString(behind.state) : playersQueryString(behind.state);
  const { q, ...rest } = Object.fromEntries(new URLSearchParams(query));
  return { ...(behind.list === "officials" && { list: behind.list }), ...(q && { list_q: q }), ...rest };
}

/** `keep`, `with` and `q` as in `routes.directoryDuplicates`; none of them is the queue of suggested pairs. */
export const mergeHref = (orgSlug: string, at: { keep?: string; with?: string; q?: string }, behind: ListBehind): string =>
  routes.directoryDuplicates(orgSlug, { ...at, ...listBehindParams(behind) });

/** The list itself, as it was left. */
export const listBehindHref = (orgSlug: string, behind: ListBehind): string =>
  behind.list === "officials" ? officialsHref(orgSlug, behind.state) : playersHref(orgSlug, behind.state);
