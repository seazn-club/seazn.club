// The "find your team" box's suggestions, shared by the division schedule (`paged-schedule.tsx`) and the competition hub's
// Matches tab (`matches-hub/team-search.tsx`). Pure.

/** A name as a search reads it: case and accents ignored. The one fold every name search in the product uses (also `visibleRows`). */
export const foldName = (s: string): string => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();

/** Entrants whose name contains the query, ignoring case and accents, at most `limit`. */
export function teamSuggestions(entrantNames: Record<string, string>, query: string, limit = 8): { id: string; name: string }[] {
  const q = foldName(query.trim());
  if (q === "") return [];
  return Object.entries(entrantNames)
    .filter(([, name]) => foldName(name).includes(q))
    .sort(([, a], [, b]) => a.localeCompare(b))
    .slice(0, limit)
    .map(([id, name]) => ({ id, name }));
}
