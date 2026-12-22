// Which of a player's open matches goes where on the Matches tab (spec 2026-12-22 player home, Part 1). Pure and client-safe.

/** How many matches waiting for a date a phone shows before "Show n more". */
export const UNDATED_ON_PHONE = 3;

type Dated<F> = F & { scheduled_at: string };

/** The next dated match, the other dated ones and the ones still waiting for a date, each in the order given (the read's: by
 *  date). `results` wins: the two lists are read one after the other, so a match decided in between is in both. */
export function groupUpcoming<F extends { id: string; scheduled_at: string | null }>(
  upcoming: readonly F[],
  results: readonly { id: string }[],
): { next: Dated<F> | null; later: Dated<F>[]; undated: F[] } {
  const ended = new Set(results.map((r) => r.id));
  const open = upcoming.filter((f) => !ended.has(f.id));
  const [next = null, ...later] = open.filter((f): f is Dated<F> => f.scheduled_at !== null);
  return { next, later, undated: open.filter((f) => f.scheduled_at === null) };
}
