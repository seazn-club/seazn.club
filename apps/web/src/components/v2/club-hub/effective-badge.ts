/**
 * Resolve the badge a team actually wears: its own override when set,
 * otherwise the club crest it inherits (team_display_v applies the same
 * fallback on the read side — this mirrors it for the club and team pages).
 */
export function effectiveBadge(
  teamLogoPath: string | null,
  clubLogoPath: string | null,
): { path: string | null; inherited: boolean } {
  if (teamLogoPath) return { path: teamLogoPath, inherited: false };
  if (clubLogoPath) return { path: clubLogoPath, inherited: true };
  return { path: null, inherited: false };
}
