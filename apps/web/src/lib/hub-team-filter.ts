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
  const scoped = teams.filter((team) => divisionSlug === null || team.divisionSlug === divisionSlug);
  const uses = new Map<string, number>();
  for (const team of scoped) uses.set(team.name, (uses.get(team.name) ?? 0) + 1);
  return [...scoped]
    .sort((a, b) => a.name.localeCompare(b.name) || a.divisionName.localeCompare(b.divisionName))
    .map((team) => ({ entrantId: team.entrantId, label: uses.get(team.name)! > 1 ? `${team.name} · ${team.divisionName}` : team.name }));
}

/** Is this entrant one of the match's two sides? A side nobody has filled yet has `entrantId: ""`, which is no entrant. */
export function matchHasTeam(match: Pick<HubMatchT, "header">, entrantId: string): boolean {
  return entrantId !== "" && match.header.sides.some((side) => side.entrantId === entrantId);
}
