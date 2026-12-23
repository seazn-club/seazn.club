import "server-only";
// What a public profile (/p/<slug>, usecases/player-profile.ts) counts, and the results it lists (spec docs/superpowers/specs/
// 2026-12-22-player-home-and-public-profile-design.md, Part 3 "What counts", its settled items 2 to 4 and 8, and "Simplified").
//
// ONE FILTER. `shownRecords` says which of the player's records count, `shownDivisions` which divisions, and `playedFixtures` (the
// career's own count) finds the matches played there. The totals, the sports and the results are all read off that one list, so the
// card can never disagree with the results below it.
//
// Privileged `sql`, for a visitor nobody knows: what comes back holds names and figures only, never an id, an address or a birthday.
import { sql } from "@/lib/db";
import { isPlayerRecord } from "@/components/me/me-tabs-model";
import { consentLocked } from "@/lib/guardian";
import { forfeitLedgerOfReason, forfeitLoserStatuses } from "@/lib/forfeit-tag";
import type { Locale } from "@/lib/i18n-constants";
import { msgFor } from "@/lib/messages-i18n";
import { resolveNameDisplay } from "@/lib/name-display";
import { outcomeTagWords } from "@/lib/outcome-text";
import { groupCareerStatsBySport, type CareerSnapshotRow, type CareerSportStats } from "@/server/player-stats";
import { sportHeadline, type SportHeadline } from "@/server/player-headline";
import { maskPublicEntrantNames, playerCardNameMask } from "@/server/public-site/data";
import { readSettledMatches, type SettledMatch } from "@/server/public-site/public-player-matches";
import { enteredKindOf, type EntrantShapeSource } from "./entrant-shape";
import { notArchivedSql } from "./match-day-call";
import { checkSnapshotsOnRead, type MyPerson } from "./me";
import { matchesByDivision, placedDivisions, playedFixtures, type MatchesOwner, type PlayedFixture } from "./player-stats";

export interface ProfileSport {
  key: string;
  /** In the reader's language, as is every word here. */
  label: string;
  matches: number;
  headline: SportHeadline;
}

/** Who stood on the player's side. `partner` is whoever of them shows their name, and null where nobody does: say "Partner". */
export type ProfileSide = { kind: "alone" } | { kind: "pair"; partner: string | null } | { kind: "team"; name: string };

export interface ProfileResult {
  sport_key: string;
  competition: string;
  side: ProfileSide;
  /** Null where that person turned their public name off: say "Opponent". */
  opponent: string | null;
  /** Null where the match gave nobody a win of their own. */
  result: "won" | "lost" | "drawn" | null;
  /** The player's side first. */
  score: string | null;
  /** Why a result was given rather than played out ("ret."), and that in full. */
  tag: { word: string; full: string } | null;
  /** When it was due, an ISO instant to be shown in `tz`; null for a match that never had a date. */
  played_at: string | null;
  tz: string;
}

export interface ProfileCareer {
  photo: string | null;
  matches: number;
  clubs: number;
  /** Most played first, then by name. */
  sports: ProfileSport[];
  /** Newest first, no more than `RESULTS_SHOWN`. */
  results: ProfileResult[];
}

export const RESULTS_SHOWN = 10;

/** The player's records at the clubs on the profile: a club is on it while "Show my name publicly" is on for every player record
 *  they have there. No answer is not a yes: the switch shows it as off. */
function shownRecords(records: readonly MyPerson[]): MyPerson[] {
  const own = records.filter(isPlayerRecord);
  const off = new Set(own.filter((p) => p.consent.public_name !== true).map((p) => p.org_id));
  return own.filter((p) => !off.has(p.org_id));
}

interface ShownDivision extends EntrantShapeSource {
  id: string;
  org_id: string;
  youth: boolean;
  player_name_display: string | null;
  competition: string;
}

/** The divisions these records played in that anybody may be shown: the competition is listed (public, and past draft: the rule of
 *  lib/competition-listing.ts), neither it nor the division is archived, and the division prints names in full. One that shortens
 *  them ("Sam L.") is left out: the profile beside it would give the rest of the name away. */
async function shownDivisions(owner: MatchesOwner): Promise<Map<string, ShownDivision>> {
  const rows = await sql<ShownDivision[]>`
    select d.id, d.org_id, d.sport_key, d.module_version, d.config, d.youth, d.player_name_display, c.name as competition
    from divisions d
    join competitions c on c.id = d.competition_id
    join organizations o on o.id = d.org_id and o.deleted_at is null
    where d.id in (${placedDivisions(sql, owner)})
      and c.visibility = 'public' and c.status <> 'draft'
      and ${notArchivedSql(sql, sql`d.id`)}`;
  return new Map(rows.filter((d) => resolveNameDisplay(d.player_name_display, d.youth) === "full").map((d) => [d.id, d]));
}

