// Which of a player's open matches goes where on the Matches tab (spec 2026-12-22 player home, Part 1). Pure and client-safe.

import { routes } from "@/lib/routes";

/** A match's public page; null where its competition has none. */
export function publicMatchPage(
  match: { org_slug: string; competition_slug: string; competition_visibility: string; division_slug: string },
  fixtureId: string,
): string | null {
  if (match.competition_visibility !== "public" && match.competition_visibility !== "unlisted") return null;
  return routes.publicFixture(match.org_slug, match.competition_slug, match.division_slug, fixtureId);
}

/** How many matches waiting for a date a phone shows before "Show n more". */
export const UNDATED_ON_PHONE = 3;

/** Which match is next, the others that have a date or have started, and the ones still waiting for a date, each in the order
 *  given (the read's: as they are due, the idle ones last). A match being played has started, so it never waits for a date; one
 *  nobody has scored for a day (`live_stale`) is never the next. `results` wins: the two lists are read one after the other, so
 *  a match decided in between is in both. */
export function groupUpcoming<F extends { id: string; scheduled_at: string | null; status: string; live_stale: boolean }>(
  upcoming: readonly F[],
  results: readonly { id: string }[],
): { next: F | null; later: F[]; undated: F[] } {
  const ended = new Set(results.map((r) => r.id));
  const open = upcoming.filter((f) => !ended.has(f.id));
  const placed = open.filter((f) => f.scheduled_at !== null || f.status === "in_play");
  const next = placed.find((f) => !f.live_stale) ?? null;
  return { next, later: placed.filter((f) => f !== next), undated: open.filter((f) => !placed.includes(f)) };
}
