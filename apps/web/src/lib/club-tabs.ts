// The tabs of a club's page, and the one an address asks for.
import { firstOf, type SearchParams } from "@/lib/paged-list";

export const CLUB_TABS = ["overview", "teams", "members", "entries", "contacts"] as const;
export type ClubTab = (typeof CLUB_TABS)[number];

/** Anything that is no tab is the first one. */
export function clubTabOf(sp: SearchParams): ClubTab {
  return CLUB_TABS.find((tab) => tab === firstOf(sp, "tab")) ?? CLUB_TABS[0];
}

/** The tab as `routes.directoryClub` takes it: the first one has the bare address. */
export const clubTabParam = (tab: ClubTab): ClubTab | undefined => (tab === CLUB_TABS[0] ? undefined : tab);
