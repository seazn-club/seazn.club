import "server-only";
// The PUBLIC read model behind a hall TV link (`/tv/{code}`): what one court's screen shows, and what the wall of a competition
// shows (hall TV court screens, plan Task 2; spec §5.2, §5.5, §5.6, §6, §6b).
//
// THE DOOR. A code is the credential and the link's own row is the scope: no org session exists here, so everything is read
// through the owner connection, pinned to the link's competition (and, for a court, its court; courts are org-level, so a court
// alone would also hold another competition's matches). The org pin is on the competition and on a quick match's row, the two
// places a corrupt link could cross orgs: every other row is reached THROUGH those (a court by the link's composite foreign key
// `(court_id, org_id)`, a division by its competition, a fixture by its division). A code that resolves to nothing
// (unknown, malformed, revoked, wrong kind, deleted, or pointing at an archived competition or court) answers the neutral
// `unavailable` view, which carries none of the org's data and cannot tell the cases apart.
//
// WHY BASE TABLES, NOT THE PUBLIC VIEWS. `public_fixtures_v` shows public and unlisted competitions only and carries no
// court; a quick match is a PRIVATE competition of the system org, so the public door answers nothing for it (the spec's §6
// open item, witnessed by `__tests__/court-view.test.ts`). The precedent for an owner-connection read behind a public door is
// the relay's page facts (`server/overlay/page-facts.ts`). The privacy the public door gives (youth masking, a person's opt-out)
// is applied here through the SAME mask the public pages use (`maskPublicEntrantNames`).
//
// WHAT A COURT SHOWS, in order, from the court's matches (never another court's, never a ticker, never a countdown):
//   1. the match IN PLAY. A court holds one at a time; two is bad data, and the EARLIEST KICK-OFF is shown alone (§6b). The
//      kick-off is the match's last active `core.start` (`kickoffsOf`: `fixtures` has no such column, and `scheduled_at` is a plan).
//      A match idle for 24 hours is NOT in play here (#240, `live_stale`: the public pages' rule, asked of the same SQL, see
//      `liveStaleSql`): it is never the live match of a court, a wall tile or the channel's list, and it hides nothing, so a court
//      whose only match in play is stale shows what comes next, or its day-over screen, never a dead "live";
//   2. else the NEXT match not yet played, by `scheduled_at` (a match with no time sorts last), then the stage and round order;
//      on an organiser's court or wall, only a match planned for TODAY (THE DAY GATE, below);
//   3. else, nothing left to play today: the standings. A court with no match at all is "up next" with nothing, not an error.
//      A quick match whose every match is Not played is over, not empty: its screen is the standings (hall TV task 10 re-review,
//      owner 2026-12-07), so its read counts the Not played matches (`notPlayed`); they are never shown, never up next, never
//      scored. An organiser's court counts none of them (a court whose day was all cancelled holds no match).
// THE DAY GATE (owner ruling 2026-12-07, hall TV Task 3 review G1). An organiser's screen offers as "up next" (and so for its
// scoring QR) only a match planned within its own division's local day at `now`: Match Day's "today" (`divisionDays`, the
// division's venue zone, else the organisation's, else UTC, the zone the competition desk reads the same day in). Tomorrow's
// first match is not up next tonight, a match with no planned time is never up next, and an unplayed match from an earlier day
// is not either. A match IN PLAY shows whatever its planned day (a match across midnight stays on the screen). A quick match has
// no schedule and is exempt. The day rolling over is a clock event nothing pushes, so each view carries `nextRefreshAt`: the end of
// that same day, in that same zone (earliest over the divisions the screen shows), for the screen to look again at.
// Not a match, so never shown and never counted: a cancelled one, a bye line or a stored void line (`byeLineSql`,
// `storedVoidLineSql`: a bracket's bye is no match and a double elimination's draw-dead line is no match), one of an archived
// division, and one of a division still in `setup`. THE PUBLISH GATE: a division in setup has published no schedule (the public
// view, `public_fixtures_v` V499, nulls its times, courts and officials, and the relay's page facts do the same), and a court
// board is a schedule, so a court acts idle for such a division until it is published. A quick match is not held by it: its
// division is `active` from creation (`startDivisionInTx`), so the one rule serves both (pinned in the quick-match tests).
// A quick match also expires (`quick_matches.expires_at`; a saved one carries none), and an expired one opens nothing.
// THE TIME UP NEXT (Task 6b). The "up next" screen names WHEN the match is planned, never a countdown: `nextAt` is that match's
// `scheduled_at` (an absolute instant, ISO) and `timeZone` the zone the day gate read it in (the division's venue zone, else the
// organisation's, else UTC), for the screen to print as a wall-clock time. Only a match the day gate let through carries one, so it
// is always today's; a quick match has no schedule and no zone, so it carries neither (no clock is ever guessed).
// THE TABLE (Task 6b). A court whose day is over carries the compact standings table of the last table-stage match planned on the
// COURT'S DAY (the same day gate as up next: a quick match, which has no day, takes any), whether played or not
// (`./standings.ts`); no table-stage match today means no table, and the screen keeps its message. The wall's cells never carry
// one (a cell is too small to draw one).
// THE HALL TV CHANNEL (`./channel/view.ts`) asks two things of this module, so that it and the court screens cannot disagree:
// `liveCourtMatches` (a match in play, described as a court describes it, under the same publish gate) and `tvTodayOf` (THE DAY
// GATE itself, which the court and wall doors read too).
import { contrastRatio } from "@/lib/contrast";
import { sql, withTenant } from "@/lib/db";
import { hasFeature } from "@/lib/entitlements";
import { servingSide } from "@/lib/public-site";
import { closedGames, scoreLevels, type ClosedGame, type ScoreLevels } from "@/lib/score/levels";
import { isLiveFixture } from "@/lib/live-staleness";
import { countsTimeSinceStart } from "@/lib/sport-clock";
import { resolveVenueTz } from "@/lib/tz";
import { resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";
import { kickoffsOf, type Kickoff } from "@/server/engine-db/kickoff";
import { servingSideOf, sportReadsServe } from "@/server/engine-db/serving";
import { liveStaleSql } from "@/server/engine-db/live-stale-sql";
import { byeLineSql, storedVoidLineSql } from "@/server/engine-db/system-bye-sql";
import { log } from "@/server/logger";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import { divisionDays, todayIn } from "@/server/usecases/match-day-call";
import { courtNamesById } from "@/server/usecases/schedule/board";
import { resolveTvCode, type TvLink } from "./links";
import { tvClockOf, type TvClockFacts } from "./match-clock";
import { presentingSponsorOf } from "./sponsor";
import { tvStandingsOf, TV_TABLE_KINDS, type TvStandings } from "./standings";

export type CourtState = "live" | "upnext" | "standings" | "unavailable";
/** The score as levels (`scoreLevels`: sets won, the middle level, the live level) plus the COMPLETED games in play order
 *  (`closedGames`), for the badminton design's set-history pill ("Game 1 21-17 | Game 2 in play"). `closed` is always present
 *  (an empty list before the first game ends), never absent. */
export type TvLevels = ScoreLevels & { closed: readonly ClosedGame[] };
/** `name` is already masked by the division's policy. `colour` is a team's own colour that clears 4.5:1 on the sport's board, else
 *  null (the design then uses its fixed side tones). */
export type Side = { name: string; colour: string | null };
export type CourtMatch = {
  fixtureId: string;
  divisionId: string;
  sides: [Side, Side];
  /** The side due to serve, 0 home / 1 away: only where the sport has a serve reader and says; null otherwise, never guessed. */
  serving: 0 | 1 | null;
  /** A set sport's sets (and the open game/set), as the engine publishes them; null for a sport with no set table. */
  levels: TvLevels | null;
  /** Each side's headline figure, as the engine's summary gives it; null before the engine has published one. */
  lines: [string, string] | null;
  status: "in_play" | "scheduled";
  /** Whole seconds since kick-off, counting UP; null when the match is not in play, has no recorded kick-off, or is in a sport
   *  whose screen shows no time since the start (`countsTimeSinceStart`). */
  elapsed: number | null;
  /** The sport's OWN match clock, for a sport that has one (`./match-clock.ts`): null before it is started, for a match not in
   *  play, for every other sport, and on a wall cell. */
  clock: TvClockFacts | null;
};
/** The lockup of a screen's bottom strip: who the competition is presented by (`./sponsor.ts` says who, and what each field has been
 *  checked for). `colour` is the org's brand colour as a hex colour, or null; `logoUrl` an http(s) address or a site path, or null. */
export type CourtSponsor = { name: string; logoUrl: string | null; colour: string | null };
export type CourtView = {
  state: CourtState;
  sportKey: string;
  courtName: string;
  match: CourtMatch | null;
  /** The org's `realtime` entitlement for this competition: push when on, the poll when off (`use-tv-live.ts`). */
  realtime: boolean;
  palette: { sportKey: string };
  /** `enabled` mirrors the link; `fixtureId` is set only while it is on AND the match shown can be scored (live, or up next with
   *  both seats seated). The URL itself is minted by the caller. */
  scoringQr: { enabled: boolean; fixtureId: string | null };
  /** The competition this court belongs to (empty on an unavailable view): the division door's key, with `divisionIds`, for the
   *  screen's push on a reschedule. */
  competitionId: string;
  /** The divisions this court plays, which the screen listens to for a change. */
  divisionIds: string[];
  /** The next instant (ISO) this answer can change by the CLOCK alone: the next local midnight, in the zone the day gate reads
   *  (header), earliest over the divisions this court plays. The day rolling over sends no push, so the screen re-reads then. Null
   *  where nothing is day-gated (a quick match) or the court holds no match. */
  nextRefreshAt: string | null;
  /** The planned start (ISO instant) of the match up next, set only on the "up next" state for an organiser's match the day gate let
   *  through (so always today's, in `timeZone`); null otherwise, and always for a quick match (no schedule, no zone). */
  nextAt: string | null;
  /** The IANA zone `nextAt` is read on a clock in: the zone the day gate used for that match's division. Null exactly when `nextAt` is. */
  timeZone: string | null;
  /** The compact table of the division the court played, set only on the "standings" state of a court with a table-stage match
   *  (league, group, Swiss), never on a wall cell; null otherwise (a knockout has no table: the screen keeps its message). */
  standings: TvStandings | null;
  /** Who the competition is presented by, or null (none, a quick match, a wall's cell, a link that opens nothing). A court's own screen
   *  carries it for its bottom strip; on a wall it is the wall's (`WallView.sponsor`), never a cell's. */
  sponsor: CourtSponsor | null;
};
export type WallView = {
  state: "ready" | "unavailable";
  courts: CourtView[];
  /** The competition this wall is of (empty on an unavailable wall): the division door's key for the screen's push. */
  competitionId: string;
  competitionName: string;
  realtime: boolean;
  divisionIds: string[];
  /** As `CourtView.nextRefreshAt`, earliest over the courts shown. */
  nextRefreshAt: string | null;
  /** The wall's bottom strip: who the competition is presented by, or null. Carried even when no court holds a match. */
  sponsor: CourtSponsor | null;
};

/** WCAG 2.x text contrast, the line a team colour must clear against the board it is painted on. */
const MIN_CONTRAST = 4.5;

/** Whether `colour` may paint on `boardColour`: true only for two hex colours at 4.5:1 or better. Total: anything that is not a hex
 *  colour (organiser data can be a number, junk or missing) is false, never a throw. */
export function passesContrast(colour: string, boardColour: string): boolean {
  if (typeof colour !== "string" || typeof boardColour !== "string") return false;
  try {
    return contrastRatio(colour, boardColour) >= MIN_CONTRAST;
  } catch {
    return false;
  }
}

/** The neutral view of a link that opens nothing. A FRESH object each time: a caller that mutates what it was handed (a route
 *  adding a field, a test) must not change the next caller's answer. */
const unavailable = (): CourtView => ({
  state: "unavailable",
  sportKey: "generic",
  courtName: "",
  match: null,
  realtime: false,
  palette: { sportKey: "generic" },
  scoringQr: { enabled: false, fixtureId: null },
  competitionId: "",
  divisionIds: [],
  nextRefreshAt: null,
  nextAt: null,
  timeZone: null,
  standings: null,
  sponsor: null,
});
const unavailableWall = (): WallView => ({
  state: "unavailable",
  courts: [],
  competitionId: "",
  competitionName: "",
  realtime: false,
  divisionIds: [],
  nextRefreshAt: null,
  sponsor: null,
});
/** The two neutral views, for the public view door (`view-endpoint.ts`), which answers EVERY link that opens nothing with one JSON. */
export { unavailable as unavailableCourtView, unavailableWall as unavailableWallView };

// ── what a link points at ───────────────────────────────────────────────────────────────────────────────────────────────

/** `orgTz` is the organisation's zone (`organizations.timezone`), read for an organiser's link: the day gate's fallback zone. */
type Scope = { orgId: string; competitionId: string; competitionName: string; orgTz: string | null };

/** The competition a link may read, or null. The org of the link must be the org of the competition (and of the court): the managing
 *  doors can never write a link that disagrees, so a disagreement is a corrupt row, and this door reads nothing for it. A quick
 *  match reads only while it is alive: the same rule as its home (`resolveQuickMatchToken`), where a NULL expiry is a saved match,
 *  alive, and a bare `expires_at > now()` would kill every saved link. */
async function competitionOf(link: TvLink): Promise<Scope | null> {
  if (link.quickMatchId !== null) {
    const [row] = await sql<{ id: string; name: string }[]>`
      select c.id, c.name
        from quick_matches q
        join competitions c on c.id = q.competition_id and c.org_id = q.org_id
       where q.id = ${link.quickMatchId} and q.org_id = ${link.orgId}
         and (q.expires_at is null or q.expires_at > now())`;
    return row ? { orgId: link.orgId, competitionId: row.id, competitionName: row.name, orgTz: null } : null;
  }
  if (link.competitionId === null) return null;
  const [row] = await sql<{ id: string; name: string; timezone: string | null }[]>`
    select c.id, c.name, o.timezone from competitions c join organizations o on o.id = c.org_id
     where c.id = ${link.competitionId} and c.org_id = ${link.orgId} and c.status <> 'archived'`;
  return row ? { orgId: link.orgId, competitionId: row.id, competitionName: row.name, orgTz: row.timezone } : null;
}

type Row = {
  id: string;
  division_id: string;
  court_id: string | null;
  status: string;
  /** The seats, as read WITH the status: a view's state, its match's status and its seats come from this one read. */
  home: string | null;
  away: string | null;
  scheduled_at: Date | null;
  round_no: number;
  seq_in_round: number;
  stage_seq: number;
  sport_key: string;
  division_name: string;
  /** The match's place in its stage, read to pick the table a finished court shows (`./standings.ts`). */
  stage_id: string | null;
  pool_id: string | null;
  stage_kind: string | null;
  /** In play, but its state row was last written over 24 hours ago (`liveStaleSql`): not live. Read with the status, so a row's
   *  state and its staleness come from this one read. */
  live_stale: boolean;
};

/** The competition's matches that count: matches (no bye or void line), not cancelled, in a division that is neither archived nor
 *  still in setup (the publish gate in the header). `notPlayed` keeps the cancelled ones too (a quick match's Not played, step 3 in
 *  the header): `choose` never shows one, so they only tell a court that its matches are over. `courtId` narrows to one court;
 *  `placed` keeps only matches that sit on some court (the wall). Both only NARROW the read (this door is polled by every TV): the
 *  per-court grouping in `viewsOf` is what decides which match is on which court, so a read that dropped them would still be right. */
async function matchesOf(
  scope: Pick<Scope, "orgId" | "competitionId">,
  filter: { courtId: string } | { placed: true } | { all: true } | { inPlayOf: readonly string[] },
  notPlayed = false,
): Promise<Row[]> {
  // `inPlayOf` is the channel's, and unlike the other two it decides what is shown (nothing filters again after it). No link row
  // was read to reach it, so it pins the competition to the organisation here.
  const where =
    "courtId" in filter
      ? sql`and f.court_id = ${filter.courtId}`
      : "placed" in filter
        ? sql`and f.court_id is not null`
        : "inPlayOf" in filter
          ? sql`and f.status = 'in_play' and not ${liveStaleSql(sql, "f", "ms")} and d.id = any(${[...filter.inPlayOf]}::uuid[])
                and exists (select 1 from competitions c where c.id = d.competition_id and c.org_id = ${scope.orgId})`
          : sql``;
  const counted = notPlayed ? sql`true` : sql`f.status <> 'cancelled'`;
  return sql<Row[]>`
    select f.id, f.division_id, f.court_id, f.status, f.home_entrant_id as home, f.away_entrant_id as away, f.scheduled_at, f.round_no, f.seq_in_round,
           coalesce(s.seq, 0) as stage_seq, d.sport_key, d.name as division_name, f.stage_id, f.pool_id, s.kind as stage_kind,
           ${liveStaleSql(sql, "f", "ms")} as live_stale
      from fixtures f
      join divisions d on d.id = f.division_id and d.competition_id = ${scope.competitionId} and d.archived_at is null
                        and d.status <> 'setup'
      left join stages s on s.id = f.stage_id
      left join match_states ms on ms.fixture_id = f.id
     where ${counted} and not ${byeLineSql(sql, "f")} and not ${storedVoidLineSql(sql, "f")} ${where}`;
}

// ── what a court shows ──────────────────────────────────────────────────────────────────────────────────────────────────

/** An organiser's competition's day at `now` (THE DAY GATE, header), asked per division. */
export interface TvToday {
  /** Whether `at` lies in the division's own local day, [from, to). No planned time, or a division the read did not return, is
   *  not today's: the gate fails closed. */
  isToday(divisionId: string, at: Date | null): boolean;
  /** The division's local date and the zone it is read in: it changes exactly when what `isToday` answers can. */
  dayKey(divisionId: string): string;
  /** The zone the division's day is read in; the organisation's, else UTC, for a division the read did not return. */
  timeZone(divisionId: string): string;
  /** The instant (ISO) the earliest of those divisions' days ends, i.e. when an answer about them next changes by the clock
   *  alone; null for none. */
  rollsAt(divisionIds: readonly string[]): string | null;
}

/** The day of an organiser's competition at `now`, read by Match Day's authority (`divisionDays`: the division's venue zone, else
 *  the organisation's, else UTC). The day ends at the very `to` the gate compares against, so the instant a screen must look
 *  again is never recomputed. */
export async function tvTodayOf(competitionId: string, orgTz: string | null, now: Date): Promise<TvToday> {
  const days = new Map(
    (await sql.begin((tx) => divisionDays(tx, orgTz, now, tx`d.competition_id = ${competitionId}`))).map((d) => [d.division_id, d]),
  );
  const timeZone = (divisionId: string): string => days.get(divisionId)?.tz ?? resolveVenueTz(null, orgTz);
  return {
    isToday: (divisionId, at) => {
      const day = days.get(divisionId);
      return at !== null && day !== undefined && at >= day.from && at < day.to;
    },
    dayKey: (divisionId) => `${todayIn(timeZone(divisionId), now).day}@${timeZone(divisionId)}`,
    timeZone,
    rollsAt: (divisionIds) => {
      const ends = divisionIds.flatMap((id) => {
        const day = days.get(id);
        return day === undefined ? [] : [day.to.getTime()];
      });
      return ends.length === 0 ? null : new Date(Math.min(...ends)).toISOString();
    },
  };
}

type RowOrder = (a: Row, b: Row) => number;

const byId: RowOrder = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byPlan: RowOrder = (a, b) => a.stage_seq - b.stage_seq || a.round_no - b.round_no || a.seq_in_round - b.seq_in_round || byId(a, b);

/** Earliest `scheduled_at` first, a match with no time last, then `then`. */
const byTimeThen =
  (then: RowOrder): RowOrder =>
  (a, b) => {
    const ta = a.scheduled_at === null ? Number.POSITIVE_INFINITY : a.scheduled_at.getTime();
    const tb = b.scheduled_at === null ? Number.POSITIVE_INFINITY : b.scheduled_at.getTime();
    return ta === tb ? then(a, b) : ta < tb ? -1 : 1;
  };
const byScheduled = byTimeThen(byPlan);

/** The earliest kick-off first (a match in play with none recorded sorts after every one that has), then `then`. */
const byKickoffThen =
  (kickoffs: ReadonlyMap<string, Kickoff>, then: RowOrder): RowOrder =>
  (a, b) => {
    const ka = kickoffs.get(a.id)?.key;
    const kb = kickoffs.get(b.id)?.key;
    if (ka !== kb) return ka === undefined ? 1 : kb === undefined ? -1 : ka < kb ? -1 : 1;
    return then(a, b);
  };

type Chosen = { state: "live" | "upnext" | "standings"; row: Row | null; sportKey: string };

/** One court's pick from its matches (an organiser's read has no cancelled one; a quick match's Not played ones are in, and only
 *  count: a cancelled match is neither in play nor scheduled). `kickoffs` covers every in-play match of the batch; `today` is the day
 *  gate (null: none, a quick match). */
function choose(rows: readonly Row[], kickoffs: ReadonlyMap<string, Kickoff>, today: ((r: Row) => boolean) | null): Chosen {
  const ordered = [...rows].sort(byPlan);
  const sportKey = ordered[0]?.sport_key ?? "generic";
  const live: Row[] = [];
  const queued: Row[] = [];
  for (const r of rows) {
    // A match idle for 24 hours is in play on its row but not on a screen: it is neither the live match nor a queued one, so it hides
    // the next match from nobody (a court left with only it is "standings", the day-over state).
    if (isLiveFixture(r)) live.push(r);
    if (r.status === "scheduled" && (today === null || today(r))) queued.push(r);
  }
  if (live.length > 0) {
    const row = [...live].sort(byKickoffThen(kickoffs, byPlan))[0]!;
    return { state: "live", row, sportKey: row.sport_key };
  }
  if (queued.length > 0) {
    const row = [...queued].sort(byScheduled)[0]!;
    return { state: "upnext", row, sportKey: row.sport_key };
  }
  // Nothing left to play today (every match over, or the rest on another day), or the court holds none: no match to show.
  return { state: rows.length > 0 ? "standings" : "upnext", row: null, sportKey };
}

type EntrantRead = { id: string; kind: string; display_name: string; colour: string | null };
/** What the second read adds to a chosen row: the division's name policy and the engine's summary (content, never state). */
type Detail = {
  fixtureId: string;
  youth: boolean;
  player_name_display: string | null;
  summary: unknown;
  /** The three the match's own clock is stored under (`./match-clock.ts`). */
  last_seq: number | null;
  rules_version: number;
  module_version: string;
};

/** The stored team colour (`team_display_v.colors.home_primary`, never `.primary`: nothing writes that), or null. Only a team
 *  entrant has a `team_id`, so only a team reads one: an individual or a pair joins no `team_display_v` row. */
function homePrimary(colors: unknown): string | null {
  if (typeof colors !== "object" || colors === null) return null;
  const primary = (colors as { home_primary?: unknown }).home_primary;
  return typeof primary === "string" && primary !== "" ? primary : null;
}

/** The levels with the completed games, or null for a sport with no set table (`scoreLevels` and `closedGames` read the one table).
 *  Exported for the staff gallery (`./gallery.ts`), so its sample matches read a summary exactly as a screen does. */
export function levelsOf(summary: unknown): TvLevels | null {
  const levels = scoreLevels(summary);
  return levels === null ? null : { ...levels, closed: closedGames(summary) };
}

async function serveOf(fixtureId: string, sportKey: string, summary: unknown): Promise<0 | 1 | null> {
  // The nested kernel (tennis) publishes its server in the summary; a set sport's is the engine's own reading of the rally order.
  let side = servingSide(summary);
  if (side === null && sportReadsServe(sportKey)) {
    try {
      side = await sql.begin((tx) => servingSideOf(tx, fixtureId));
    } catch (err) {
      log.warn({ err, fixtureId }, "tv court view: serve fold failed; serving left unknown");
    }
  }
  return side === "home" ? 0 : side === "away" ? 1 : null;
}

/** The matches of `chosen` as they read on a screen: masked names, usable colours, the engine's own score and server. The match's
 *  status and seats are the CHOSEN ROW's (the read that decided the court's state), never re-read, so a fixture that changes
 *  between the two reads cannot give a state that disagrees with its match. A chosen fixture the second read no longer finds (it
 *  was deleted in between) is absent from the answer, and the caller degrades the court to "up next" with nothing. */
async function describeMatches(
  chosen: readonly Row[],
  now: Date,
  kickoffs: ReadonlyMap<string, Kickoff>,
  withClock: boolean,
): Promise<Map<string, { match: CourtMatch; seated: boolean }>> {
  const out = new Map<string, { match: CourtMatch; seated: boolean }>();
  if (chosen.length === 0) return out;
  const details = new Map(
    (
      await sql<Detail[]>`
        select f.id as "fixtureId", d.youth, d.player_name_display, ms.summary, ms.last_seq, f.rules_version, d.module_version
          from fixtures f
          join divisions d on d.id = f.division_id
          left join match_states ms on ms.fixture_id = f.id
         where f.id in ${sql(chosen.map((r) => r.id))}`
    ).map((d) => [d.fixtureId, d]),
  );
  const entrantIds = [...new Set(chosen.flatMap((r) => [r.home, r.away]).filter((x): x is string => x !== null))];
  const entrants =
    entrantIds.length === 0
      ? []
      : await sql<(Omit<EntrantRead, "colour"> & { division_id: string; colors: unknown })[]>`
          select e.id, e.kind, e.display_name, e.division_id, t.colors
            from entrants e
            left join team_display_v t on t.team_id = e.team_id
           where e.id in ${sql(entrantIds)}`;
  // One mask per division (a division's entrants share its policy). A team is never masked: the mask itself bypasses kind = 'team'.
  const read = new Map<string, EntrantRead>();
  for (const divisionId of new Set(chosen.map((r) => r.division_id))) {
    const policy = details.get(chosen.find((r) => r.division_id === divisionId)!.id);
    if (policy === undefined) continue;
    const inDivision = entrants.filter((e) => e.division_id === divisionId);
    const masked = await maskPublicEntrantNames(
      inDivision.map((e) => ({ id: e.id, kind: e.kind, display_name: e.display_name })),
      { youth: policy.youth, player_name_display: policy.player_name_display },
    );
    for (const m of masked) {
      const source = inDivision.find((e) => e.id === m.id)!;
      read.set(m.id, { id: m.id, kind: m.kind, display_name: m.display_name, colour: homePrimary(source.colors) });
    }
  }
  for (const row of chosen) {
    const d = details.get(row.id);
    if (d === undefined) continue;
    const board = resolveSportPalette(row.sport_key).board;
    const side = (entrantId: string | null): Side => {
      const e = entrantId === null ? undefined : read.get(entrantId);
      return { name: e?.display_name ?? "—", colour: e?.colour != null && passesContrast(e.colour, board) ? e.colour : null };
    };
    const inPlay = row.status === "in_play";
    const kick = kickoffs.get(row.id);
    const perSide = (d.summary as { perSide?: { entrantId?: unknown; line?: unknown }[] } | null)?.perSide;
    const lineOf = (entrantId: string | null): string | null => {
      const found = entrantId === null ? undefined : perSide?.find((p) => p.entrantId === entrantId);
      return typeof found?.line === "string" ? found.line : null;
    };
    const [homeLine, awayLine] = [lineOf(row.home), lineOf(row.away)];
    out.set(row.id, {
      match: {
        fixtureId: row.id,
        divisionId: row.division_id,
        sides: [side(row.home), side(row.away)],
        serving: inPlay ? await serveOf(row.id, row.sport_key, d.summary) : null,
        levels: levelsOf(d.summary),
        lines: homeLine !== null && awayLine !== null ? [homeLine, awayLine] : null,
        status: inPlay ? "in_play" : "scheduled",
        elapsed: inPlay && kick !== undefined && countsTimeSinceStart(row.sport_key) ? Math.max(0, Math.floor((now.getTime() - kick.at.getTime()) / 1000)) : null,
        clock: inPlay && withClock ? await tvClockOf(row.id, row.sport_key, { lastSeq: d.last_seq, rulesVersion: d.rules_version, moduleVersion: d.module_version }) : null,
      },
      // Both seats held by an entrant: a bracket's TBD seat is a match nobody can score yet.
      seated: row.home !== null && row.away !== null,
    });
  }
  return out;
}

/** Latest planned first-to-last: a match with no planned time has no place in the day, so it sorts BEFORE every timed one. */
const byPlannedTime = (a: Row, b: Row): number => {
  const ta = a.scheduled_at === null ? Number.NEGATIVE_INFINITY : a.scheduled_at.getTime();
  const tb = b.scheduled_at === null ? Number.NEGATIVE_INFINITY : b.scheduled_at.getTime();
  return ta === tb ? byPlan(a, b) : ta < tb ? -1 : 1;
};

/** The rows a court's day-over table is picked from: TODAY's (the day gate that decides what is up next), so a league planned for
 *  tomorrow, or played yesterday, never stands in for the day that just ended. A quick match has no day: all its rows. */
function todaysOf(rows: readonly Row[], day: TvToday | null): readonly Row[] {
  return day === null ? rows : rows.filter((r) => day.isToday(r.division_id, r.scheduled_at));
}

/** The day-over table, or none: a standings read that fails is no table (the court's message), logged by ids alone, never a failed
 *  screen for a poll nobody is standing at (as `serveOf` leaves a serve unknown). */
async function tableOf(pick: Row | null): Promise<TvStandings | null> {
  try {
    return await tvStandingsOf(pick);
  } catch (err) {
    log.warn(
      { err, divisionId: pick?.division_id ?? null, stageId: pick?.stage_id ?? null, poolId: pick?.pool_id ?? null },
      "tv court view: standings read failed; the table is left off",
    );
    return null;
  }
}

/** The LAST planned table-stage match among `rows`: the stage and pool whose table the court shows when its day is over. The caller
 *  passes the rows of the court's DAY (`todaysOf`; every row for a quick match, which has no day), so a match of another day never
 *  picks the table. Null when none of them is a table-stage match (a knockout alone is no table). */
function lastTableMatch(rows: readonly Row[]): Row | null {
  const tables = rows.filter((r) => r.stage_kind !== null && TV_TABLE_KINDS.has(r.stage_kind));
  return tables.length === 0 ? null : [...tables].sort(byPlannedTime).at(-1)!;
}

type CourtRef = { id: string | null; name: string };

/** One view per court of `courts`, from `rows` (the matches of those courts). `scoringQr` is the link's own flag; `day` the day
 *  (null for a quick match: no gate, no instant to re-read at); `courtBoard` whether these are a court screen's views or a wall's
 *  cells: only a board carries a finished court's table and a match's own clock. */
async function viewsOf(
  scoringQr: boolean,
  competitionId: string,
  realtime: boolean,
  courts: readonly CourtRef[],
  rows: readonly Row[],
  now: Date,
  day: TvToday | null,
  courtBoard: boolean,
): Promise<CourtView[]> {
  const kickoffs = await kickoffsOf(
    sql,
    rows.filter((r) => r.status === "in_play").map((r) => r.id),
  );
  const gate = day === null ? null : (r: Row) => day.isToday(r.division_id, r.scheduled_at);
  const picks = courts.map((c) => {
    const mine = rows.filter((r) => (c.id === null ? true : r.court_id === c.id));
    return { court: c, mine, pick: choose(mine, kickoffs, gate) };
  });
  const matches = await describeMatches(
    picks.flatMap((p) => (p.pick.row === null ? [] : [p.pick.row])),
    now,
    kickoffs,
    courtBoard,
  );
  // The table of a court whose day is over: its own read, only for a court in the standings state that was asked for one.
  const tables = await Promise.all(
    picks.map(({ mine, pick: p }) => (courtBoard && p.state === "standings" ? tableOf(lastTableMatch(todaysOf(mine, day))) : Promise.resolve(null))),
  );
  return picks.map(({ court, mine, pick: p }, index) => {
    const found = p.row === null ? undefined : matches.get(p.row.id);
    const match = found?.match ?? null;
    // A court is "live" or "up next" only with a match to show: if the chosen one vanished between the reads, it reads "up next"
    // with nothing for this poll (never "live" with no match).
    const state = p.row !== null && found === undefined ? "upnext" : p.state;
    const divisionIds = [...new Set(mine.map((r) => r.division_id))];
    // The time up next: the day gate let this match through, so it is today's; read in the zone that gate used. A quick match has
    // no day (no gate, no zone), so it has no time: nothing is guessed.
    const plannedAt = state === "upnext" && found !== undefined && p.row !== null ? p.row.scheduled_at : null;
    const zone = plannedAt !== null && day !== null && p.row !== null ? day.timeZone(p.row.division_id) : null;
    // An instant is offered only WITH the zone to read it in: the two arrive together or not at all.
    const when = plannedAt !== null && zone !== null ? { at: plannedAt.toISOString(), zone } : null;
    return {
      state,
      sportKey: p.sportKey,
      courtName: court.name,
      match,
      realtime,
      palette: { sportKey: p.sportKey },
      // Offered only while the switch is on and the match shown can be scored from a phone: in play, or the next one with both
      // seats held. A finished court (the standings) offers nothing.
      scoringQr: {
        enabled: scoringQr,
        fixtureId: scoringQr && p.row !== null && found !== undefined && (p.row.status === "in_play" || found.seated) ? p.row.id : null,
      },
      competitionId,
      divisionIds,
      nextRefreshAt: day?.rollsAt(divisionIds) ?? null,
      nextAt: when === null ? null : when.at,
      timeZone: when === null ? null : when.zone,
      standings: state === "standings" ? (tables[index] ?? null) : null,
      // The lockup is the competition's, read once by the door that holds the scope (`getCourtView`, `getWallView`); a cell never has it.
      sponsor: null,
    };
  });
}

// ── the channel's live list ─────────────────────────────────────────────────────────────────────────────────────────────

/** A match in play as the hall TV channel lists it. `courtName` is the venue-qualified label the channel's other lists print
 *  (`courtNamesById`), "" for a match on no court. */
export interface ChannelLive {
  match: CourtMatch;
  sportKey: string;
  courtName: string;
  divisionName: string;
}

/** Every match in play of the named divisions of one competition, described as a court screen describes it (masked names, the
 *  engine's score and server, the sport's own clock), by kick-off, then planned time, then id. The scope is taken literally: no
 *  division is nothing, never everything, and a division in setup or archived holds none (the publish gate in the header).
 *  `fixtureIds`, when given, narrows to what the caller may show (public Present: the fixtures its public read returned). */
export async function liveCourtMatches(
  input: { orgId: string; competitionId: string; divisionIds: readonly string[]; fixtureIds?: ReadonlySet<string> },
  now: Date,
): Promise<ChannelLive[]> {
  const read = await matchesOf(input, { inPlayOf: input.divisionIds });
  const allowed = input.fixtureIds;
  const rows = allowed === undefined ? read : read.filter((r) => allowed.has(r.id));
  if (rows.length === 0) return [];
  const kickoffs = await kickoffsOf(
    sql,
    rows.map((r) => r.id),
  );
  const ordered = [...rows].sort(byKickoffThen(kickoffs, byTimeThen(byId)));
  const matches = await describeMatches(ordered, now, kickoffs, true);
  const courts = await withTenant(input.orgId, courtNamesById);
  return ordered.flatMap((r) => {
    const found = matches.get(r.id);
    if (found === undefined) return [];
    const courtName = r.court_id === null ? "" : (courts.get(r.court_id) ?? "");
    return [{ match: found.match, sportKey: r.sport_key, courtName, divisionName: r.division_name }];
  });
}

// ── the two doors ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a court link's screen shows now. `now` is injectable for the clock (elapsed time, the day gate); a quick match's link has
 *  no court, reads its competition's matches whatever court they sit on, and has no day gate. */
export async function getCourtView(code: string, now: Date = new Date()): Promise<CourtView> {
  const link = await resolveTvCode(code);
  // A wall row already has no court and no quick match (the table's `tv_links_shape` check), so `link.courtId === null` below would
  // refuse it too; the kind is checked first so a future link kind that carries a court cannot open as one.
  if (link === null || link.kind !== "court") return unavailable();
  const scope = await competitionOf(link);
  if (scope === null) return unavailable();
  if (link.quickMatchId !== null) {
    const realtime = await hasFeature(scope.orgId, "realtime", scope.competitionId);
    const rows = await matchesOf(scope, { all: true }, true);
    const [view] = await viewsOf(link.scoringQr, scope.competitionId, realtime, [{ id: null, name: "" }], rows, now, null, true);
    return view ?? unavailable();
  }
  if (link.courtId === null) return unavailable();
  const [court] = await sql<{ name: string }[]>`
    select name from courts where id = ${link.courtId} and archived_at is null`;
  if (!court) return unavailable();
  // The lockup is read beside the view, not after it: it never rejects (a failed read is no lockup, `./sponsor.ts`), so nothing here can
  // leave it unhandled, and it costs the screen no more than the slower of the two reads. A quick match (above) has no lockup and is not
  // asked: its competition belongs to the system org, which has no sponsors.
  const sponsorRead = presentingSponsorOf(scope);
  const realtime = await hasFeature(scope.orgId, "realtime", scope.competitionId);
  const rows = await matchesOf(scope, { courtId: link.courtId });
  const [view] = await viewsOf(link.scoringQr, scope.competitionId, realtime, [{ id: link.courtId, name: court.name }], rows, now, await tvTodayOf(scope.competitionId, scope.orgTz, now), true);
  return view === undefined ? unavailable() : { ...view, sponsor: await sponsorRead };
}

/** What a wall link's screen shows now: one court view per court that holds a match of the competition, in the board's court
 *  order (venue, then court). A wall link has no scoring QR of its own: every cell is off. */
export async function getWallView(code: string, now: Date = new Date()): Promise<WallView> {
  const link = await resolveTvCode(code);
  if (link === null || link.kind !== "wall") return unavailableWall();
  const scope = await competitionOf(link);
  if (scope === null) return unavailableWall();
  const sponsorRead = presentingSponsorOf(scope); // beside the view's reads, as the court's door does (it never rejects)
  const rows = await matchesOf(scope, { placed: true });
  const courtIds = [...new Set(rows.flatMap((r) => (r.court_id === null ? [] : [r.court_id])))];
  const courts =
    courtIds.length === 0
      ? []
      : await sql<{ id: string; name: string }[]>`
          select ct.id, ct.name
            from courts ct
            join venues v on v.id = ct.venue_id
           where ct.id in ${sql(courtIds)} and ct.archived_at is null
           order by v.sort, v.name, ct.sort, ct.name, ct.id`;
  const shown = new Set(courts.map((c) => c.id));
  const realtime = await hasFeature(scope.orgId, "realtime", scope.competitionId);
  const day = await tvTodayOf(scope.competitionId, scope.orgTz, now);
  const views = await viewsOf(false, scope.competitionId, realtime, courts, rows, now, day, false);
  const divisionIds = [...new Set(rows.filter((r) => r.court_id !== null && shown.has(r.court_id)).map((r) => r.division_id))];
  return {
    state: "ready",
    courts: views,
    competitionId: scope.competitionId,
    competitionName: scope.competitionName,
    realtime,
    divisionIds,
    nextRefreshAt: day.rollsAt(divisionIds),
    sponsor: await sponsorRead,
  };
}
