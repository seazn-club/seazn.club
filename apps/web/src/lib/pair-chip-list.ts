// The add form's PAIR picker lists Players as chips (G5 pair form, option B). Dependency-free, so it is client-safe.

/** Chips shown before "show more", and how many each "show more" adds. */
export const PAIR_CHIP_PAGE = 8;
/** A pair is two players. */
export const PAIR_SEATS = 2;

/**
 * The chips the pair picker lists: people not already seated, filtered by the typed search (any part of the name, any
 * case), those another entrant of the division does NOT hold first - so the first page is the people an organiser can
 * pick, and the greyed ones follow - cut to `limit`. `total` is how many matched before the cut (what "show more" counts).
 */
export function pairChipList<P extends { id: string; full_name: string }>(
  persons: readonly P[],
  seated: ReadonlySet<string>,
  isHeld: (personId: string) => boolean,
  query: string,
  limit: number,
): { chips: P[]; total: number } {
  const q = query.trim().toLowerCase();
  const matching = persons.filter((p) => !seated.has(p.id) && (q === "" || p.full_name.toLowerCase().includes(q)));
  const free = matching.filter((p) => !isHeld(p.id));
  const held = matching.filter((p) => isHeld(p.id));
  const ordered = [...free, ...held];
  return { chips: ordered.slice(0, limit), total: ordered.length };
}
