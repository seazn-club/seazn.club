import "server-only";
// The organiser's page for one player: their teams, the divisions they are entered in, the matches they played and the next one.
//
// This is the organisation's own view, so nothing is masked and a draft competition counts. The public player page has readers of its own
// (`public-site/public-player-matches.ts`), which hide both. An archived division is left out, as the career count leaves it out.
import type postgres from "postgres";
import type { z } from "zod";
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { forfeitLedgerOfReason } from "@/lib/forfeit-tag";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n-constants";
import type { MessageKey } from "@/lib/messages";
import { msgFor } from "@/lib/messages-i18n";
import { outcomeTagWords, outcomeText } from "@/lib/outcome-text";
import { isoDateTime } from "@/lib/public-site";
import { resolveLocale } from "@/lib/resolve-locale";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { EntrantStatus as EntrantStatusSchema } from "@/server/api-v1/schemas";
import { activeAbandonReasonSql } from "@/server/engine-db/recorded-abandon";
import { byeLineSql } from "@/server/engine-db/system-bye-sql";
import { ownSideScoreLine, playerMatchResult, type OwnSideScoreRow } from "@/server/public-site/public-player-matches";
import { fixturesStatsReading, placedDivisions, playedFixtures } from "./player-stats";

type Tx = postgres.TransactionSql;
type EntrantStatus = z.infer<typeof EntrantStatusSchema>;

export interface PersonMatch {
  fixtureId: string;
  /** The match's number in its division, which its page is addressed by (`routes.fixture`). */
  fixtureNo: number;
  competitionSlug: string;
  competitionName: string;
  divisionSlug: string;
  divisionName: string;
  /** ISO instant; null when the match never had a time. */
  scheduledAt: string | null;
  /** The other side's name; null while nobody is in that seat. */
  opponent: string | null;
  /** The run sheet's one-line result ("Reds won (ret.)") in the viewer's language; null when nothing was decided. */
  result: string | null;
  /** The score with the player's own side first; null when the match has none, or what is stored of it cannot be read. */
  score: string | null;
  /** Whether the player's side won. Null for a draw, for a match nobody won, and for one a side withdrew from after play, which is nobody's
   *  own win or loss (owner ruling 127, `resultInStats`). */
  won: boolean | null;
}

export interface PersonPage {
  teams: { id: string; name: string; club: { id: string; name: string } | null; squad_number: number | null; is_captain: boolean }[];
  entries: {
    competition: { slug: string; name: string };
    division: { slug: string; name: string };
    entrant: { id: string; name: string };
    /** `withdrawn` and `disqualified` entries are listed too, since the matches played before are in `recent`. */
    status: EntrantStatus;
  }[];
  /** The latest of the matches the career counts. How many there are in all is a career total, which this page does not show. */
  recent: PersonMatch[];
  next: PersonMatch | null;
}

/** How many of the matches played the page lists. */
const RECENT_MATCHES = 10;

export async function personPage(auth: AuthCtx, personId: string): Promise<PersonPage> {
  // Before the transaction: it may read the signed-in user on the pool. Outside a request (a test, a job) there is no cookie to read.
  const locale = await resolveLocale().catch(() => DEFAULT_LOCALE);
  return withTenant(auth.orgId, async (tx) => {
    const [person] = await tx`select 1 from persons where id = ${personId} and merged_into is null`;
    if (!person) throw new HttpError(404, "person not found");
    return {
      teams: await teamsOf(tx, personId),
      entries: await entriesOf(tx, personId),
      recent: await recentMatches(tx, personId, locale),
      next: await nextMatch(tx, personId),
    };
  });
}

async function teamsOf(tx: Tx, personId: string): Promise<PersonPage["teams"]> {
  const rows = await tx<
    { id: string; name: string; club_id: string | null; club_name: string | null; squad_number: number | null; is_captain: boolean }[]
  >`
    select t.id, t.name, c.id as club_id, c.name as club_name, tm.squad_number, tm.is_captain
    from team_members tm
    join teams t on t.id = tm.team_id
    left join clubs c on c.id = t.club_id
    where tm.person_id = ${personId}
    order by c.name nulls last, t.name, t.id`;
  return rows.map(({ club_id, club_name, ...team }) => ({ ...team, club: club_id === null ? null : { id: club_id, name: club_name! } }));
}

/** The divisions they entered, the newest competition first, whatever became of the entry. The pairs an americano or mexicano draw makes of
 *  its players are the session's rows and nobody's entry (`americano-session-pairs.ts`). */
async function entriesOf(tx: Tx, personId: string): Promise<PersonPage["entries"]> {
  const rows = await tx<
    { comp_slug: string; comp_name: string; div_slug: string; div_name: string; entrant_id: string; entrant_name: string; status: EntrantStatus }[]
  >`
    select c.slug as comp_slug, c.name as comp_name, d.slug as div_slug, d.name as div_name, e.id as entrant_id, e.display_name as entrant_name, e.status
    from entrant_members em
    join entrants e on e.id = em.entrant_id and not e.session_pair
    join divisions d on d.id = e.division_id and d.archived_at is null
    join competitions c on c.id = d.competition_id
    where em.person_id = ${personId}
    order by c.created_at desc, c.id, d.name, e.display_name, e.id`;
  return rows.map((r) => ({
    competition: { slug: r.comp_slug, name: r.comp_name },
    division: { slug: r.div_slug, name: r.div_name },
    entrant: { id: r.entrant_id, name: r.entrant_name },
    status: r.status,
  }));
}