export async function readProfileCareer(records: readonly MyPerson[], locale: Locale): Promise<ProfileCareer> {
  const shown = shownRecords(records);
  const photo = await publicPhoto(shown);
  const none: ProfileCareer = { photo, matches: 0, clubs: 0, sports: [], results: [] };
  if (shown.length === 0) return none;

  const owner: MatchesOwner = { by: "persons", personIds: shown.map((p) => p.id) };
  const divisions = await shownDivisions(owner);
  const counted = await playedFixtures(sql, owner, [...divisions.keys()]);
  if (counted.length === 0) return none;

  const played = matchesByDivision(counted);
  const figures = await sql<CareerSnapshotRow[]>`
    select ps.division_id, ps.sport_key, d.variant_key, ps.stats
    from player_stat_snapshots ps
    join divisions d on d.id = ps.division_id
    where ps.person_id in ${sql(owner.personIds as string[])} and ps.division_id in ${sql([...played.keys()])}`;
  const career = groupCareerStatsBySport(figures, played, (key) => msgFor(locale, key));
  const units = await unitsPlayed(counted, career);
  const sports = career
    .map((s): ProfileSport => ({
      key: s.sport_key,
      // "Generic" is our word for a game with no sport of its own, and means nothing to a visitor.
      label: s.sport_key === "generic" ? msgFor(locale, "playerProfile.otherGames") : s.sport_label,
      matches: s.matches,
      headline: sportHeadline({ ...s, unitsPlayed: units.get(s.sport_key) ?? 0 }),
    }))
    .sort((a, b) => b.matches - a.matches || a.label.localeCompare(b.label, locale));

  const playedIn = [...played.keys()].map((id) => divisions.get(id)!);
  const results = await resultsOf(await readSettledMatches(sql, counted, RESULTS_SHOWN), divisions, shown, locale);
  await checkSnapshotsOnRead(playedIn.map((d) => ({ org_id: d.org_id, division_id: d.id })));
  return { photo, matches: counted.length, clubs: new Set(playedIn.map((d) => d.org_id)).size, sports, results };
}

/** The games or sets the counted matches came to, both sides together, for each sport that credits the player with some: what those
 *  figures are checked against (`sportHeadline`). In these sports a side's line in the stored score is that number alone. */
async function unitsPlayed(counted: readonly PlayedFixture[], career: readonly CareerSportStats[]): Promise<Map<string, number>> {
  const bySets = new Set(career.filter((s) => s.metrics.some((m) => m.key === "sets_won" || m.key === "sets_lost")).map((s) => s.sport_key));
  const sportOf = new Map(counted.filter((m) => bySets.has(m.sport_key)).map((m) => [m.id, m.sport_key]));
  if (sportOf.size === 0) return new Map();
  const rows = await sql<{ id: string; units: number }[]>`
    select ms.fixture_id as id, sum((line #>> '{}')::int)::int as units
    from match_states ms, jsonb_path_query(ms.summary, '$.perSide[*].line') as line
    where ms.fixture_id in ${sql([...sportOf.keys()])} and line #>> '{}' ~ '^[0-9]{1,4}$'
    group by ms.fixture_id`;
  const units = new Map<string, number>();
  for (const r of rows) units.set(sportOf.get(r.id)!, (units.get(sportOf.get(r.id)!) ?? 0) + r.units);
  return units;
}

/** The first photo a club on the profile may show: "Show my photo publicly" is on there, and the club's own card of the player shows
 *  it too (it hides the photo with the name wherever one of the club's divisions shortens names). A deleted club shows nothing. */
async function publicPhoto(shown: readonly MyPerson[]): Promise<string | null> {
  for (const p of shown) {
    if (p.photo === null || p.consent.public_photo !== true) continue;
    const [club] = await sql`select 1 from organizations where id = ${p.org_id} and deleted_at is null`;
    if (club && (await playerCardNameMask(p.id, p.org_id)) === null) return p.photo;
  }
  return null;
}

