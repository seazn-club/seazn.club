// Match Day's blocker sentences (spec 2026-12-01-match-day-blockers-design.md): the one summary line a blocked match or an
// in-use court says, each row's activity line, and who a row says is held. Pure and client-safe. The list itself comes from
// the server (editors only), and `now` is the view's server `now`, so "today" is the day in the organisation's zone, never
// the reader's device's.
import { fmtPublicDate, fmtPublicTime } from "@/lib/format";
import type { Dict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import { dayKeyInZone } from "@/lib/matches-hub";
import type { MatchDayBlocker, MatchDayBlockerActivity } from "@/lib/match-day/types";

export interface BlockerClock {
  locale: string;
  /** The organisation's zone (the view's `tz`). */
  tz: string;
  /** The view's server `now` (ISO). When it does not parse (a mount with no clock passes ""), nothing is "today" and every
   *  date carries its year. */
  now: string;
}

/** Whose list: a waiting match's, or an in-use court's. */
export type BlockerScope = "candidate" | "court";

/** The activity's instant, or null when there is none to date it by: no activity, or one that does not parse (never
 *  "Invalid Date", never a sentence with a hole in it). */
function instantOf(activity: MatchDayBlockerActivity | null): string | null {
  return activity !== null && !Number.isNaN(Date.parse(activity.at)) ? activity.at : null;
}

/** For an instant that parses: whether it falls on `now`'s day in the zone. */
const isToday = (at: string, clock: BlockerClock): boolean => dayKeyInZone(at, clock.tz) === dayKeyInZone(clock.now, clock.tz);

/** "14 Jul", and "3 Nov 2025" when the year in the zone is not `now`'s. */
function dayAndMonth(at: string, clock: BlockerClock): string {
  const yearOf = (iso: string) => dayKeyInZone(iso, clock.tz)?.slice(0, 4);
  return fmtPublicDate(clock.locale, clock.tz, at, {
    day: "numeric",
    month: "short",
    ...(yearOf(at) === yearOf(clock.now) ? {} : { year: "numeric" }),
  });
}

/** A row's activity line — "Last scored 3 Nov", "Called 14:02": a time when it is today, else a day. Null with no activity. */
export function blockerWhen(dict: Dict, activity: MatchDayBlockerActivity | null, clock: BlockerClock): string | null {
  const at = instantOf(activity);
  if (activity === null || at === null) return null;
  const when = isToday(at, clock) ? fmtPublicTime(clock.locale, clock.tz, at) : dayAndMonth(at, clock);
  return t(dict, `matchDay.blockers.${activity.kind}`, { when });
}

/** The summary line: how many matches block, then "since" (one) or "oldest" (several) the oldest date known, or "active today"
 *  when every one of them was. With no date to give, the count alone: with an undated match among today's, neither "active
 *  today" nor an oldest date would be true. */
export function blockerSummary(
  dict: Dict,
  blockers: readonly MatchDayBlocker[],
  clock: BlockerClock,
  scope: BlockerScope = "candidate",
): string {
  const base = scope === "court" ? "matchDay.blockers.court.count" : "matchDay.blockers.count";
  const count = plural(dict, base, blockers.length, clock.locale as Locale);
  const dated = blockers.map((b) => instantOf(b.activity)).filter((at): at is string => at !== null);
  if (dated.length === 0) return count;
  if (dated.length === blockers.length && dated.every((at) => isToday(at, clock))) {
    return `${count} · ${t(dict, "matchDay.blockers.activeToday")}`;
  }
  const oldest = dated.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
  if (isToday(oldest, clock)) return count;
  const key = blockers.length === 1 ? "matchDay.blockers.since" : "matchDay.blockers.oldest";
  return `${count} · ${t(dict, key, { date: dayAndMonth(oldest, clock) })}`;
}

/** Up to this many held people are named on a row; a team match holds two squads, which would be a paragraph of names. */
const MAX_NAMED_PEOPLE = 3;

/** Who a blocking match holds, one segment each: every person by name (with their side, unless they are their own side), or,
 *  past `MAX_NAMED_PEOPLE`, a count per side in the order the sides first appear: "16 players from Westside", "15 from
 *  Harbour". A side with no roster comes as itself (both names its own), so it is named and never counted as "1 from" it. */
export function blockerPeople(dict: Dict, people: MatchDayBlocker["people"], clock: BlockerClock): string[] {
  if (people.length <= MAX_NAMED_PEOPLE) {
    return people.map((p) =>
      p.person_name === p.entrant_name
        ? p.person_name
        : t(dict, "matchDay.blockers.playingFor", { person: p.person_name, entrant: p.entrant_name }),
    );
  }
  const sides = new Map<string, MatchDayBlocker["people"]>();
  for (const p of people) sides.set(p.entrant_name, [...(sides.get(p.entrant_name) ?? []), p]);
  let counted = false;
  return [...sides].map(([entrant, held]) => {
    if (held.length === 1 && held[0]!.person_name === entrant) return entrant;
    const key = counted ? "matchDay.blockers.countFrom" : "matchDay.blockers.playersFrom";
    counted = true;
    return plural(dict, key, held.length, clock.locale as Locale, { entrant });
  });
}