interface MatchRow {
  id: string;
  fixture_no: number;
  scheduled_at: Date | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home_name: string | null;
  away_name: string | null;
  comp_slug: string;
  comp_name: string;
  div_slug: string;
  div_name: string;
}

/** A `MatchRow`'s columns, and what they are read from beside the fixtures row `f`. */
const matchColumns = (tx: Tx) => tx`
  f.id, f.fixture_no, f.scheduled_at, f.home_entrant_id, f.away_entrant_id, h.display_name as home_name, a.display_name as away_name,
  c.slug as comp_slug, c.name as comp_name, d.slug as div_slug, d.name as div_name`;
const matchJoins = (tx: Tx) => tx`
  join divisions d on d.id = f.division_id
  join competitions c on c.id = d.competition_id
  left join entrants h on h.id = f.home_entrant_id
  left join entrants a on a.id = f.away_entrant_id`;

const toMatch = (r: MatchRow, mySide: string, played: Pick<PersonMatch, "result" | "score" | "won">): PersonMatch => ({
  fixtureId: r.id,
  fixtureNo: r.fixture_no,
  competitionSlug: r.comp_slug,
  competitionName: r.comp_name,
  divisionSlug: r.div_slug,
  divisionName: r.div_name,
  scheduledAt: isoDateTime(r.scheduled_at),
  opponent: mySide === r.home_entrant_id ? r.away_name : r.home_name,
  ...played,
});

type PlayedRow = MatchRow & Omit<OwnSideScoreRow, "my_entrant_id"> & { status: string; stage_kind: string; abandon_reason: string | null };

/** The latest of the matches the career count counts, over every division the person was ever placed in. */
async function recentMatches(tx: Tx, personId: string, locale: Locale): Promise<PersonMatch[]> {
  const owner = { by: "person", personId } as const;
  const divisions = await tx<{ id: string }[]>`
    select d.id from divisions d where d.archived_at is null and d.id in (${placedDivisions(tx, owner)})`;
  const played = await playedFixtures(tx, owner, divisions.map((d) => d.id));
  if (played.length === 0) return [];
  const mySide = new Map(played.map((f) => [f.id, f.entrant_id]));
  // Newest first by its time, or by when its score was last written if it never had one: the public match lines' order.
  const rows = await tx<PlayedRow[]>`
    select ${matchColumns(tx)}, f.status, f.outcome, st.kind as stage_kind, ${activeAbandonReasonSql(tx, "f")} as abandon_reason,
           d.sport_key, d.module_version, ms.summary, ms.state as away_state
    from fixtures f
    ${matchJoins(tx)}
    join stages st on st.id = f.stage_id
    left join match_states ms on ms.fixture_id = f.id
    where f.id in ${tx([...mySide.keys()])}
    order by coalesce(f.scheduled_at, ms.updated_at) desc nulls last, f.id
    limit ${RECENT_MATCHES}`;
  const reading = await fixturesStatsReading(tx, rows);
  const msg = (key: MessageKey, vars?: Record<string, string | number>) => msgFor(locale, key, vars);
  return rows.map((r) => {
    const my_entrant_id = mySide.get(r.id)!;
    const names: Record<string, string> = {};
    if (r.home_entrant_id !== null && r.home_name !== null) names[r.home_entrant_id] = r.home_name;
    if (r.away_entrant_id !== null && r.away_name !== null) names[r.away_entrant_id] = r.away_name;
    const ledger = forfeitLedgerOfReason(r.abandon_reason);
    const own = reading.get(r.id)?.result === true ? playerMatchResult(r.status, r.outcome, my_entrant_id) : null;
    return toMatch(r, my_entrant_id, {
      // A match abandoned after play with nobody winning has no sentence, only its tag ("Aband.").
      result: outcomeText(msg, r.outcome, names, r.stage_kind, ledger, r) ?? outcomeTagWords(msg, r.outcome, ledger, r)?.word ?? null,
      score: ownSideScoreLine({ ...r, my_entrant_id }),
      won: own === "won" ? true : own === "lost" ? false : null,
    });
  });
}

/** The soonest match from now on that is not decided, for a side they are on the roster of, a drawn pair included. A bye is nobody's next match,
 *  and a finished division or competition has none, as on the public page (`readPlayerUpcoming`). A match started ahead of its time is still
 *  the next one: `recent` holds it only once it is settled. */
async function nextMatch(tx: Tx, personId: string): Promise<PersonMatch | null> {
  const [row] = await tx<(MatchRow & { my_side: string })[]>`
    select ${matchColumns(tx)}, me.id as my_side
    from entrant_members em
    join entrants me on me.id = em.entrant_id and me.status in ('registered', 'confirmed')
    join fixtures f on f.home_entrant_id = me.id or f.away_entrant_id = me.id
    ${matchJoins(tx)}
    where em.person_id = ${personId}
      and c.status not in ('completed', 'archived')
      and d.status <> 'completed'
      and d.archived_at is null
      and f.status in ('scheduled', 'in_play')
      and f.scheduled_at >= now()
      and not ${byeLineSql(tx, "f")}
    order by f.scheduled_at, f.id
    limit 1`;
  return row === undefined ? null : toMatch(row, row.my_side, { result: null, score: null, won: null });
}
