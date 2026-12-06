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
//      kick-off is the match's last active `core.start` (`kickoffsOf`: `fixtures` has no such column, and `scheduled_at` is a plan);
//   2. else the NEXT match not yet played, by `scheduled_at` (a match with no time sorts last), then the stage and round order;
//   3. else, every match played: the standings. A court with no match at all is "up next" with nothing, not an error.
// A cancelled match never counts, and nor does a match of an archived division.
import { contrastRatio } from "@/lib/contrast";
import { sql } from "@/lib/db";
import { hasFeature } from "@/lib/entitlements";
import { servingSide } from "@/lib/public-site";
import { scoreLevels, type ScoreLevels } from "@/lib/score/levels";
import { resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";
import { kickoffsOf, type Kickoff } from "@/server/engine-db/kickoff";
import { servingSideOf, sportReadsServe } from "@/server/engine-db/serving";
import { log } from "@/server/logger";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import { resolveTvCode, type TvLink } from "./links";

export type CourtState = "live" | "upnext" | "standings" | "unavailable";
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
  levels: ScoreLevels | null;
  /** Each side's headline figure, as the engine's summary gives it; null before the engine has published one. */
  lines: [string, string] | null;
  status: "in_play" | "scheduled";
  /** Whole seconds since kick-off, counting UP; null when the match is not in play or has no recorded kick-off. */
  elapsed: number | null;
};
export type CourtView = {
  state: CourtState;
  sportKey: string;
  courtName: string;
  match: CourtMatch | null;
  /** The org's `realtime` entitlement for this competition: push when on, the 10 s poll when off. */
  realtime: boolean;
  palette: { sportKey: string };
  /** `enabled` mirrors the link; `fixtureId` is set only while it is on AND the match shown can be scored (live, or up next with
   *  both seats seated). The URL itself is minted by the caller. */
  scoringQr: { enabled: boolean; fixtureId: string | null };
  /** The divisions this court plays, which the screen listens to for a change. */
  divisionIds: string[];
};
export type WallView = {
  state: "ready" | "unavailable";
  courts: CourtView[];
  competitionName: string;
  realtime: boolean;
  divisionIds: string[];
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

const UNAVAILABLE: CourtView = {
  state: "unavailable",
  sportKey: "generic",
  courtName: "",
  match: null,
  realtime: false,
  palette: { sportKey: "generic" },
  scoringQr: { enabled: false, fixtureId: null },
  divisionIds: [],
};
const UNAVAILABLE_WALL: WallView = { state: "unavailable", courts: [], competitionName: "", realtime: false, divisionIds: [] };

// ── what a link points at ───────────────────────────────────────────────────────────────────────────────────────────────

type Scope = { orgId: string; competitionId: string; competitionName: string };

/** The competition a link may read, or null. The org of the link must be the org of the competition (and of the court): the managing
 *  doors can never write a link that disagrees, so a disagreement is a corrupt row, and this door reads nothing for it. */
async function competitionOf(link: TvLink): Promise<Scope | null> {
  if (link.quickMatchId !== null) {
    const [row] = await sql<{ id: string; name: string }[]>`
      select c.id, c.name
        from quick_matches q
        join competitions c on c.id = q.competition_id and c.org_id = q.org_id
       where q.id = ${link.quickMatchId} and q.org_id = ${link.orgId}`;
    return row ? { orgId: link.orgId, competitionId: row.id, competitionName: row.name } : null;
  }
  if (link.competitionId === null) return null;
  const [row] = await sql<{ id: string; name: string }[]>`
    select c.id, c.name from competitions c
     where c.id = ${link.competitionId} and c.org_id = ${link.orgId} and c.status <> 'archived'`;
  return row ? { orgId: link.orgId, competitionId: row.id, competitionName: row.name } : null;
}

type Row = {
  id: string;
  division_id: string;
  court_id: string | null;
  status: string;
  scheduled_at: Date | null;
  round_no: number;
  seq_in_round: number;
  stage_seq: number;
  sport_key: string;
};

/** The competition's matches that count: not cancelled, in a division that is not archived. `courtId` narrows to one court;
 *  `placed` keeps only matches that sit on some court (the wall). Both only NARROW the read (this door is polled by every TV): the
 *  per-court grouping in `viewsOf` is what decides which match is on which court, so a read that dropped them would still be right. */
async function matchesOf(scope: Scope, filter: { courtId: string } | { placed: true } | { all: true }): Promise<Row[]> {
  const where =
    "courtId" in filter ? sql`and f.court_id = ${filter.courtId}` : "placed" in filter ? sql`and f.court_id is not null` : sql``;
  return sql<Row[]>`
    select f.id, f.division_id, f.court_id, f.status, f.scheduled_at, f.round_no, f.seq_in_round,
           coalesce(s.seq, 0) as stage_seq, d.sport_key
      from fixtures f
      join divisions d on d.id = f.division_id and d.competition_id = ${scope.competitionId} and d.archived_at is null
      left join stages s on s.id = f.stage_id
     where f.status <> 'cancelled' ${where}`;
}

// ── what a court shows ──────────────────────────────────────────────────────────────────────────────────────────────────

const byPlan = (a: Row, b: Row): number =>
  a.stage_seq - b.stage_seq || a.round_no - b.round_no || a.seq_in_round - b.seq_in_round || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Earliest `scheduled_at` first, a match with no time last, then the plan's own order. */
const byScheduled = (a: Row, b: Row): number => {
  const ta = a.scheduled_at === null ? Number.POSITIVE_INFINITY : a.scheduled_at.getTime();
  const tb = b.scheduled_at === null ? Number.POSITIVE_INFINITY : b.scheduled_at.getTime();
  return ta === tb ? byPlan(a, b) : ta < tb ? -1 : 1;
};

type Chosen = { state: "live" | "upnext" | "standings"; row: Row | null; sportKey: string; kickoff: Kickoff | null };

/** One court's pick from its matches (cancelled ones are already out). `kickoffs` covers every in-play match of the batch. */
function choose(rows: readonly Row[], kickoffs: ReadonlyMap<string, Kickoff>): Chosen {
  const ordered = [...rows].sort(byPlan);
  const sportKey = ordered[0]?.sport_key ?? "generic";
  const live: Row[] = [];
  const queued: Row[] = [];
  for (const r of rows) {
    if (r.status === "in_play") live.push(r);
    if (r.status === "scheduled") queued.push(r);
  }
  if (live.length > 0) {
    // The earliest kick-off; a match in play with none recorded sorts after every one that has.
    const ranked = [...live].sort((a, b) => {
      const ka = kickoffs.get(a.id)?.key;
      const kb = kickoffs.get(b.id)?.key;
      if (ka !== kb) return ka === undefined ? 1 : kb === undefined ? -1 : ka < kb ? -1 : 1;
      return byPlan(a, b);
    });
    const row = ranked[0]!;
    return { state: "live", row, sportKey: row.sport_key, kickoff: kickoffs.get(row.id) ?? null };
  }
  if (queued.length > 0) {
    const row = [...queued].sort(byScheduled)[0]!;
    return { state: "upnext", row, sportKey: row.sport_key, kickoff: null };
  }
  // Every match is over, or the court holds none: no match to show either way.
  return { state: rows.length > 0 ? "standings" : "upnext", row: null, sportKey, kickoff: null };
}

type EntrantRead = { id: string; kind: string; display_name: string; colour: string | null };
type Detail = {
  fixtureId: string;
  divisionId: string;
  status: string;
  home: string | null;
  away: string | null;
  youth: boolean;
  player_name_display: string | null;
  summary: unknown;
};

/** The stored team colour (`team_display_v.colors.home_primary`, never `.primary`: nothing writes that), or null. Only a team
 *  entrant has a `team_id`, so only a team reads one: an individual or a pair joins no `team_display_v` row. */
function homePrimary(colors: unknown): string | null {
  if (typeof colors !== "object" || colors === null) return null;
  const primary = (colors as { home_primary?: unknown }).home_primary;
  return typeof primary === "string" && primary !== "" ? primary : null;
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

/** The matches of `chosen` as they read on a screen: masked names, usable colours, the engine's own score and server. */
async function describeMatches(
  scope: Scope,
  chosen: readonly Row[],
  now: Date,
  kickoffs: ReadonlyMap<string, Kickoff>,
): Promise<Map<string, { match: CourtMatch; seated: boolean }>> {
  const out = new Map<string, { match: CourtMatch; seated: boolean }>();
  if (chosen.length === 0) return out;
  const ids = chosen.map((r) => r.id);
  const details = await sql<Detail[]>`
    select f.id as "fixtureId", f.division_id as "divisionId", f.status, f.home_entrant_id as home, f.away_entrant_id as away,
           d.youth, d.player_name_display, ms.summary
      from fixtures f
      join divisions d on d.id = f.division_id
      left join match_states ms on ms.fixture_id = f.id
     where f.id in ${sql(ids)}`;
  const entrantIds = [...new Set(details.flatMap((d) => [d.home, d.away]).filter((x): x is string => x !== null))];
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
  for (const d of new Set(details.map((x) => x.divisionId))) {
    const policy = details.find((x) => x.divisionId === d)!;
    const inDivision = entrants.filter((e) => e.division_id === d);
    const masked = await maskPublicEntrantNames(
      inDivision.map((e) => ({ id: e.id, kind: e.kind, display_name: e.display_name })),
      { youth: policy.youth, player_name_display: policy.player_name_display },
    );
    for (const m of masked) {
      const source = inDivision.find((e) => e.id === m.id)!;
      read.set(m.id, { id: m.id, kind: m.kind, display_name: m.display_name, colour: homePrimary(source.colors) });
    }
  }
  for (const d of details) {
    const row = chosen.find((r) => r.id === d.fixtureId)!;
    const board = resolveSportPalette(row.sport_key).board;
    const side = (entrantId: string | null): Side => {
      const e = entrantId === null ? undefined : read.get(entrantId);
      return { name: e?.display_name ?? "—", colour: e?.colour != null && passesContrast(e.colour, board) ? e.colour : null };
    };
    const inPlay = d.status === "in_play";
    const kick = kickoffs.get(d.fixtureId);
    const perSide = (d.summary as { perSide?: { entrantId?: unknown; line?: unknown }[] } | null)?.perSide;
    const lineOf = (entrantId: string | null): string | null => {
      const found = entrantId === null ? undefined : perSide?.find((p) => p.entrantId === entrantId);
      return typeof found?.line === "string" ? found.line : null;
    };
    const [homeLine, awayLine] = [lineOf(d.home), lineOf(d.away)];
    out.set(d.fixtureId, {
      match: {
        fixtureId: d.fixtureId,
        divisionId: d.divisionId,
        sides: [side(d.home), side(d.away)],
        serving: inPlay ? await serveOf(d.fixtureId, row.sport_key, d.summary) : null,
        levels: scoreLevels(d.summary),
        lines: homeLine !== null && awayLine !== null ? [homeLine, awayLine] : null,
        status: inPlay ? "in_play" : "scheduled",
        elapsed: inPlay && kick !== undefined ? Math.max(0, Math.floor((now.getTime() - kick.at.getTime()) / 1000)) : null,
      },
      // Both seats held by an entrant: a bracket's TBD seat is a match nobody can score yet.
      seated: d.home !== null && d.away !== null,
    });
  }
  return out;
}

type CourtRef = { id: string | null; name: string };

/** One view per court of `courts`, from `rows` (the matches of those courts). `scoringQr` is the link's own flag. */
async function viewsOf(
  scope: Scope,
  scoringQr: boolean,
  realtime: boolean,
  courts: readonly CourtRef[],
  rows: readonly Row[],
  now: Date,
): Promise<CourtView[]> {
  const kickoffs = await kickoffsOf(
    sql,
    rows.filter((r) => r.status === "in_play").map((r) => r.id),
  );
  const picks = courts.map((c) => {
    const mine = rows.filter((r) => (c.id === null ? true : r.court_id === c.id));
    return { court: c, mine, pick: choose(mine, kickoffs) };
  });
  const matches = await describeMatches(
    scope,
    picks.flatMap((p) => (p.pick.row === null ? [] : [p.pick.row])),
    now,
    kickoffs,
  );
  return picks.map(({ court, mine, pick: p }) => {
    const found = p.row === null ? undefined : matches.get(p.row.id);
    const match = found?.match ?? null;
    return {
      state: p.state,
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
      divisionIds: [...new Set(mine.map((r) => r.division_id))],
    };
  });
}

// ── the two doors ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a court link's screen shows now. `now` is injectable for the clock (elapsed time); a quick match's link has no court, and
 *  reads its competition's matches whatever court they sit on. */
export async function getCourtView(code: string, now: Date = new Date()): Promise<CourtView> {
  const link = await resolveTvCode(code);
  // A wall row already has no court and no quick match (the table's `tv_links_shape` check), so `link.courtId === null` below would
  // refuse it too; the kind is checked first so a future link kind that carries a court cannot open as one.
  if (link === null || link.kind !== "court") return UNAVAILABLE;
  const scope = await competitionOf(link);
  if (scope === null) return UNAVAILABLE;
  if (link.quickMatchId !== null) {
    const realtime = await hasFeature(scope.orgId, "realtime", scope.competitionId);
    const [view] = await viewsOf(scope, link.scoringQr, realtime, [{ id: null, name: "" }], await matchesOf(scope, { all: true }), now);
    return view ?? UNAVAILABLE;
  }
  if (link.courtId === null) return UNAVAILABLE;
  const [court] = await sql<{ name: string }[]>`
    select name from courts where id = ${link.courtId} and archived_at is null`;
  if (!court) return UNAVAILABLE;
  const realtime = await hasFeature(scope.orgId, "realtime", scope.competitionId);
  const [view] = await viewsOf(scope, link.scoringQr, realtime, [{ id: link.courtId, name: court.name }], await matchesOf(scope, { courtId: link.courtId }), now);
  return view ?? UNAVAILABLE;
}

/** What a wall link's screen shows now: one court view per court that holds a match of the competition, in the board's court
 *  order (venue, then court). A wall link has no scoring QR of its own: every cell is off. */
export async function getWallView(code: string, now: Date = new Date()): Promise<WallView> {
  const link = await resolveTvCode(code);
  if (link === null || link.kind !== "wall") return UNAVAILABLE_WALL;
  const scope = await competitionOf(link);
  if (scope === null) return UNAVAILABLE_WALL;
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
  const views = await viewsOf(scope, false, realtime, courts, rows, now);
  return {
    state: "ready",
    courts: views,
    competitionName: scope.competitionName,
    realtime,
    divisionIds: [...new Set(rows.filter((r) => r.court_id !== null && shown.has(r.court_id)).map((r) => r.division_id))],
  };
}
