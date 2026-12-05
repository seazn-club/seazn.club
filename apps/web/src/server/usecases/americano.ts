import "server-only";
// Americano / Mexicano read model (Jul3/08 §3): the rotation grid and the session table. A disposable projection of the score ledger —
// reads only.
//
// W7a app PR A Task 9 (RB7-L3 both halves, O1, O3, O13 reader, E11): the table is THE one standings function (`americanoStandings`,
// lib/americano-standings.ts) over one read (`loadAmericanoStandings`, below). Its rows feed the panel's view (`americanoView`), the
// carry-over's seeding (`americanoPlacementTables`, stages/carry-over.ts) and the mexicano draw's input (`mexicanoDrawInput`, read by
// stages/generators.ts) — so the table, the next stage and the next round can never count different results.
import { americanoSettingsOf, type AmericanoSettings } from "@/lib/americano-settings";
import { ABSENCE_READ_STATUSES, americanoStandings, type StandingsFixture, type StandingsPerson, type StandingsRow } from "@/lib/americano-standings";
import { withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { hasActiveAbandonSql } from "@/server/engine-db/recorded-abandon";
import { log } from "@/server/logger";
import type { StandingsRow as EngineStandingsRow } from "@seazn/engine/competition";
import { standingAbsencesSql } from "./americano-off-script";

export interface AmericanoMatch {
  fixture_id: string;
  court: number;
  status: string;
  team1: AmericanoSide;
  team2: AmericanoSide;
}
/** One pair of a court: the entrant, its label, its score and the persons seated (the no-show control names them). */
export interface AmericanoSide {
  entrant_id: string;
  label: string;
  score: number | null;
  /** The persons seated on this side, in name order. */
  players: { person_id: string; name: string }[];
}
export interface AmericanoRound {
  round_no: number;
  matches: AmericanoMatch[];
}
export interface AmericanoView {
  stage_id: string;
  mode: "americano" | "mexicano";
  /** The session settings the table reads (Task 6: bye credit, round format). */
  settings: AmericanoSettings;
  rounds: AmericanoRound[];
  /** The table, in display order (place, then name within a shared place): every player on the roster, at 0 before anything counts. */
  leaderboard: StandingsRow[];
}

/** The individual entrant statuses that are still in the field (the generator's active read, `swissActiveEntrants`). */
const ACTIVE_ENTRANT: ReadonlySet<string> = new Set(["registered", "confirmed"]);
const ABSENCE_READ: ReadonlySet<string> = new Set(ABSENCE_READ_STATUSES);

/** Task 9 fix round 1 (m1): THE field of an americano/mexicano, one per-entrant rule - an entrant is ONE player when it is not a minted
 *  `pair` (a seat, not a player) and holds exactly one member: an individual, or a one-person team (a sport whose default entrant is a
 *  team builds its americano that way; withdrawal-americano.test.ts, award-abandon-no-draw.test.ts). Read by the table's roster
 *  (below), the generator (`americanoGen`) and the carry-over (`americanoPlacementTables`), so one entrant is never read three ways.
 *  `on` names the `entrants` row in the enclosing query. */
export function americanoFieldEntrantSql(tx: Tx, on = "e") {
  const e = tx(on);
  return tx`(${e}.kind <> 'pair' and (select count(*) from entrant_members fm where fm.entrant_id = ${e}.id) = 1)`;
}

/** m1: an active entrant of more than one person (a real team) in an americano/mexicano division is refused at Generate, by name - its
 *  members are not one player, and seating one of them (the old generator read) or all of them (the old table) were both wrong.
 *  422 AMERICANO_TEAM_ENTRANT, the entrants named. The generator reads them in its member statement (`americanoGen`). */
export function americanoTeamEntrantError(entrantIds: readonly string[]): HttpError {
  return new HttpError(
    422,
    "an americano or mexicano is played by individual players; withdraw the team entrants or enter their players one by one",
    "AMERICANO_TEAM_ENTRANT",
    { entrant_ids: [...entrantIds] },
  );
}

interface FxJson {
  id: string;
  round_no: number | null;
  created_at: string;
  status: string;
  outcome: { kind?: string; winner?: string } | null;
  home: string | null;
  away: string | null;
  home_score: unknown;
  away_score: unknown;
  expunged: boolean;
  forfeit_by: string | null;
  absent: string[];
  home_persons: string[];
  away_persons: string[];
}
interface FieldJson {
  person_id: string;
  status: string;
  created_at: string;
}
interface StandingsRead {
  stage: { id: string; division_id: string; kind: string; config: Record<string, unknown> | null } | null;
  fixtures: FxJson[];
  field: FieldJson[];
  names: { id: string; name: string }[];
}

/** A side's recorded points as the generic score mode stores them (`state.score.home` / `.away`); anything else is "not read yet" (null —
 *  INTERIM until app PR B reads each sport's own points unit: a sport without `state.score` scores 0–0, Task 8). */
const scoreOf = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** The decided result's winning side (Task 8 m2: what "matches won" reads), from the fold's stored outcome; null for a level result or none.
 *  A winner that is neither pair is a broken read, refused by name. */
function winnerOf(f: FxJson): "home" | "away" | null {
  const w = f.outcome?.winner;
  if (w === undefined || w === null) return null;
  if (w === f.home) return "home";
  if (w === f.away) return "away";
  throw new Error(`loadAmericanoStandings: fixture ${f.id}'s outcome names winner ${w}, neither pair of the fixture`);
}

/**
 * THE read behind every americano/mexicano table: the stage's fixtures (round, draw time, status, the generic score, the decided winner),
 * each one's standing walkover side (`core.forfeit.by`, the latest not voided) and standing absences (`standingAbsencesSql`, Task 7's one
 * reading rule), its expunge (`hasActiveAbandonSql`), the seated persons of both pairs, and the roster — in ONE statement, so the statuses,
 * the ledger and the absence rows are read from one snapshot (Task 7 review m5/n3: two READ COMMITTED reads could straddle a no-show's
 * commit). Pure assembly after that; `americanoStandings` holds every rule and its guards (a throw blocks the panel, the carry-over and the
 * draw alike, by name).
 *
 * THE ROSTER (RB7-E11), per PERSON: the member of each one-person entrant of the division (`americanoFieldEntrantSql`, the one field rule
 * the generator and the carry-over read too; a team of several is refused at Generate, `americanoTeamEntrantError`), plus every
 * person seated in the stage. A person behind two such entrants (a person merge can leave two individual
 * entrants of one person in one division, T8 review Q4) is ONE row: in the field while either entrant is active, joined at the earlier.
 * (A merge of two persons seated in one round is refused — person-merge.ts MERGE_SEATED_TOGETHER — so one seat is never two people.)
 *
 * LEFT_AT (F13; controller ruling 2026-12-04): no withdrawal time is stored for an entrant — no column, no division ledger row for an
 * americano withdrawal, and the cascade's expunge abandons name no entrant (and exist only when something was pending). So the leave is
 * DERIVED, as a lower bound: a person no longer active left at the draw of the first round drawn after the last round that seats them on a
 * court that was NOT expunged (an expunged court is the withdrawal's own, not a round they stayed for). They keep every bye of a round drawn
 * up to that seat — they were provably in the field — and lose the ones after it, which they may or may not have sat (a bye then an exit
 * reads as an exit). With no later draw, after every draw. App PR B's join/leave record (americano_presence, V575) gives the exact time.
 * Fix round 1 (I1): the same leave BY ROUND too (`left_before_round` = that last seat's round + 1, or 1 with none) - an americano draws
 * every round in one insert, so its rounds share one draw time and the time alone kept every bye after the leave.
 */
export async function loadAmericanoStandings(tx: Tx, stageId: string): Promise<StandingsRow[]> {
  const [read] = await tx<StandingsRead[]>`
    with st as (select id, division_id, kind, config from stages where id = ${stageId}),
    fx as (
      select f.id, f.round_no, f.created_at, f.status, f.outcome, f.home_entrant_id as home, f.away_entrant_id as away,
             m.state -> 'score' -> 'home' as home_score, m.state -> 'score' -> 'away' as away_score,
             ${hasActiveAbandonSql(tx, "f", { expunge: true })} as expunged,
             (select e.payload ->> 'by' from score_events e
               where e.fixture_id = f.id and e.type = 'core.forfeit'
                 and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
               order by e.seq desc limit 1) as forfeit_by,
             ${standingAbsencesSql(tx, "f")} as absent,
             array(select em.person_id from entrant_members em where em.entrant_id = f.home_entrant_id order by em.person_id) as home_persons,
             array(select em.person_id from entrant_members em where em.entrant_id = f.away_entrant_id order by em.person_id) as away_persons
        from fixtures f left join match_states m on m.fixture_id = f.id
       where f.stage_id = ${stageId}
    ),
    field as (
      select em.person_id, e.status, e.created_at
        from entrants e join entrant_members em on em.entrant_id = e.id
       where e.division_id = (select division_id from st) and ${americanoFieldEntrantSql(tx, "e")}
    ),
    people as (
      select person_id from field
      union
      select unnest(home_persons || away_persons) from fx
    )
    select (select row_to_json(st) from st) as stage,
           coalesce((select json_agg(fx order by fx.round_no, fx.created_at, fx.id) from fx), '[]'::json) as fixtures,
           coalesce((select json_agg(field) from field), '[]'::json) as field,
           coalesce((select json_agg(json_build_object('id', p.id, 'name', p.full_name)) from persons p
                      where p.id in (select person_id from people)), '[]'::json) as names`;
  if (!read?.stage) throw new Error(`loadAmericanoStandings: stage ${stageId} not found`);
  if (read.stage.kind !== "americano") throw new Error(`loadAmericanoStandings: stage ${stageId} is ${read.stage.kind}, not americano`);
  const settings = americanoSettingsOf(read.stage.config);

  const fixtures: StandingsFixture[] = read.fixtures.map((f) => {
    if (f.round_no === null) throw new Error(`loadAmericanoStandings: fixture ${f.id} has no round`);
    return {
      id: f.id,
      round_no: f.round_no,
      created_at: f.created_at,
      status: f.status,
      expunged: f.expunged,
      home: { entrant_id: f.home ?? "", persons: f.home_persons, score: scoreOf(f.home_score) },
      away: { entrant_id: f.away ?? "", persons: f.away_persons, score: scoreOf(f.away_score) },
      // A walkover side stands only on the statuses that hold one (Task 7: forfeited, or finalized after it).
      forfeit_by: ABSENCE_READ.has(f.status) ? f.forfeit_by : null,
      absent: f.absent,
      winner: winnerOf(f),
    };
  });

  // Each round's draw (its earliest court, as the standings read it) and, per person, the rounds seating them on a court not expunged.
  const drawOf = new Map<number, { ms: number; at: string }>();
  const lastSeat = new Map<string, number>();
  const lastSeatRound = new Map<string, number>();
  const firstSeat = new Map<string, { ms: number; at: string }>();
  for (const f of fixtures) {
    const ms = Date.parse(f.created_at);
    const d = drawOf.get(f.round_no);
    if (d === undefined || ms < d.ms) drawOf.set(f.round_no, { ms, at: f.created_at });
  }
  for (const f of fixtures) {
    const draw = drawOf.get(f.round_no)!;
    for (const p of [...f.home.persons, ...f.away.persons]) {
      const first = firstSeat.get(p);
      if (first === undefined || draw.ms < first.ms) firstSeat.set(p, draw);
      if (!f.expunged) {
        lastSeat.set(p, Math.max(lastSeat.get(p) ?? -Infinity, draw.ms));
        lastSeatRound.set(p, Math.max(lastSeatRound.get(p) ?? 0, f.round_no));
      }
    }
  }
  const draws = [...drawOf.values()].sort((a, b) => a.ms - b.ms);
  const derivedLeave = (p: string): string | null => {
    if (draws.length === 0) return null;
    const after = lastSeat.get(p) ?? -Infinity;
    const next = draws.find((d) => d.ms > after);
    return next !== undefined ? next.at : new Date(draws[draws.length - 1]!.ms + 1).toISOString();
  };

  const nameOf = new Map(read.names.map((n) => [n.id, n.name]));
  const byPerson = new Map<string, { active: boolean; joinedMs: number; joined: string }>();
  for (const e of read.field) {
    const ms = Date.parse(e.created_at);
    const had = byPerson.get(e.person_id);
    const active = ACTIVE_ENTRANT.has(e.status);
    if (had === undefined) byPerson.set(e.person_id, { active, joinedMs: ms, joined: e.created_at });
    else byPerson.set(e.person_id, { active: had.active || active, ...(ms < had.joinedMs ? { joinedMs: ms, joined: e.created_at } : { joinedMs: had.joinedMs, joined: had.joined }) });
  }
  // Every seated person is on the roster; one seated without an entrant in the field joined at their first seat's draw and is not active.
  for (const [p, first] of firstSeat) if (!byPerson.has(p)) byPerson.set(p, { active: false, joinedMs: first.ms, joined: first.at });

  const persons: StandingsPerson[] = [...byPerson.entries()].map(([person_id, s]) => {
    const name = nameOf.get(person_id);
    if (name === undefined) throw new Error(`loadAmericanoStandings: person ${person_id} has no name row`);
    const left_at = s.active ? null : derivedLeave(person_id);
    return { person_id, name, active: s.active, joined_at: s.joined, left_at, left_before_round: left_at === null ? null : (lastSeatRound.get(person_id) ?? 0) + 1 };
  });
  return americanoStandings(persons, fixtures, settings);
}

/**
 * Task 15 fix wave (review I1): the americano's STORED table - the one table (`loadAmericanoStandings`) in the shape every stored-table
 * reader takes (`standings_snapshots`: the public Standings tab, `GET /stages/{id}/standings`, the Standings export, the embed and the
 * public API), so no surface shows a second table. It replaces the league fold of the per-round PAIR entrants, which ranked pairs by 3/1/0
 * league points (driven 2026-12-05). Written wherever a table stage's table is written (`rankWithStoredLots`, engine-db/competition/
 * standings.ts: every result's refold, the generate's, the completion's), so it is never a second computation - only the rows of the one.
 *
 * Each row is a player's individual entrant of the division's field (`americanoFieldEntrantSql`): the active one, else the newest (a
 * withdrawn player keeps her place in the table, as on the panel; the readers mark her by status). `rank` is the place (a shared place is
 * one rank twice), `points` the ranked total (points + credit), `won`/`drawn`/`lost` the counted matches, and `metrics` the counted points
 * for and against and their difference (`for`, `against`, `diff`: the generic score sport's own metric keys, so its table prints them;
 * another sport's metric columns read "—" - its points are 0-0 until app PR B reads them, as on the panel). Nothing counted: every row
 * `level` (the engine's no-table marker, anti-goal 3), so no reader names a leader. A person with no individual entrant left in the field
 * cannot be named by a stored row: left out, logged (`americano_table_unmapped`) - the panel still lists her.
 */
export async function americanoStoredTable(tx: Tx, stageId: string): Promise<(EngineStandingsRow & { rank: number })[]> {
  const table = await loadAmericanoStandings(tx, stageId);
  const entrants = await tx<{ entrant_id: string; person_id: string }[]>`
    select e.id as entrant_id, em.person_id
      from entrants e join entrant_members em on em.entrant_id = e.id
     where e.division_id = (select division_id from stages where id = ${stageId}) and ${americanoFieldEntrantSql(tx, "e")}
     order by (e.status in ('registered', 'confirmed')) asc, e.created_at asc, e.id asc`;
  // Ordered least wanted first, so the last write wins: an active entrant over a departed one, then the newest.
  const entrantOf = new Map(entrants.map((r) => [r.person_id, r.entrant_id]));
  const level = table.every((row) => row.games === 0);
  const rows: (EngineStandingsRow & { rank: number })[] = [];
  for (const row of table) {
    const entrantId = entrantOf.get(row.person_id);
    if (entrantId === undefined) {
      log.warn({ event: "americano_table_unmapped", stageId, personId: row.person_id }, "americano player has no individual entrant to name a stored row");
      continue;
    }
    rows.push({
      entrantId,
      played: row.games,
      won: row.won,
      drawn: row.drawn,
      lost: row.games - row.won - row.drawn,
      points: row.total,
      metrics: { for: row.points, against: row.points - row.diff, diff: row.diff },
      rank: row.place,
      ...(level ? { level: true } : {}),
    });
  }
  return rows;
}

/** F11: the mexicano draw's input — each of the draw's `players` with the table's `total` from the same rows (fractional credits are legal
 *  input at engine ^11.2.0; the engine still splits a tie inside its own sort until app PR B). A player the table does not hold is a broken
 *  read: the roster holds every active player, so it is refused by name. */
export async function mexicanoDrawInput(tx: Tx, stageId: string, players: readonly string[]): Promise<{ playerId: string; points: number }[]> {
  const total = new Map((await loadAmericanoStandings(tx, stageId)).map((r) => [r.person_id, r.total]));
  return players.map((p) => {
    const points = total.get(p);
    if (points === undefined) throw new Error(`mexicanoDrawInput: player ${p} is not on stage ${stageId}'s table`);
    return { playerId: p, points };
  });
}

/**
 * Task 9 fix round 1 (Q5; spec 326/B1) - INTERIM: PR B deletes this for engine 12's rotation. Engine ^11.2.0's `pairMexicanoRound` seats
 * the first 4·courts of its input and benches the tail, so a player at 0 (whose average, and so bye credit, stays 0) sat every round.
 * The app picks who sits: the fewest sit-outs (byes + credits, the table's own count); among equal sit-outs the LOWEST placed (table
 * order: place, then name). So nobody sits twice before everyone has sat once. Returns the draw's input for exactly the seated players, each with the table's `total`, so the
 * engine seats everyone it is given. The seats are 4 x the courts the field fills (min(courts, floor(n/4))); a field that fits them
 * exactly is returned whole.
 */
export async function mexicanoSeatedDrawInput(
  tx: Tx,
  stageId: string,
  players: readonly string[],
  courtCount: number,
): Promise<{ playerId: string; points: number }[]> {
  const table = await loadAmericanoStandings(tx, stageId);
  const at = new Map(table.map((r, i) => [r.person_id, { row: r, order: i }]));
  // Fix round 2: the seats are the courts the field can FILL - floor(n/4) of them, at most the stage's courts (the engine seats
  // min(floor(n/4), courts) and benches the rest of what it is given, so a 7-player field on two courts seats four, not eight).
  const seats = 4 * Math.min(courtCount, Math.floor(players.length / 4));
  const field = players.map((p) => {
    const hit = at.get(p);
    if (hit === undefined) throw new Error(`mexicanoSeatedDrawInput: player ${p} is not on stage ${stageId}'s table`);
    return { p, sitOuts: hit.row.byes + hit.row.credits, order: hit.order, total: hit.row.total };
  });
  const seated =
    field.length <= seats
      ? field
      : // Who SITS: the fewest sit-outs so far, and among those the lowest placed. So the seats go to the most sit-outs first, then the
        // better placed.
        [...field].sort((a, b) => b.sitOuts - a.sitOuts || a.order - b.order).slice(0, seats);
  const keep = new Set(seated.map((x) => x.p));
  return field.filter((x) => keep.has(x.p)).map((x) => ({ playerId: x.p, points: x.total }));
}

interface FxRow {
  id: string;
  round_no: number | null;
  seq_in_round: number | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  status: string;
  home_score: number | null;
  away_score: number | null;
  home_label: string | null;
  away_label: string | null;
}

export async function americanoView(auth: AuthCtx, stageId: string): Promise<AmericanoView> {
  return withTenant(auth.orgId, async (tx) => {
    const [stage] = await tx<{ kind: string; config: Record<string, unknown> }[]>`
      select kind, config from stages where id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "americano") throw new HttpError(422, "not an americano stage");
    const mode = stage.config.mode === "mexicano" ? "mexicano" : "americano";

    const fixtures = await tx<FxRow[]>`
      select f.id, f.round_no, f.seq_in_round, f.home_entrant_id, f.away_entrant_id, f.status,
             (m.state->'score'->>'home')::numeric as home_score,
             (m.state->'score'->>'away')::numeric as away_score,
             eh.display_name as home_label, ea.display_name as away_label
      from fixtures f
      left join match_states m on m.fixture_id = f.id
      left join entrants eh on eh.id = f.home_entrant_id
      left join entrants ea on ea.id = f.away_entrant_id
      where f.stage_id = ${stageId}
      order by f.round_no, f.seq_in_round`;

    // W7a Task 11 (RB7-O13): the persons of each pair, so the court row's no-show checklist names its four players.
    const seatRows = await tx<{ entrant_id: string; person_id: string; name: string }[]>`
      select em.entrant_id, em.person_id, p.full_name as name
        from entrant_members em join persons p on p.id = em.person_id
       where em.entrant_id in (select home_entrant_id from fixtures where stage_id = ${stageId} union select away_entrant_id from fixtures where stage_id = ${stageId})
       order by p.full_name, em.person_id`;
    const playersOf = (entrantId: string | null) =>
      seatRows.filter((r) => r.entrant_id === entrantId).map((r) => ({ person_id: r.person_id, name: r.name }));

    const roundMap = new Map<number, AmericanoMatch[]>();
    for (const f of fixtures) {
      const round = f.round_no ?? 0;
      const list = roundMap.get(round) ?? [];
      list.push({
        fixture_id: f.id,
        court: f.seq_in_round ?? 1,
        status: f.status,
        team1: { entrant_id: f.home_entrant_id ?? "", label: f.home_label ?? "TBD", score: f.home_score, players: playersOf(f.home_entrant_id) },
        team2: { entrant_id: f.away_entrant_id ?? "", label: f.away_label ?? "TBD", score: f.away_score, players: playersOf(f.away_entrant_id) },
      });
      roundMap.set(round, list);
    }
    const rounds: AmericanoRound[] = [...roundMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([round_no, matches]) => ({ round_no, matches }));

    return { stage_id: stageId, mode, settings: americanoSettingsOf(stage.config), rounds, leaderboard: await loadAmericanoStandings(tx, stageId) };
  });
}
