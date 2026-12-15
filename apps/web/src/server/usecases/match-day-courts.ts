import "server-only";
// Match Day: which courts a competition lists (§7 "Which courts"; #93), and the rows that list is read from. ONE reader, so the
// board (match-day.ts `readBoard`) and the streaming desk's court list (court-streams.ts `listCourtStreams`) cannot disagree
// about the competition's courts: they used to read the rule over inputs of their own (the desk counted any match scheduled
// today, archived divisions included, in the organisation's zone; the board counts live divisions, each in its own zone), so the
// desk could miss a court the board listed, and "Show court QR" failed for it.
//
//  - `readCourtSet` is the first half of `readBoard`: the competition, its live divisions and their days, this competition's
//    matches of the day, and the court set read from them. `readBoard` goes on from there (holders, queues, closures).
//  - `competitionCourtIds` is the same read for a caller that wants only the ids.
//
// The set: the courts every live division PICKED (`eventCandidateCourts`; a division that picked none adds none, and an event that
// has said nothing at all lists every court), the courts of this competition's matches of the day, and the courts with a live
// stream link of its own. A match in play with no activity for 24 hours (`liveStaleSql`, #240) is on no court for this: it holds
// none (`notIdleSql`, match-day-call.ts), so it neither lists a court nor counts as "a match is on a court". A linked court stays
// on the list while it is linked, so it can still be stopped or unlinked (tv/screens.ts does the same for the hall TV).
import type postgres from "postgres";
import { HttpError } from "@/lib/errors";
import type { MatchDaySummary } from "@/lib/match-day/types";
import { resolveVenueTz } from "@/lib/tz";
import { liveStaleSql } from "@/server/engine-db/live-stale-sql";
import { eventCandidateCourts } from "./court-candidates";
import { dayTable, IN_PLAY, liveCallSql, todayIn } from "./match-day-call";
import { loadSettings, MOVABLE_STATUS } from "./schedule";

type Tx = postgres.TransactionSql;

export interface CompRow {
  id: string;
  name: string;
  slug: string;
  org_slug: string;
  org_tz: string | null;
}

interface DivisionRow {
  id: string;
  name: string;
  sport_key: string;
  required_court_tags: string[];
  tz: string | null;
}

/** One of this competition's matches, as the board reads it. Exported for the Match Day code's day read
 *  (match-day-code-view.ts, MD-1 Task 3), which lists the same rows. */
export interface FixtureRow {
  id: string;
  division_id: string;
  division_name: string;
  division_slug: string;
  sport_key: string;
  /** Its stage, for the round code: the board ranks a round against the whole stage (`readRounds`). */
  stage_id: string;
  stage_kind: string;
  stage_name: string;
  stage_status: string;
  status: string;
  court_id: string | null;
  scheduled_at: Date | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home: string | null;
  away: string | null;
  /** `fixtures.round_no` is NOT NULL (V214). */
  round_no: number;
  fixture_no: number;
  headline: string | null;
  /** `match_states.summary`, whole (jsonb). */
  summary: MatchDaySummary | null;
  started_at: Date | null;
  /** Its call's time while the call holds; null otherwise. */
  called_at: Date | null;
  /** `fixtures.finished_at` (V430/V432: stamped when the match enters the finished set, cleared when it leaves it). */
  finished_at: Date | null;
  /** In play with no activity for 24 hours (`liveStaleSql`): it holds no court and lists none. Never null. */
  idle: boolean;
}

/** A fixture's live call time (`liveCallSql`), as a scalar subquery: null when it has no call that still holds. */
export const liveCallOf = (tx: Tx, fixture: postgres.Fragment) => tx`
    (select fc.called_at from fixture_calls fc join fixtures g on g.id = fc.fixture_id
      where fc.fixture_id = ${fixture} and ${liveCallSql(tx)})`;

export interface CourtSet {
  comp: CompRow;
  tz: string;
  day: string;
  /** The competition's live (not archived) divisions. */
  liveDivisions: ReadonlySet<string>;
  /** Each live division's match length in minutes (`schedule_settings`). */
  minutesByDivision: Map<string, number>;
  /** This competition's matches, as the board reads them, picked by `which`. */
  readRows: (which: postgres.Fragment) => Promise<FixtureRow[]>;
  /** This competition's matches of the day: today's (each on its own division's day), in play, called, and - when asked for - the
   *  ready ones with no court yet. */
  rows: FixtureRow[];
  /** Court id -> the sport its noun comes from: the first division that picked it, else a match of the day on it. */
  sportOfCourt: ReadonlyMap<string, string>;
  /** The court set, in the organisation's venue and court order. */
  courtIds: string[];
  /** Every court of the organisation, in that order. */
  orgCourts: { id: string; venue_id: string; venue_name: string }[];
}

/**
 * The competition's court set and the rows it was read from. `noCourt` adds the "no court yet" arm to the rows (the board's;
 * it adds no court). `linkedCourts` are the courts with a live stream link of this competition (`liveCourtLinkIds`,
 * court-streams.ts, read before the tenant transaction: the table is sealed); they stay on the list. A caller that has none to
 * give lists no linked court the matches and picks do not.
 */
