// Start competition (owner-approved 2026-12-22): how many divisions the banner offers to start, or 0 for no banner. Match Day
// is the one page that draws it (owner, 2026-12-22: Start competition lives on Match Day only, not on the competition page).
//
// An organiser who may start divisions (`canEdit`: owner or admin, the people POST /competitions/{id}/start admits), on a
// competition that is not wrapped up, while any division has not started: `setup` or `scheduled`. The page passes the
// divisions it already lists (archived ones aside, as the start itself leaves them out). A billing-frozen competition offers
// none: the server refuses every start on it (402), so the dialog could only list blocked rows - the rule Match Day's
// court-card Start offers follow too (`competition.frozen !== true`, match-day/page.tsx).
const UNSTARTED: ReadonlySet<string> = new Set(["setup", "scheduled"]);
const WRAPPED_UP: ReadonlySet<string> = new Set(["completed", "archived"]);

export function unstartedDivisionsOffered({
  canEdit,
  competitionStatus,
  frozen,
  divisionStatuses,
}: {
  canEdit: boolean;
  competitionStatus: string;
  /** Over the organisation's `competitions.max_active` (`getCompetition(…).frozen`). */
  frozen: boolean;
  divisionStatuses: readonly string[];
}): number {
  if (!canEdit || frozen || WRAPPED_UP.has(competitionStatus)) return 0;
  return divisionStatuses.filter((s) => UNSTARTED.has(s)).length;
}
