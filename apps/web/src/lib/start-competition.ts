// Start competition (owner-approved 2026-12-22): how many divisions the banner offers to start, or 0 for no banner. One rule
// for both pages that draw it (the competition page and Match Day).
//
// An organiser who may start divisions (`canEdit`: owner or admin, the people POST /competitions/{id}/start admits), on a
// competition that is not wrapped up, while any division has not started: `setup` or `scheduled`. The pages pass the
// divisions they already list (archived ones aside, as the start itself leaves them out).
const UNSTARTED: ReadonlySet<string> = new Set(["setup", "scheduled"]);
const WRAPPED_UP: ReadonlySet<string> = new Set(["completed", "archived"]);

export function unstartedDivisionsOffered({
  canEdit,
  competitionStatus,
  divisionStatuses,
}: {
  canEdit: boolean;
  competitionStatus: string;
  divisionStatuses: readonly string[];
}): number {
  if (!canEdit || WRAPPED_UP.has(competitionStatus)) return 0;
  return divisionStatuses.filter((s) => UNSTARTED.has(s)).length;
}