async function resultsOf(
  matches: readonly SettledMatch[],
  divisions: ReadonlyMap<string, ShownDivision>,
  shown: readonly MyPerson[],
  locale: Locale,
): Promise<ProfileResult[]> {
  const { sides, opponents } = await namesIn(matches, divisions, shown);
  return matches.map((m) => ({
    sport_key: m.sport_key,
    competition: divisions.get(m.division_id)!.competition,
    side: sides.get(m.entrant_id) ?? { kind: "alone" },
    opponent: (m.opponent_id !== null ? opponents.get(m.opponent_id) : undefined) ?? null,
    result: m.result,
    score: m.score,
    tag: outcomeTagWords((key, vars) => msgFor(locale, key, vars), m.outcome, forfeitLedgerOfReason(m.abandon_reason), m, forfeitLoserStatuses(m)),
    played_at: m.scheduled_at,
    tz: m.tz,
  }));
}

/** Who stood on each side, by entrant. An opponent is hidden by the one decision the club's own pages use (`maskPublicEntrantNames`:
 *  only somebody who turned their public name off, never a team), and, on this page alone, where one of them is under 16 (owner,
 *  2026-12-23): an organiser holds a child's name switch, so the child has not had the chance to say no. A partner goes by the same.
 *
 *  A match can be between two entries the player was in, their team then and their team now, so every entry has a name as an opponent. */
async function namesIn(
  matches: readonly SettledMatch[],
  divisions: ReadonlyMap<string, ShownDivision>,
  shown: readonly MyPerson[],
): Promise<{ sides: Map<string, ProfileSide>; opponents: Map<string, string | null> }> {
  const mine = new Set(matches.map((m) => m.entrant_id));
  const ids = [...new Set(matches.flatMap((m) => [m.entrant_id, m.opponent_id]))].filter((id) => id !== null);
  type Stored = { id: string; kind: "team" | "individual" | "pair"; display_name: string; division_id: string; team_id: string | null; members: number };
  const stored = await sql<Stored[]>`
    select e.id, e.kind, e.display_name, e.division_id, e.team_id,
           (select count(*)::int from entrant_members mates where mates.entrant_id = e.id) as members
    from entrants e where e.id in ${sql(ids)}`;
  const entrants = stored.map((e) => ({ id: e.id, display_name: e.display_name, kind: enteredKindOf({ ...e, ...divisions.get(e.division_id)! }) }));
  const people = await peopleIn(entrants.filter((e) => e.kind !== "team").map((e) => e.id));

  // What the club calls the player is never shown: a player entered on their own as a "team" is alone, not a team of that name.
  const listed = new Set(shown.map((p) => p.full_name.trim().toLowerCase()));
  const isTeam = (e: { kind: string; display_name: string }) => e.kind === "team" && !listed.has(e.display_name.trim().toLowerCase());

  const masked = await maskPublicEntrantNames(entrants, { youth: false, player_name_display: "full" });
  const withChild = new Set(people.filter((p) => p.under_16).map((p) => p.entrant_id));
  const opponents = new Map(masked.map((e) => [e.id, e.opted_out || withChild.has(e.id) || (mine.has(e.id) && !isTeam(e)) ? null : e.display_name]));

  const me = new Set(shown.map((p) => p.id));
  const partnersIn = (entrantId: string) =>
    people.filter((p) => p.entrant_id === entrantId && !me.has(p.person_id) && !p.opted_out && !p.under_16).map((p) => p.full_name);

  const sides = new Map(
    entrants.filter((e) => mine.has(e.id)).map((e): [string, ProfileSide] => {
      if (e.kind === "pair") return [e.id, { kind: "pair", partner: partnersIn(e.id).join(" / ") || null }];
      if (isTeam(e)) return [e.id, { kind: "team", name: e.display_name }];
      return [e.id, { kind: "alone" }];
    }),
  );
  return { sides, opponents };
}

interface Seat {
  entrant_id: string;
  person_id: string;
  full_name: string;
  opted_out: boolean;
  /** By any date of birth on record for them: theirs here, or one another club has on the same login. */
  under_16: boolean;
}

/** The people in these entries. Their dates of birth go no further than this. */
async function peopleIn(entrantIds: readonly string[]): Promise<Seat[]> {
  if (entrantIds.length === 0) return [];
  const rows = await sql<(Omit<Seat, "under_16"> & { births: string[] })[]>`
    select em.entrant_id, p.id as person_id, p.full_name, coalesce(p.consent ->> 'public_name' = 'false', false) as opted_out,
           array(select known.dob::text from persons known
                 where known.dob is not null and known.merged_into is null and (known.id = p.id or known.user_id = p.user_id)) as births
    from entrant_members em
    join persons p on p.id = em.person_id and p.merged_into is null
    where em.entrant_id in ${sql(entrantIds as string[])}
    order by p.full_name, p.id`;
  return rows.map(({ births, ...seat }) => ({ ...seat, under_16: births.some((dob) => consentLocked(dob)) }));
}
