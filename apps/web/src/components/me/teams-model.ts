// Which of a player's entries goes where on the Teams tab (spec 2026-12-22 player home, Part 1). Pure and client-safe.
import type { MyTeam } from "@/server/usecases/me";

/** The player's entries by club, clubs and entries in the order read (by name). Clubs go by id: two can share a name. `alone` is
 *  what the player entered by themselves, by the entry's own kind: a team that carries their name is still a team. */
export function teamsByClub(
  entries: readonly MyTeam[],
): { org_id: string; org_name: string; teams: MyTeam[]; alone: MyTeam[] }[] {
  const clubs = new Map<string, { org_id: string; org_name: string; teams: MyTeam[]; alone: MyTeam[] }>();
  for (const entry of entries) {
    const club = clubs.get(entry.org_id) ?? { org_id: entry.org_id, org_name: entry.org_name, teams: [], alone: [] };
    clubs.set(entry.org_id, club);
    (entry.kind === "individual" ? club.alone : club.teams).push(entry);
  }
  return [...clubs.values()];
}
