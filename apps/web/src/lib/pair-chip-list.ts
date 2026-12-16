// The add form's PAIR, TEAM and INDIVIDUAL pickers list Players as chips (G5 pair form, option B, chosen by the owner 2026-12-15; the
// team and individual forms took the same model the same day): the THREE most recently added players as quick picks, and a search
// that reaches everyone. One rule for every kind, so the names say "pair" for the form it was written for. Dependency-free, so it is
// client-safe.

/** Quick-pick chips shown with no search: the people added most recently. */
export const PAIR_RECENT = 3;
/** Chips shown for a search: the matches, newest first. A narrower search is how the rest are reached. */
export const PAIR_MATCHES = 5;
/** A pair is two players. */
export const PAIR_SEATS = 2;

/** What the picker reads of a person: `created_at` is the sort key (`GET /persons` returns it for every row). */
export interface PairChipPerson {
  id: string;
  full_name: string;
  created_at: string;
}

/** When the person was added, as a moment. A stamp that does not parse is the oldest there is, never an error or a top spot. */
function addedAt(p: PairChipPerson): number {
  const t = Date.parse(p.created_at);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
}

/**
 * Newest first. The same instant (a CSV import stamps a whole batch alike) falls to the id, the later id first: the list
 * endpoint orders by `(created_at, id)` ascending, so this is exactly that order read backwards.
 */
function newestFirst(a: PairChipPerson, b: PairChipPerson): number {
  const ta = addedAt(a);
  const tb = addedAt(b);
  if (ta !== tb) return ta < tb ? 1 : -1;
  if (a.id !== b.id) return a.id < b.id ? 1 : -1;
  return 0;
}

/**
 * The chips the add form's pickers list (pair, team, individual): people not already seated. No search: the `PAIR_RECENT` people added most recently.
 * A search (any part of the name, any case) looks across ALL of them and lists up to `PAIR_MATCHES`. Either way, those
 * another entrant of the division does NOT hold come first (the people an organiser can pick), the greyed ones follow, and
 * each group is newest first. `total` is how many matched before the cut.
 */
export function pairChipList<P extends PairChipPerson>(
  persons: readonly P[],
  seated: ReadonlySet<string>,
  isHeld: (personId: string) => boolean,
  query: string,
): { chips: P[]; total: number } {
  const q = query.trim().toLowerCase();
  const matching = persons.filter((p) => !seated.has(p.id) && (q === "" || p.full_name.toLowerCase().includes(q)));
  const free = matching.filter((p) => !isHeld(p.id)).sort(newestFirst);
  const held = matching.filter((p) => isHeld(p.id)).sort(newestFirst);
  const ordered = [...free, ...held];
  return { chips: ordered.slice(0, q === "" ? PAIR_RECENT : PAIR_MATCHES), total: ordered.length };
}
