// The "find your team" box's suggestions, shared by the division schedule (`paged-schedule.tsx`) and the competition hub's
// Matches tab (`matches-hub/team-search.tsx`). Pure.

/** Entrants whose name contains the query, ignoring case and accents, at most `limit`. */
export function teamSuggestions(entrantNames: Record<string, string>, query: string, limit = 8): { id: string; name: string }[] {
  const fold = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
  const q = fold(query.trim());
  if (q === "") return [];
  return Object.entries(entrantNames)
    .filter(([, name]) => fold(name).includes(q))
    .sort(([, a], [, b]) => a.localeCompare(b))
    .slice(0, limit)
    .map(([id, name]) => ({ id, name }));
}
