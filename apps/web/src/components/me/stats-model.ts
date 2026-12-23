// What goes on which card of the Stats tab (spec 2026-12-22 player home, Part 1). It orders and groups what was read; every
// figure stays as the career read and the division read made it.
import type { CareerSportStats, LabelledPlayerStat } from "@/server/player-stats";
import type { MyCareerDivision, MyCareerSport, MyStatBlock } from "@/server/usecases/me";

/** A division of a sport, with the figures the player has in it: a block for each record they hold there (as a rule one), and
 *  none where nothing of theirs was counted (a defender who never scored). */
export interface SportDivision extends MyCareerDivision {
  records: MyStatBlock[];
}

/** A division's slug is its competition's, and a competition's its club's. */
export const divisionKey = (d: { org_slug: string; competition_slug: string; division_slug: string }) =>
  `${d.org_slug}/${d.competition_slug}/${d.division_slug}`;

/** Each sport with every division it was played in: the most played sport first, and by name where two were played as often.
 *  `single` where the sport's totals are one record's own figures, so there is nothing to open. */
export function statsBySport(
  career: readonly MyCareerSport[],
  stats: readonly MyStatBlock[],
  locale: string,
): { sport: MyCareerSport; divisions: SportDivision[]; single: boolean }[] {
  return [...career]
    .sort((a, b) => b.matches - a.matches || a.sport_label.localeCompare(b.sport_label, locale))
    .map((sport) => {
      const own = stats.filter((s) => s.sport_key === sport.sport_key);
      const divisions = sport.by_division.map((d) => ({ ...d, records: own.filter((s) => divisionKey(s) === divisionKey(d)) }));
      return { sport, divisions, single: divisions.length === 1 && divisions[0]!.records.length < 2 };
    });
}

/** A division's figures without its count of matches. That one counts a match only started too, where the card counts the
 *  finished ones, so the tab says the career's own count instead: the divisions then add up to the sport. */
export function figuresOf(record: MyStatBlock): LabelledPlayerStat[] {
  return record.metrics.filter((m) => m.key !== "matches");
}

/** The figures of a sport's only division that its card does not already state. The totals are that division's own, so as a rule
 *  there are none; a division on an older version of its sport can hold one the newest no longer has. */
export function figuresLeft(sport: CareerSportStats, record: MyStatBlock): LabelledPlayerStat[] {
  const stated = new Map(sport.metrics.map((m) => [m.key, m.value]));
  return figuresOf(record).filter((m) => stated.get(m.key) !== m.value);
}
