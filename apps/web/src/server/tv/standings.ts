import "server-only";
// The compact standings table a hall TV court shows once its day is over (hall TV court screens, plan Task 6b, part C).
//
// ONE AUTHORITY PER FACT. The table is the competition page's own, narrowed: the STORED table (`standings_snapshots`, the rows the
// engine's refold writes and every public reader serves), its places by `rankText` (a level table, no counted match yet, has no
// places: an en dash, never a guessed order), its played and points cells by the engine's own `resultColumnText` / `pointsText`
// under the stage's layout (`tableLayoutFor`, the public table's: chess's half-points read "1½", never the stored 3), and its names
// through `maskPublicEntrantNames`, the public pages' mask (a youth division, a division's `first_initial` policy, a person's
// opt-out). This file computes no point and no name of its own, and no rank of its own either, bar ONE correction: the places close up
// behind an entrant who has left (`competingPlaces`, below), so a screen never reads 1, 3, 4.
//
// WHY NOT `public_standings_v`. It gates on the competition being public or unlisted; a quick match is a PRIVATE competition of the
// system org and a private competition's court still has a screen, so the public door would answer nothing for them (the same
// reason the rest of the court view reads base tables, `court-view.ts`). The publish gate is applied where the view picks its
// matches: a division still in setup has no match in the pick, so it can pick no table.
//
// WHICH TABLE. A court shows ONE: the table of its LAST planned table-stage match (a league, a group's pool, a Swiss), the stage
// and pool that match belongs to. A knockout (or any bracket) has no table, so a court that holds only bracket matches has none and
// its screen falls back to its message. At most `STANDINGS_ROWS` rows: a hall screen is read from across the room, and a
// 24-line table is not; `total` says how many the table had, so a screen can say "top 8 of 12".
//
// WHO IS ON IT. A leader board shows who is competing: an entrant who has left the field (withdrawn, disqualified: the table's one
// departed vocabulary, `DEPARTED_STATUS_KEYS`) is left out BEFORE the cut and the count, so a departed second place costs a competing
// ninth nothing. And the places close up behind it (`competingPlaces`): a hall screen that reads 1, 3, 4 looks like a rendering bug,
// so each remaining row's place is the engine's stored place less the departed rows strictly ahead of it (standard competition
// ranking: ties stay ties, nothing is invented). The text of a place is still the engine's own `rankText`, handed the row with its
// closed-up place, so a level table keeps its dash and a row the ranking pass left no place for keeps none.
import { sql } from "@/lib/db";
import { DEPARTED_STATUS_KEYS } from "@/lib/departed-status-keys";
import { poolNaming } from "@/lib/pool-label";
import { isLevelTable, pointsText, rankText, resultColumnText, type StandingsRow } from "@seazn/engine/competition";
import { jointPlaces } from "@/lib/standings-display";
import { stageTableRulesDocs } from "@/server/engine-db/table-rules";
import { maskPublicEntrantNames } from "@/server/public-site/data";
import { tableLayoutFor, type DisplayLayout } from "@/server/public-site/standings-view";

/** The most rows a hall screen's table shows (the top of the table, by the engine's own rank). */
export const STANDINGS_ROWS = 8;

/** The stage kinds that have a table a court may show: the public table kinds, as the slideshow's own list. An americano's table
 *  is a leaderboard of players built another way and a bracket has none, so those kinds answer no table. */
export const TV_TABLE_KINDS: ReadonlySet<string> = new Set(["league", "group", "swiss"]);

/** One line of the table, every cell as the public table prints it. */
export type StandingLine = {
  /** The place ("1"), or an en dash on a level table. */
  rank: string;
  /** Already masked by the division's policy. */
  name: string;
  played: string;
  points: string;
};
export type TvStandings = {
  divisionName: string;
  /** How many entrants are competing on the table (departed ones are not counted): `rows` holds the top of them, so `total >
   *  rows.length` is a table that was cut. */
  total: number;
  /** The pool's KEY ("A") when the stage names its pools (several of them); null for a league and a one-pool stage. The words
   *  ("Group A") are the caller's, from its own dictionary. */
  pool: string | null;
  /** 1 to `STANDINGS_ROWS` lines, best first. Never empty: a table with nothing to show is `null`, not a table with no rows. */
  rows: StandingLine[];
};

/** A stored row as `standings_snapshots` persists it (`metrics` is optional only for a hand-built row). */
export type SnapshotRow = Omit<StandingsRow, "metrics"> & { metrics?: Record<string, number> };

/** The rows of the entrants still competing: those whose status is not departed (withdrawn, disqualified). An entrant `statusOf` has
 *  no status for stays: it is not known to have left. Pure. */
export function withoutDeparted<T extends { entrantId: string }>(rows: readonly T[], statusOf: ReadonlyMap<string, string>): T[] {
  const departed: readonly string[] = DEPARTED_STATUS_KEYS;
  return rows.filter((r) => !departed.includes(statusOf.get(r.entrantId) ?? ""));
}

/** The rows of the entrants still competing, each with its place closed up behind the departed: the stored place less the number of
 *  DEPARTED rows whose stored place is strictly better (a departed row tied with it is not ahead of it, so a tied pair stays level
 *  until a row above leaves; a departed row that had no place is ahead of nobody; a row with no place keeps none). Pure: the rows
 *  it is given are not changed. Order is the input's. The engine writes distinct places, but a tied table closes up the same way. */
