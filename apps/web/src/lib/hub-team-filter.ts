// #239: "find your team" on the competition hub's Matches tab. "Players" are individual and pair ENTRANTS, the same cards as the
// Teams tab; a team sheet's members are not searchable. Pure and client-safe (types only from the server schema).
import type { HubMatchT, TeamCardT } from "@/server/public-site/competition-hub-schema";

export interface TeamOption {
  entrantId: string;
  label: string;
}

/** The entrants a spectator can pick: those of `divisionSlug`, or every division's for null, by name. A name two options share
 *  carries its division's name, so they can be told apart. */
export function teamOptions(teams: readonly TeamCardT[], divisionSlug: string | null): TeamOption[] {
  // A pair an americano draw minted is nobody's to pick: its players are (`pairIds`).
  const scoped = teams.filter((team) => team.sessionPair !== true && (divisionSlug === null || team.divisionSlug === divisionSlug));
  const uses = new Map<string, number>();
  for (const team of scoped) uses.set(team.name, (uses.get(team.name) ?? 0) + 1);
  return [...scoped]
    .sort((a, b) => a.name.localeCompare(b.name) || a.divisionName.localeCompare(b.divisionName))
    .map((team) => ({ entrantId: team.entrantId, label: uses.get(team.name)! > 1 ? `${team.name} · ${team.divisionName}` : team.name }));
}

/** The entrant ids a pick stands for: the card's own, and the session pairs its player is seated in (americano / mexicano). */
export function teamEntrantIds(teams: readonly TeamCardT[], entrantId: string): string[] {
  return [entrantId, ...(teams.find((team) => team.entrantId === entrantId)?.pairIds ?? [])];
}

/** Is any of these entrants one of the match's two sides? A side nobody has filled yet has `entrantId: ""`, which is no entrant. */
export function matchHasTeam(match: Pick<HubMatchT, "header">, entrantIds: readonly string[]): boolean {
  return match.header.sides.some((side) => side.entrantId !== "" && entrantIds.includes(side.entrantId));
}
