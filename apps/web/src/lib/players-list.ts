// The Directory's Players list keeps its whole state in the address, so a search can be shared and Back returns to it. This module is
// the one place that reads that address and the one that writes it: the page, the search bar and the pager all go through it.
import { firstOf, listQueryString, listSearchOf, type ListPaging, type SearchParams } from "@/lib/paged-list";
import { routes } from "@/lib/routes";

/** `?added=30`: added in the last 30 days. */
const ADDED_RECENTLY = "30";

export interface PlayersFilters {
  q: string;
  /** A club's id, or "" for every club. */
  club: string;
  added: boolean;
}

export type PlayersQuery = PlayersFilters & ListPaging;

/** The state an address names. Total: anything missing or malformed is the default, never an error. */
export function playersQueryOf(sp: SearchParams): PlayersQuery {
  return { ...listSearchOf(sp), club: firstOf(sp, "club"), added: firstOf(sp, "added") === ADDED_RECENTLY };
}

/** A state as an address's query. Only what differs from the list as it opens is written. */
export const playersQueryString = (state: Partial<PlayersQuery>): string =>
  listQueryString(state, { club: state.club ?? "", added: state.added ? ADDED_RECENTLY : "" });

/** The list's address for a state. */
export function playersHref(orgSlug: string, state: Partial<PlayersQuery>): string {
  return routes.orgDirectory(orgSlug, "players") + playersQueryString(state);
}

/** A player's page, carrying the state of the list it is opened from: its way back is the same page of the same search. */
export function playerHref(orgSlug: string, personId: string, state: Partial<PlayersQuery>): string {
  return routes.directoryPlayer(orgSlug, personId) + playersQueryString(state);
}