export function competingPlaces<T extends { entrantId: string; rank?: number }>(rows: readonly T[], statusOf: ReadonlyMap<string, string>): T[] {
  const competing = withoutDeparted(rows, statusOf);
  const left = new Set(rows.filter((r) => !competing.includes(r)));
  const goneAhead = (rank: number): number => [...left].filter((g) => g.rank !== undefined && g.rank < rank).length;
  return competing.map((r) => (r.rank === undefined ? r : { ...r, rank: r.rank - goneAhead(r.rank) }));
}

/** Best first by the engine's own `rank`; a row with none (a level table) keeps its stored position after the ranked ones. Stable,
 *  so tied ranks keep the order the table was stored in. */
function byRank<T extends { rank?: number }>(rows: readonly T[]): T[] {
  return rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => (a.row.rank ?? Number.POSITIVE_INFINITY) - (b.row.rank ?? Number.POSITIVE_INFINITY) || a.at - b.at)
    .map(({ row }) => row);
}

/** The lines of a stored table: best first (`byRank`), the top `limit` of them, each cell as the public table prints it. `names`
 *  is keyed by entrant (already masked); an entrant it does not name reads as an em dash, never as the id. `stageComplete`: the
 *  stage is over (`stages.status = 'complete'`), so a tie the lots settled reads 1, 2, 3, not "=1". Pure. */
export function standingLinesOf(
  rows: readonly SnapshotRow[],
  names: ReadonlyMap<string, string>,
  layout: DisplayLayout,
  limit: number = STANDINGS_ROWS,
  stageComplete = false,
): StandingLine[] {
  const engineRows: StandingsRow[] = rows.map((r) => ({ ...r, metrics: r.metrics ?? {} }));
  const level = isLevelTable(engineRows);
  // Task 17 (#286): a row still tied after every step prints its class's place ("=1"), as the public table does; the stored place is the engine's.
  const joint = level ? new Map<string, number>() : jointPlaces(engineRows, stageComplete);
  return byRank(engineRows)
    .slice(0, limit)
    .map((row) => ({
      // The engine's own text for the place the row carries (closed up behind the departed by `competingPlaces` before it gets here), or
      // its empty text for a row the ranking pass left none: no place is made up for a row that has none.
      rank: joint.has(row.entrantId) ? `=${joint.get(row.entrantId)}` : rankText(row, level),
      name: names.get(row.entrantId) ?? "—",
      played: resultColumnText(row, "played", layout),
      points: pointsText(row.points, layout.unit),
    }));
}

/** What the view knows of a match when it picks a table: the match's own place in the plan. */
export type TablePick = {
  division_id: string;
  stage_id: string | null;
  pool_id: string | null;
  stage_kind: string | null;
};

/** The table a court shows, or null: the stage and pool of `pick` (the court's last planned table-stage match), read from the
 *  stored table. Null for no pick, for a stage that is not a table kind, for a stage with no stored table or one with no row. */
export async function tvStandingsOf(pick: TablePick | null): Promise<TvStandings | null> {
  if (pick === null || pick.stage_id === null || pick.stage_kind === null || !TV_TABLE_KINDS.has(pick.stage_kind)) return null;
  const stageId = pick.stage_id;
  const [division] = await sql<{ name: string; youth: boolean; player_name_display: string | null }[]>`
    select name, youth, player_name_display from divisions where id = ${pick.division_id}`;
  if (division === undefined) return null;
  const [snapshot] = await sql<{ rows: SnapshotRow[]; stage_status: string }[]>`
    select ss.rows, s.status as stage_status
      from standings_snapshots ss join stages s on s.id = ss.stage_id
     where ss.stage_id = ${stageId} and ss.pool_id is not distinct from ${pick.pool_id}`;
  if (snapshot === undefined || !Array.isArray(snapshot.rows) || snapshot.rows.length === 0) return null;

  const rules = (await stageTableRulesDocs(sql, [stageId]))[stageId];
  const layout = tableLayoutFor(rules === undefined ? null : { points: rules.points, reachable: rules.reachable, ballsPerOver: rules.ballsPerOver }, pick.stage_kind);

  // Who is competing: the whole table's entrants (the cut comes AFTER the departed are out), their statuses read with their names.
  const entrants = await sql<{ id: string; kind: string; display_name: string; status: string }[]>`
    select id, kind, display_name, status from entrants where division_id = ${pick.division_id} and id in ${sql(snapshot.rows.map((r) => r.entrantId))}`;
  const competing = competingPlaces(snapshot.rows, new Map(entrants.map((e) => [e.id, e.status])));
  if (competing.length === 0) return null;
  // The shown rows decide whose names are read (a table of 24 masks 8); the mask is per entrant, so a smaller set masks the same.
  const shown = new Set(byRank(competing).slice(0, STANDINGS_ROWS).map((r) => r.entrantId));
  const masked = await maskPublicEntrantNames(
    entrants.filter((e) => shown.has(e.id)).map(({ id, kind, display_name }) => ({ id, kind, display_name })),
    { youth: division.youth, player_name_display: division.player_name_display },
  );
  const lines = standingLinesOf(competing, new Map(masked.map((m) => [m.id, m.display_name])), layout, STANDINGS_ROWS, snapshot.stage_status === "complete");

  // A pool is named only on a stage of several (`poolNaming`, X-BD-7): a one-pool stage's table is the stage's.
  let pool: string | null = null;
  if (pick.pool_id !== null) {
    const pools = await sql<{ id: string; key: string; stage_id: string }[]>`select id, key, stage_id from pools where stage_id = ${stageId}`;
    pool = poolNaming(pools).get(pick.pool_id) ?? null;
  }
  return { divisionName: division.name, pool, total: competing.length, rows: lines };
}
