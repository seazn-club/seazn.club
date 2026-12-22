// What goes on which card of the Stats tab (spec 2026-12-22 player home, Part 1). It orders and groups what was read; every
// figure stays as the career read and the division read made it.
import type { CareerSportStats, LabelledPlayerStat } from "@/server/player-stats";
import type { MyStatBlock } from "@/server/usecases/me";

/** Each sport with its own divisions: the most played first, and by name where two were played as often. Both reads take the
 *  same snapshot rows, so a division's sport always has a card; a sport can have a card and no division with a figure. */
export function statsBySport(
  career: readonly CareerSportStats[],
  divisions: readonly MyStatBlock[],
  locale: string,
): { sport: CareerSportStats; divisions: MyStatBlock[] }[] {
  return [...career]
    .sort((a, b) => b.matches - a.matches || a.sport_label.localeCompare(b.sport_label, locale))
    .map((sport) => ({ sport, divisions: divisions.filter((d) => d.sport_key === sport.sport_key) }));
}

/** The figures of a sport's only division that its card does not already state. The totals are that division's own, so as a rule
 *  there are none; a division on an older version of its sport can hold one the newest no longer has. Its `matches` never
 *  shows: a card says how many matches once, on its line, and this one counts those only started too (`groupCareerStatsBySport`
 *  leaves it out of the totals for the same reason). */
export function figuresLeft(sport: CareerSportStats, division: MyStatBlock): LabelledPlayerStat[] {
  const stated = new Map(sport.metrics.map((m) => [m.key, m.value]));
  return division.metrics.filter((m) => m.key !== "matches" && stated.get(m.key) !== m.value);
}
