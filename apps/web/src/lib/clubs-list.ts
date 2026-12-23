// The Directory's Clubs & Teams list keeps its whole state in the address, the way the Players list does (lib/players-list.ts): the page,
// the filter bar and the pager read and write it here and nowhere else.
import { firstOf, listQueryString, listSearchOf, type ListPaging, type SearchParams } from "@/lib/paged-list";
import { routes } from "@/lib/routes";

/** The three lists behind `?show=`, in the order they are offered: clubs, every team, the teams that are in no club. The first is the
 *  default. */
export const CLUBS_LISTS = ["clubs", "teams", "unattached"] as const;
export type ClubsShow = (typeof CLUBS_LISTS)[number];

export interface ClubsFilters {
  q: string;
  show: ClubsShow;
}

export type ClubsQuery = ClubsFilters & ListPaging;

/** The state an address names. Total: anything missing or malformed is the default, never an error. */
export function clubsQueryOf(sp: SearchParams): ClubsQuery {
  const show = firstOf(sp, "show");
  return { ...listSearchOf(sp), show: CLUBS_LISTS.find((list) => list === show) ?? CLUBS_LISTS[0] };
}

/** The list's address for a state. */
export function clubsHref(orgSlug: string, state: Partial<ClubsQuery>): string {
  const show = state.show === undefined || state.show === CLUBS_LISTS[0] ? "" : state.show;
  return routes.orgDirectory(orgSlug, "clubs") + listQueryString(state, { show });
}