export async function readCourtSet(
  tx: Tx,
  competitionId: string,
  now: Date,
  opts: { noCourt: boolean; linkedCourts?: ReadonlySet<string> },
): Promise<CourtSet> {
  const [comp] = await tx<CompRow[]>`
    select c.id, c.name, c.slug, o.slug as org_slug, o.timezone as org_tz
      from competitions c join organizations o on o.id = c.org_id
     where c.id = ${competitionId}`;
  if (!comp) throw new HttpError(404, "competition not found");
  const tz = resolveVenueTz(null, comp.org_tz);
  const { day } = todayIn(tz, now); // the label: the organisation's day

  // The competition's live divisions, as `listDivisions` lists them (not archived; created_at, id), each with its candidate
  // courts, match length and day. An archived division is not in the competition any more (I1).
  const divisions = await tx<DivisionRow[]>`
    select d.id, d.name, d.sport_key, d.required_court_tags, ss.tz
      from divisions d left join schedule_settings ss on ss.division_id = d.id
     where d.competition_id = ${competitionId} and d.archived_at is null
     order by d.created_at, d.id`;
  const liveDivisions = new Set(divisions.map((d) => d.id));
  const compDays = divisions.map((d) => ({ division_id: d.id, ...todayIn(resolveVenueTz(d.tz, comp.org_tz), now) }));
  const minutesByDivision = new Map<string, number>();
  const pickedCourts: { id: string; courts: readonly string[]; requiredTags: readonly string[] }[] = [];
  for (const d of divisions) {
    const settings = await loadSettings(tx, d.id);
    minutesByDivision.set(d.id, settings.config.matchMinutes);
    pickedCourts.push({ id: d.id, courts: settings.config.courts, requiredTags: d.required_court_tags ?? [] });
  }

  // This competition's matches, as the board reads them, picked by `which`.
  const readRows = (which: postgres.Fragment) => tx<FixtureRow[]>`
    select f.id, f.division_id, d.name as division_name, d.slug as division_slug, d.sport_key,
           s.id as stage_id, s.kind as stage_kind, s.name as stage_name, s.status as stage_status,
           f.status, f.court_id, f.scheduled_at, f.home_entrant_id, f.away_entrant_id,
           h.display_name as home, a.display_name as away, f.round_no, f.fixture_no,
           ms.summary->>'headline' as headline, ms.summary,
           null::timestamptz as started_at,
           ${liveCallOf(tx, tx`f.id`)} as called_at,
           f.finished_at,
           ${liveStaleSql(tx, "f", "ms")} as idle
      from fixtures f
      join divisions d on d.id = f.division_id
      join stages s on s.id = f.stage_id
      left join entrants h on h.id = f.home_entrant_id
      left join entrants a on a.id = f.away_entrant_id
      left join match_states ms on ms.fixture_id = f.id
      left join ${dayTable(tx, compDays)} on w.division_id = f.division_id
     where d.competition_id = ${competitionId} and (${which})`;
  const rows = await readRows(tx`
    (f.scheduled_at >= w.day_from and f.scheduled_at < w.day_to)
      or f.status = ${IN_PLAY}
      or ${liveCallOf(tx, tx`f.id`)} is not null
      ${opts.noCourt
        ? tx`or (f.status = ${MOVABLE_STATUS} and f.court_id is null and w.division_id is not null
                 and (f.scheduled_at is null or f.scheduled_at < w.day_to))`
        : tx``}`);

  // The court set: the courts this event uses (#93). The courts every live division PICKED (a division that picked none adds
  // none: `eventCandidateCourts`, which says when nothing is known and every court is listed), every court one of their matches
  // of the day is on, and every court with a live stream link. A match of an archived division in play (read above) adds no
  // court of its own and holds none; an idle one (in play, no activity for 24 hours) neither lists a court nor counts as a match
  // on one - it holds nothing, so the court it was left on is free to be listed or not like any other.
  const matchRows = rows.filter((r) => r.court_id !== null && !r.idle && liveDivisions.has(r.division_id));
  const matchCourts = matchRows.flatMap((r) => (r.court_id === null ? [] : [r.court_id]));
  const pickedBy = await eventCandidateCourts(tx, pickedCourts, matchCourts.length > 0);
  const sportOfDivision = new Map(divisions.map((d) => [d.id, d.sport_key]));
  // A court's noun comes from its first division's sport; a court on the list only for a match of the day has that match's.
  const sportOfCourt = new Map([...pickedBy].map(([courtId, divisionId]) => [courtId, sportOfDivision.get(divisionId)!]));
  for (const r of matchRows) if (r.court_id !== null && !sportOfCourt.has(r.court_id)) sportOfCourt.set(r.court_id, r.sport_key);
  const onBoard = new Set([...pickedBy.keys(), ...matchCourts, ...(opts.linkedCourts ?? [])]);
  const orgCourts = await tx<{ id: string; venue_id: string; venue_name: string }[]>`
    select c.id, v.id as venue_id, v.name as venue_name from courts c join venues v on v.id = c.venue_id
     order by v.sort, v.name, c.sort, c.name, c.id`;
  const courtIds = orgCourts.filter((c) => onBoard.has(c.id)).map((c) => c.id);
  if (courtIds.length !== onBoard.size) throw new Error("match-day: a board court is not one of the organisation's courts");
  return { comp, tz, day, liveDivisions, minutesByDivision, readRows, rows, sportOfCourt, courtIds, orgCourts };
}

/** The competition's court ids: `readCourtSet`'s, for a caller that wants only those (the streaming desk's court list). */
export async function competitionCourtIds(
  tx: Tx,
  competitionId: string,
  now: Date,
  linkedCourts: ReadonlySet<string>,
): Promise<string[]> {
  return (await readCourtSet(tx, competitionId, now, { noCourt: false, linkedCourts })).courtIds;
}
