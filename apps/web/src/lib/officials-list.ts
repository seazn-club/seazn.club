// The Directory's Officials list keeps its whole state in the address, the way the Players and the Clubs & Teams lists do: the page, the
// filter bar and the pager read and write it here and nowhere else.
import { firstOf, listQueryString, listSearchOf, type ListPaging, type SearchParams } from "@/lib/paged-list";
import { routes } from "@/lib/routes";

export interface OfficialsFilters {
  q: string;
  /** A role key; "" is any role. */
  role: string;
  /** Of the officials with no login: "no" is the ones without an open invite, "open" the ones who have one. "" is no filter. */
  invited: "" | "no" | "open";
  /** A calendar day of the organisation's, YYYY-MM-DD: only officials who can still take a match on it. "" is no filter. */
  free: string;
}

export type OfficialsQuery = OfficialsFilters & ListPaging;

const INVITED = ["no", "open"] as const;

/** `value` when it is a day of the calendar, else "". */
export function dayOf(value: string): string {
  if (!/^[12]\d{3}-\d{2}-\d{2}$/.test(value)) return "";
  const at = new Date(`${value}T00:00:00Z`);
  // The parser rolls 30 February over to March, so the day is compared with what was asked for.
  return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) ? value : "";
}

/** The state an address names. Total: anything missing or malformed is the default, never an error. */
export function officialsQueryOf(sp: SearchParams): OfficialsQuery {
  return {
    ...listSearchOf(sp),
    role: firstOf(sp, "role").replaceAll("\0", ""),
    invited: INVITED.find((state) => state === firstOf(sp, "invited")) ?? "",
    free: dayOf(firstOf(sp, "free")),
  };
}

/** A state as an address's query. Only what differs from the list as it opens is written. */
export const officialsQueryString = (state: Partial<OfficialsQuery>): string =>
  listQueryString(state, { role: state.role ?? "", invited: state.invited ?? "", free: state.free ?? "" });

/** The list's address for a state. */
export function officialsHref(orgSlug: string, state: Partial<OfficialsQuery>): string {
  return routes.orgDirectory(orgSlug, "officials") + officialsQueryString(state);
}

/** An official's page, carrying the state of the list it is opened from: its way back is the same page of the same search. */
export function officialHref(orgSlug: string, officialId: string, state: Partial<OfficialsQuery>): string {
  return routes.directoryOfficial(orgSlug, officialId) + officialsQueryString(state);
}
