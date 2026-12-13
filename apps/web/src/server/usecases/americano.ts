import "server-only";
// Americano / Mexicano read model (Jul3/08 §3): the rotation grid and the session table. A disposable projection of the score ledger —
// reads only.
//
// W7a app PR A Task 9 (RB7-L3 both halves, O1, O3, O13 reader, E11): the table is THE one standings function (`americanoStandings`,
// lib/americano-standings.ts) over one read (`loadAmericanoStandings`, below). Its rows feed the panel's view (`americanoView`), the
// carry-over's seeding (`americanoPlacementTables`, stages/carry-over.ts) and the mexicano draw's input (`mexicanoDrawInput`, read by
// stages/generators.ts) — so the table, the next stage and the next round can never count different results.
import { americanoSettingsOf, type AmericanoSettings } from "@/lib/americano-settings";
import { ABSENCE_READ_STATUSES, AMERICANO_COURT_UNREADABLE, AMERICANO_BYES_METRIC, AMERICANO_CREDIT_METRIC, americanoRowsOf, americanoStandings, countsPoints, inFieldByPresence, joinedBeforeRoundByTime, roundIsTerminal, type StandingsFixture, type StandingsPerson, type StandingsRow } from "@/lib/americano-standings";
import { sql, withTenant, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { americanoCourtUnreadableRefusal } from "@/lib/americano-door";
import { routes } from "@/lib/routes";
import type { AuthCtx } from "@/server/api-v1/auth";
import { pairPointsOf } from "@/server/engine-db/americano-points";
import { hasActiveAbandonSql } from "@/server/engine-db/recorded-abandon";
import { log } from "@/server/logger";
import type { StandingsRow as EngineStandingsRow } from "@seazn/engine/competition";
import type { MexicanoDrawInput } from "@seazn/engine/scheduling";
import { standingAbsencesSql } from "./americano-off-script";
import { presenceOf, type Presence, type PresenceRow } from "./americano-presence";
import { halfPlayedSitOuts, lateJoinRound, neverInField } from "@/lib/americano-presence-rules";
import { americanoSettingsLocked, fixtureStartedSql } from "./fixture-started-sql";
import { divisionHasStarted } from "./stages/helpers";

export interface AmericanoMatch {
  fixture_id: string;
  /** The fixture's number in its division and the address of the sport's own scorer for it (app PR B Task 5, RB7-S1, R24 pick 1): the court
   *  row is a link there - the panel posts no score of its own. */
  fixture_no: number;
  href: string;
  /** Voided with a withdrawal's expunge: no match any more, so the panel gives the court no door (R27). */
  expunged: boolean;
  /** B4 batch-fix (B4 I-2): `AMERICANO_COURT_UNREADABLE` when the table could not read this court (it counts nothing and is named here, the
   *  court keeping its door so the scorer can be opened to check it); null on a court read whole. */
  unreadable: typeof AMERICANO_COURT_UNREADABLE | null;
  /** T15 F10 (review m-10): a walkover stands on this court (forfeited, or finalized after it), so a finalized one is never read as scored. */
  walkover: boolean;
  court: number;
  status: string;
  team1: AmericanoSide;
  team2: AmericanoSide;
}
/** One pair of a court: the entrant, its label, its points and the persons seated (the no-show control names them). `score` is the
 *  pair's points as the table counts them (app PR B Task 4, RB7-S2/S4/S8: the sport's own unit, summed over every game or set) on a
 *  COUNTED court (app PR B Task 9, RB7-O2: a timed session's court abandoned after play began included); on a court IN PLAY, the points so
 *  far in the same unit (T15 F10, review m-11: they count nothing on the table yet); and null on any other (not played yet, a walkover, a
 *  game-out abandon, a cancelled or expunged court). */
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
  /** T15 F10 (review m-6): whether a settings PATCH would be refused AMERICANO_SETTINGS_LOCKED now (`americanoSettingsLocked`, its own read). */
  settings_locked: boolean;
  rounds: AmericanoRound[];
  /** The table, in display order (place, then name within a shared place): every player on the roster, at 0 before anything counts. */
  leaderboard: StandingsRow[];
  /** App PR B Task 8 (RB7-O5, O6, O7; R24 pick 6, the server half): the round a player added now joins before (`lateJoinRound`). For an
   *  americano, rounds `late_join_round` to the last round are redrawn to seat them and rounds 1 to `late_join_round - 1` stay as they are;
   *  for a mexicano it is the next draw. */
  late_join_round: number;
  /** App PR B Task 8 (RB7-O5, O8; R24 pick 5, the server half): each player whose field is not the whole session - a late joiner
   *  ("joined round N": `joined_before_round` above 1) or an early leaver ("left after round N": `left_after_round` set). */
  field_changes: { person_id: string; joined_before_round: number; left_after_round: number | null; returned_before_round: number | null }[];
  /** App PR B Task 10 (RB7-A6; R24 pick 4 "A"): an americano's round count as stored (`config.rounds`), what Generate draws; null for a
   *  mexicano (RB7-E8: one round at a time, no count). The rounds hint reads it with `court_count` and `field_size`. */
  planned_rounds: number | null;
  /** The courts in play (`config.courtCount`), null when the stage stores none. */
  court_count: number | null;
  /** The session's players (`americanoFieldSize`: the persons of its active one-person entrants, each once). */
  field_size: number;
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

/** #239: the session pairs minted in a division, each with the player entrants behind it - the public hub's read, so a player's
 *  matches can be found through the pair they sit in. One row per member; `playerId` null when that person has no entry of their
 *  own. A player is what the draw seats (`americanoFieldEntrantSql`). Ids only, never a name. */
export async function readSessionPairs(divisionId: string): Promise<{ pairId: string; playerId: string | null }[]> {
  return sql<{ pairId: string; playerId: string | null }[]>`
    select sp.id as "pairId", player.id as "playerId"
    from entrants sp
    join entrant_members pm on pm.entrant_id = sp.id
    left join lateral (
      select e.id from entrant_members em
      join entrants e on e.id = em.entrant_id
      where em.person_id = pm.person_id and e.division_id = sp.division_id and ${americanoFieldEntrantSql(sql as unknown as Tx, "e")}
    ) player on true
    where sp.division_id = ${divisionId} and sp.session_pair`;
}

/** App PR B Task 7 (RB7-A11, E14): the field an americano's or mexicano's format max (`AMERICANO_MAX_PLAYERS`, lib/format-max-entrants.ts)
 *  is judged on - the PERSONS the draw seats: the one member of each active field entrant (`americanoFieldEntrantSql`), each person once
 *  (T15 F8). A minted pair is a seat, an entrant with no person seats nobody, and one person behind two entrants (a person merge) is one
 *  player. One count for the create door's, Generate's and Start's gate (stages/stage-graph.ts, stages/generate-tx.ts), the view's
 *  `field_size` and the division page's Start button (`readAmericanoFieldSize`). */
export async function americanoFieldSize(tx: Tx, divisionId: string): Promise<number> {
  const [{ n }] = await tx<{ n: number }[]>`
    select count(distinct em.person_id)::int as n
      from entrants e join entrant_members em on em.entrant_id = e.id
     where e.division_id = ${divisionId} and e.status in ('registered', 'confirmed') and ${americanoFieldEntrantSql(tx, "e")}`;
  return n;
}

/** The division page's read of that count (Start's disabled state), so the button and the refusal can never disagree. */
export function readAmericanoFieldSize(auth: AuthCtx, divisionId: string): Promise<number> {
  return withTenant(auth.orgId, (tx) => americanoFieldSize(tx, divisionId));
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
  /** The fold's stored state (`match_states.state`), null with no row. */
  state: unknown;
  expunged: boolean;
  forfeit_by: string | null;
  absent: string[];
  home_persons: string[];
  away_persons: string[];
  /** App PR B Task 9 (RB7-O2; fix round 1, I2): on an abandoned fixture, whether its ledger holds an ACTIVE `core.start` (one no
   *  `core.void` targets; a void is not voidable); null on every other status. */
  began: boolean | null;
}
interface FieldJson {
  person_id: string;
  status: string;
  created_at: string;
}
interface StandingsRead {
  stage: { id: string; division_id: string; kind: string; config: Record<string, unknown> | null; sport_key: string; module_version: string } | null;
  fixtures: FxJson[];
  field: FieldJson[];
  names: { id: string; name: string }[];
  /** App PR B Task 6 (RB7-L6): the newest mexicano draw's seed-split runs (`fixtures_generated.payload.split_by_draw_seed`); null when
   *  no draw recorded one (an americano, or nothing drawn yet). */
  split: unknown;
  /** App PR B Task 7 (V580): the stage's `americano_presence` rows, read in the same statement (one snapshot with the fixtures). */
  presence: PresenceRow[];
}

/** The stored runs, read defensively: a ledger row is JSON, so anything but an array of arrays of ids is a broken write, refused by name. */
function splitRunsOf(stageId: string, raw: unknown): string[][] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every((run) => Array.isArray(run) && run.every((id) => typeof id === "string"))) {
    throw new Error(`loadAmericanoStandings: stage ${stageId}'s split_by_draw_seed is not a list of runs of player ids`);
  }
  return raw as string[][];
}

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
 * THE read behind every americano/mexicano table: the stage's fixtures (round, draw time, status, the folded state its points are read from, the decided winner),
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
 * reads as an exit). With no later draw, after every draw. App PR B's join/leave record (americano_presence, V580) gives the exact time: a recorded `left_after_round` (Task 8's writer) is read as is.
 * Fix round 1 (I1): the same leave BY ROUND too (`left_before_round` = that last seat's round + 1, or 1 with none) - an americano draws
 * every round in one insert, so its rounds share one draw time and the time alone kept every bye after the leave.
 */
export async function loadAmericanoStandings(tx: Tx, stageId: string): Promise<StandingsRow[]> {
  return (await readAmericanoTable(tx, stageId)).rows;
}

/** The read behind `loadAmericanoStandings`, with the fixtures it counted: the panel's view prints each court's points from these, so a
 *  court on the panel and its four rows on the table are one read (RB7-S8). App PR B Task 4 (X-AM-9; RB7-S2, S4): a counted fixture's
 *  points are the engine's per-sport points table over its folded state (`pairPointsOf`, the division's pinned module) - never
 *  `state.score`, which only generic's score mode carries. */
async function readAmericanoTable(
  tx: Tx,
  stageId: string,
  /** B4 batch-fix (B4 I-2): `seatsOnly` - the roster doors' read (`americanoFieldAt`: a join, a leave, a redraw's field). It reads presence
   *  and seats, never a court's folded state or the stored split: a counted court's points are not read (its rows' points are 0 and never
   *  shown or stored), so no fold fault can block a withdrawal, an add, a Reinstate, an import or a registration confirm. */
  opts: { seatsOnly?: boolean } = {},
): Promise<{ rows: StandingsRow[]; fixtures: StandingsFixture[]; settings: AmericanoSettings; presence: ReadonlyMap<string, Presence>; persons: StandingsPerson[] }> {
  const [read] = await tx<StandingsRead[]>`
    with st as (
      select s.id, s.division_id, s.kind, s.config, d.sport_key, d.module_version
        from stages s join divisions d on d.id = s.division_id
       where s.id = ${stageId}
    ),
    fx as (
      select f.id, f.round_no, f.created_at, f.status, f.outcome, f.home_entrant_id as home, f.away_entrant_id as away,
             m.state,
             ${hasActiveAbandonSql(tx, "f", { expunge: true })} as expunged,
             (select e.payload ->> 'by' from score_events e
               where e.fixture_id = f.id and e.type = 'core.forfeit'
                 and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
               order by e.seq desc limit 1) as forfeit_by,
             ${standingAbsencesSql(tx, "f")} as absent,
             array(select em.person_id from entrant_members em where em.entrant_id = f.home_entrant_id order by em.person_id) as home_persons,
             array(select em.person_id from entrant_members em where em.entrant_id = f.away_entrant_id order by em.person_id) as away_persons,
             case when f.status = 'abandoned' then
               exists (select 1 from score_events e
                        where e.fixture_id = f.id and e.type = 'core.start'
                          and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id))
             end as began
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
                      where p.id in (select person_id from people)), '[]'::json) as names,
           (select e.payload -> 'split_by_draw_seed' from division_events e
             where e.division_id = (select division_id from st) and e.type = 'fixtures_generated'
               and e.payload ->> 'stage_id' = ${stageId} and e.payload ? 'split_by_draw_seed'
               -- App PR B Task 10 (Task 6 m1; fix round 1, m6): an UNDONE draw split nobody - after Undo of "Draw next round" the label goes
               -- with the round; a Redo brings both back. Read off the draw's own rows (fixture_ids, the Undo contract: Undo deletes every one,
               -- Redo restores them under the same ids), not the edit watermark, which any later append clears while the round stays gone.
               -- T15 F6 (review m-15): a round CANCELLED whole (an open round below four present) is gone the same way.
               and exists (select 1 from fixtures f
                            where f.stage_id = ${stageId} and f.status <> 'cancelled' and f.id::text in (select jsonb_array_elements_text(e.payload -> 'fixture_ids')))
             order by e.seq desc limit 1) as split,
           coalesce((select json_agg(json_build_object('person_id', ap.person_id, 'joined_before_round', ap.joined_before_round,
                                                       'sit_out_baseline', ap.sit_out_baseline, 'left_after_round', ap.left_after_round,
                                                       'returned_before_round', ap.returned_before_round, 'earlier_gaps', ap.earlier_gaps))
                       from americano_presence ap where ap.stage_id = ${stageId}), '[]'::json) as presence`;
  if (!read?.stage) throw new Error(`loadAmericanoStandings: stage ${stageId} not found`);
  if (read.stage.kind !== "americano") throw new Error(`loadAmericanoStandings: stage ${stageId} is ${read.stage.kind}, not americano`);
  const settings = americanoSettingsOf(read.stage.config);
  const { sport_key: sportKey, module_version: moduleVersion } = read.stage;

  const fixtures: StandingsFixture[] = read.fixtures.map((f) => {
    if (f.round_no === null) throw new Error(`loadAmericanoStandings: fixture ${f.id} has no round`);
    const seats: StandingsFixture = {
      id: f.id,
      round_no: f.round_no,
      created_at: f.created_at,
      status: f.status,
      expunged: f.expunged,
      home: { entrant_id: f.home ?? "", persons: f.home_persons, score: null },
      away: { entrant_id: f.away ?? "", persons: f.away_persons, score: null },
      forfeit_by: null,
      absent: [],
      winner: null,
    };
    // B4 batch-fix (B4 I-2; B3 PRIORITY, Task 6 m4 class): one court the table cannot read degrades ALONE - logged, carried as
    // AMERICANO_COURT_UNREADABLE (seated, nothing counted) - so the panel, every other court and every roster door stay usable.
    try {
      // A walkover side stands only on the statuses that hold one (Task 7: forfeited, or finalized after it).
      const forfeitBy = ABSENCE_READ.has(f.status) ? f.forfeit_by : null;
      const fx: StandingsFixture = {
        ...seats,
        forfeit_by: forfeitBy,
        absent: f.absent,
        winner: winnerOf(f),
        // App PR B Task 9 (RB7-O2; fix round 1, I2): did play begin before the abandon - an active Start, read in the query above.
        ...(f.began === null ? {} : { began: f.began }),
      };
      // RB7-L3, O2: THE counted predicate (`countsPoints`, the table's own reading), so the points read here and the fixtures the table
      // counts cannot disagree. Every other fixture's pairs bank nothing, and its state is never read for points (an awarded walkover's
      // synthesised state included: `awardedMatchState`).
      if (!countsPoints(fx, settings)) return fx;
      // The roster doors' read counts the seat, never the fold (I-2): the court is counted with no points read.
      if (opts.seatsOnly === true) return { ...fx, home: { ...fx.home, score: 0 }, away: { ...fx.away, score: 0 } };
      // A counted fixture was folded, so it has a stored state; one without is a broken read, refused by name (and degraded, below).
      if (f.state === null || f.state === undefined) throw new Error(`loadAmericanoStandings: counted fixture ${f.id} (${f.status}) has no folded state`);
      const points = pairPointsOf(sportKey, moduleVersion, f.state);
      for (const n of [points.home, points.away]) {
        if (!Number.isInteger(n) || n < 0) throw new Error(`loadAmericanoStandings: counted fixture ${f.id}'s points ${n} are not a whole non-negative number`);
      }
      return { ...fx, home: { ...fx.home, score: points.home }, away: { ...fx.away, score: points.away } };
    } catch (err) {
      log.warn({ err, stageId, fixtureId: f.id }, "americano court unreadable: left off the table, named on its court");
      return { ...seats, unreadable: AMERICANO_COURT_UNREADABLE };
    }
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

  // App PR B Task 7 (RB7-B7, V580): the field by ROUND - each person's presence row (Generate writes round 1's field; Task 8 the late join
  // and the leave). A person with no row (a stage drawn before V580, or one added since Generate whose join no writer recorded yet) is
  // read by time, PR A's reading (`joinedBeforeRoundByTime`). A recorded leave is the exact one; with none, the derived bound below.
  const presence = presenceOf(stageId, read.presence);
  const persons: StandingsPerson[] = [...byPerson.entries()].map(([person_id, s]) => {
    const name = nameOf.get(person_id);
    if (name === undefined) throw new Error(`loadAmericanoStandings: person ${person_id} has no name row`);
    const row = presence.get(person_id);
    // B4 batch-fix (B4 I-1): a recorded leave (`left_after_round`) is the leave - no derived time or round bound rides beside it. The derived
    // bound is PR A's, only for a person whose leave nobody recorded (a stage drawn before V580, or a bare status PATCH).
    // T15 F4 (I5): a recorded leave CLOSES the stint only with no open return; a departed player back in the field when she went (a door
    // that recorded no leave) is bounded by the derived leave, as one with none.
    const closedLeave = (row?.left_after_round ?? null) !== null && (row?.returned_before_round ?? null) === null;
    const left_at = s.active || closedLeave ? null : derivedLeave(person_id);
    return {
      person_id,
      name,
      active: s.active,
      joined_before_round: row?.joined_before_round ?? joinedBeforeRoundByTime(s.joined, fixtures),
      left_after_round: row?.left_after_round ?? null,
      returned_before_round: row?.returned_before_round ?? null,
      earlier_gaps: row?.earlier_gaps ?? [],
      left_at,
      left_before_round: left_at === null ? null : (lastSeatRound.get(person_id) ?? 0) + 1,
    };
  });
  // B4 I-2 (Task 6 m4): a malformed stored split only loses its labels - logged, never a refused table. The roster read never reads it.
  let runs: string[][] = [];
  if (opts.seatsOnly !== true) {
    try {
      runs = splitRunsOf(stageId, read.split);
    } catch (err) {
      log.warn({ err, stageId }, "americano split_by_draw_seed unreadable: no split labels");
    }
  }
  return { rows: americanoStandings(persons, fixtures, settings, runs), fixtures, settings, presence, persons };
}

/** T15 F1 (review I1, B4 D-5): the first court the table could not read (`AMERICANO_COURT_UNREADABLE`), refused by name - the panel may
 *  degrade it alone, but a stored table, a completion and a draw computed without its points would be silently short. */
function refuseUnreadableCourt(stageId: string, fixtures: readonly StandingsFixture[]): void {
  const bad = fixtures.find((f) => f.unreadable !== undefined);
  if (bad !== undefined) throw americanoCourtUnreadableRefusal(stageId, bad.id, bad.round_no);
}

/** App PR B Task 8 (RB7-O5, O8, O9, B1, B9): the session's field at round `round`, off the ONE table read. */
export interface AmericanoFieldAt {
  /** The persons in the field at `round`, sorted: active (an entrant in the field), joined by then (`joined_before_round <= round`) and not
   *  left before it (`left_after_round` null or at least `round`). A withdrawn player is never present (O10). */
  present: string[];
  /** Each person's rotation BEFORE `round` (B9: sit-outs + the stored joiner baseline): the table's rotation (`americanoRowsOf`: byes of the
   *  finished rounds, off-script credits, baseline) plus the rounds before `round` that are not finished yet in which the person was in the
   *  field and seated on no court - a sit-out the table counts once that round finishes. So a joiner's baseline and a redraw's sit-outs
   *  read a half-played round's sitters as having sat (B1 holds every later round). */
  rotation: ReadonlyMap<string, number>;
  /** Each person's first round in the field, as the table reads it (their presence row, else PR A's reading by time). */
  joined: ReadonlyMap<string, number>;
}
export async function americanoFieldAt(tx: Tx, stageId: string, round: number): Promise<AmericanoFieldAt> {
  // B4 I-2: the roster doors read presence + seats (`seatsOnly`), never the folded table.
  const { rows, fixtures, presence, persons } = await readAmericanoTable(tx, stageId, { seatsOnly: true });
  const rotation = new Map(americanoRowsOf(rows, presence).map((r) => [r.playerId, r.rotation]));
  const seatedIn = new Map<number, Set<string>>();
  for (const f of fixtures) {
    const set = seatedIn.get(f.round_no) ?? new Set<string>();
    for (const p of [...f.home.persons, ...f.away.persons]) set.add(p);
    seatedIn.set(f.round_no, set);
  }
  const inField = (p: StandingsPerson, r: number) => inFieldByPresence(p, r);
  // B9: an unfinished earlier round's sitters read as having sat (the presence rules' `halfPlayedSitOuts`).
  const byId = new Map(persons.map((p) => [p.person_id, p]));
  const extra = halfPlayedSitOuts(seatedIn, round, persons.map((p) => p.person_id), (r) => roundIsTerminal(fixtures, r), (id, r) => inField(byId.get(id)!, r));
  for (const [p, n] of extra) rotation.set(p, (rotation.get(p) ?? 0) + n);
  return {
    present: persons.filter((p) => p.active && inField(p, round)).map((p) => p.person_id).sort(),
    rotation,
    joined: new Map(persons.map((p) => [p.person_id, p.joined_before_round])),
  };
}

/**
 * Task 15 fix wave (review I1): the americano's STORED table - the one table (`loadAmericanoStandings`) in the shape every stored-table
 * reader takes (`standings_snapshots`: the public Standings tab, `GET /stages/{id}/standings`, the Standings export, the embed and the
 * public API), so no surface shows a second table. It replaces the league fold of the per-round PAIR entrants, which ranked pairs by 3/1/0
 * league points (driven 2026-12-05). Written wherever a table stage's table is written (`rankWithStoredLots`, engine-db/competition/
 * standings.ts: every result's refold, the generate's, the completion's), so it is never a second computation - only the rows of the one.
 *
 * Each row is a player's individual entrant of the division's field (`americanoFieldEntrantSql`): the active one, else the newest (a
 * withdrawn player keeps her place in the table, as on the panel; the readers mark her by status - but one never in the field is not in
 * the table at all, ruling "defect I-2", `americanoStandings`). `rank` is the place (a shared place is
 * one rank twice), `points` the ranked total (points + credit), `won`/`drawn`/`lost` the counted matches, and `metrics` the counted points
 * for and against and their difference (`for`, `against`, `diff`: the generic score sport's own metric keys, so its table prints them;
 * another sport's metric columns read "—"; the points are each sport's own unit, app PR B Task 4). Nothing counted: every row
 * `level` (the engine's no-table marker, anti-goal 3), so no reader names a leader. A person with no individual entrant left in the field
 * cannot be named by a stored row: left out, logged (`americano_table_unmapped`) - the panel still lists her.
 */
export async function americanoStoredTable(tx: Tx, stageId: string): Promise<(EngineStandingsRow & { rank: number })[]> {
  const read = await readAmericanoTable(tx, stageId);
  // T15 F1 (review I1): a court the table cannot read is never stored as "counted nothing" - the refold refuses (its best-effort callers
  // keep the last good snapshot) and so does the completion, so no reader is served a table short of a court's points.
  refuseUnreadableCourt(stageId, read.fixtures);
  const table = read.rows;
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
      metrics: { for: row.points, against: row.points - row.diff, diff: row.diff, [AMERICANO_BYES_METRIC]: row.byes, [AMERICANO_CREDIT_METRIC]: row.credit },
      rank: row.place,
      ...(level ? { level: true } : {}),
    });
  }
  return rows;
}

/**
 * App PR B Task 2 (engine 12.0.0, X-MX-1 ... X-MX-5; RB7-M1 to M4, B1, B6, L6): the mexicano draw's input (`drawMexicanoRound`) for the
 * present players, from the ONE table (`loadAmericanoStandings`), so the draw and the table count the same results (L3):
 *  - each present player's row as the engine's `AmericanoRow`: points won and conceded (`points - diff`), matches won, games played,
 *    and the sit-outs (B10; Task 6 adds the baseline to `rotation`, below); the engine picks the sitters itself (the fewest
 *    sit-outs, ties the lowest placed) - PR A's interim app-side pick (`mexicanoSeatedDrawInput`) is gone;
 *  - `partnerHistory`: the History rule (A12, M4, O1, E15): every drawn fixture of earlier rounds that is neither expunged nor
 *    cancelled, whatever its status, gives its two partnerships (a no-show pair is history, a cancelled court's pair never is).
 * A present player missing from the table is a defect (the table reads every person on the stage and in the field): refused loudly.
 *
 * App PR B Task 6 (X-MX-1 ... X-MX-5; RB7-M1, M4, B6, B9, B10, L6, O1, O7, E15; rulings 326, 327): the WHOLE input of one round's draw, so
 * the generator only hands it to the engine:
 *  - `rows`: the present players only (the caller's active field; a withdrawn player is not drawn, R27), through THE one mapping the table
 *    orders by (`americanoRowsOf`): byes = seats withheld + credited sit-outs, rotation = byes + the joiner baseline (B9). A late joiner is
 *    on the table at 0 and is placed by those 0 points (O7);
 *  - `credit`: the stage's bye credit (B4), the one the table reads;
 *  - `partnerHistory`: the History rule over the rounds BEFORE `roundNo`;
 *  - `seeds`: round 1 only (M1: "round 1 is by seed when seeds are set"; later rounds have a table), and only when any is set.
 */
export interface MexicanoDraw {
  /** The present players' person ids. */
  players: readonly string[];
  roundNo: number;
  courtCount: number;
  /** The stage's stored draw seed (`americanoDrawSeed`). */
  drawSeed: number;
  /** The entrants' seeds by person (M1); empty when none is set. */
  seeds: ReadonlyMap<string, number>;
}
export async function mexicanoDrawInput(tx: Tx, stageId: string, draw: MexicanoDraw): Promise<MexicanoDrawInput> {
  const { rows: table, settings, presence, fixtures } = await readAmericanoTable(tx, stageId);
  // T15 F1 (review I1): the draw never pairs on a table short of a court's points (Draw next round, the open round's redraw).
  refuseUnreadableCourt(stageId, fixtures);
  const at = new Map(table.map((r) => [r.person_id, r]));
  const present = draw.players.map((p): StandingsRow => {
    const row = at.get(p);
    if (row === undefined) throw new Error(`mexicanoDrawInput: player ${p} is not on stage ${stageId}'s table`);
    return row;
  });
  // B9 (app PR B Task 7, V580): the joiner's stored sit-out baseline, off the table's own read of the stage's presence rows (`presence`
  // above): rotation = sit-outs + baseline. A player with no row has baseline 0 (`americanoRowsOf`, the {1, 0, null} reading).
  const sides = await tx<{ id: string; round_no: number; persons: string[] }[]>`
    select f.id, f.round_no, array(select em.person_id from entrant_members em where em.entrant_id = s.entrant_id order by em.person_id) as persons
      from fixtures f
      cross join lateral (values (f.home_entrant_id), (f.away_entrant_id)) as s(entrant_id)
     where f.stage_id = ${stageId}
       and f.round_no < ${draw.roundNo}
       and f.status <> 'cancelled'
       and not (${hasActiveAbandonSql(tx, "f", { expunge: true })})
     order by f.round_no, f.seq_in_round`;
  // T15 F6 (review m-16): a side that is not two players is a court the draw cannot read. Dropped from the history it would let the engine pair
  // the two again (M4), so it is refused by name as an unreadable court is, as the americano planner refuses it (lib/americano-redraw.ts).
  const partnerHistory = sides.map((side): [string, string] => {
    if (side.persons.length !== 2) throw americanoCourtUnreadableRefusal(stageId, side.id, side.round_no);
    return [side.persons[0]!, side.persons[1]!];
  });
  return {
    roundNo: draw.roundNo,
    courtCount: draw.courtCount,
    rows: americanoRowsOf(present, presence),
    credit: settings.byeCredit,
    partnerHistory,
    drawSeed: draw.drawSeed,
    ...(draw.roundNo === 1 && draw.seeds.size > 0 ? { seeds: draw.seeds } : {}),
  };
}

interface FxRow {
  id: string;
  fixture_no: number | null;
  round_no: number | null;
  seq_in_round: number | null;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  status: string;
  home_label: string | null;
  away_label: string | null;
  /** The folded state of a court in play; null on every other. */
  live_state: unknown;
}

/** T15 F10 (review m-11): the points so far on a court in play, off its folded state by the table's own reader. Null on any other court, and
 *  on one whose state cannot be read (logged: a court being scored never takes the panel down). */
function livePoints(sportKey: string, moduleVersion: string, f: FxRow): { home: number; away: number } | null {
  if (f.live_state === null || f.live_state === undefined) return null;
  try {
    return pairPointsOf(sportKey, moduleVersion, f.live_state);
  } catch (err) {
    log.warn({ err, fixtureId: f.id }, "americano court in play unreadable: no points so far shown");
    return null;
  }
}

export async function americanoView(auth: AuthCtx, stageId: string): Promise<AmericanoView> {
  return withTenant(auth.orgId, async (tx) => {
    const [stage] = await tx<{ kind: string; config: Record<string, unknown>; org_slug: string; comp_slug: string; div_slug: string; division_id: string; sport_key: string; module_version: string }[]>`
      select s.kind, s.config, o.slug as org_slug, c.slug as comp_slug, d.slug as div_slug, s.division_id, d.sport_key, d.module_version
        from stages s join divisions d on d.id = s.division_id join competitions c on c.id = d.competition_id join organizations o on o.id = c.org_id
       where s.id = ${stageId}`;
    if (!stage) throw new HttpError(404, "stage not found");
    if (stage.kind !== "americano") throw new HttpError(422, "not an americano stage");
    const mode = stage.config.mode === "mexicano" ? "mexicano" : "americano";

    const fixtures = await tx<FxRow[]>`
      select f.id, f.fixture_no, f.round_no, f.seq_in_round, f.home_entrant_id, f.away_entrant_id, f.status,
             eh.display_name as home_label, ea.display_name as away_label,
             case when f.status = 'in_play' then (select m.state from match_states m where m.fixture_id = f.id) end as live_state
      from fixtures f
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

    // Each court's points are the table's own read of it (RB7-S8): one reader for the panel and the table.
    const table = await readAmericanoTable(tx, stageId);
    const counted = new Map(table.fixtures.map((f) => [f.id, f]));
    const roundMap = new Map<number, AmericanoMatch[]>();
    for (const f of fixtures) {
      const own = counted.get(f.id);
      const round = f.round_no ?? 0;
      const list = roundMap.get(round) ?? [];
      // A fixture of a drawn stage always has its number (the division's ordinal); one without is a broken read, refused by name.
      if (f.fixture_no === null) throw new Error(`americanoView: fixture ${f.id} has no fixture number`);
      const live = livePoints(stage.sport_key, stage.module_version, f);
      list.push({
        fixture_id: f.id,
        fixture_no: f.fixture_no,
        href: routes.fixture(stage.org_slug, stage.comp_slug, stage.div_slug, f.fixture_no),
        expunged: own?.expunged ?? false,
        unreadable: own?.unreadable ?? null,
        walkover: (own?.forfeit_by ?? null) !== null,
        court: f.seq_in_round ?? 1,
        status: f.status,
        team1: { entrant_id: f.home_entrant_id ?? "", label: f.home_label ?? "TBD", score: own?.home.score ?? live?.home ?? null, players: playersOf(f.home_entrant_id) },
        team2: { entrant_id: f.away_entrant_id ?? "", label: f.away_label ?? "TBD", score: own?.away.score ?? live?.away ?? null, players: playersOf(f.away_entrant_id) },
      });
      roundMap.set(round, list);
    }
    const rounds: AmericanoRound[] = [...roundMap.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([round_no, matches]) => ({ round_no, matches }));

    // The started predicate the redraw reads (`fixtureStartedSql`), so the notice names the rounds the add will redraw.
    const started = await tx<{ round_no: number; started: boolean }[]>`
      select f.round_no, ${fixtureStartedSql(tx, "f")} as started from fixtures f where f.stage_id = ${stageId} and f.round_no is not null`;
    const wholeAtLeastOne = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : null);
    const plan = {
      planned_rounds: mode === "americano" ? wholeAtLeastOne(stage.config.rounds) : null,
      court_count: wholeAtLeastOne(stage.config.courtCount),
      field_size: await americanoFieldSize(tx, stage.division_id),
    };
    return { stage_id: stageId, mode, settings: americanoSettingsOf(stage.config), settings_locked: await americanoSettingsLocked(tx, stageId), rounds, leaderboard: table.rows, late_join_round: lateJoinRound(mode, started, await divisionHasStarted(tx, stage.division_id)), ...plan,
      // Fix round 1, I-2 (ruling: "joined round N" only when N is one of the night's rounds): an americano player added after every round
      // started is admitted with nothing to redraw (Task 8 m3) - their presence row keeps `joined_before_round` past the last round so the
      // table credits them no bye, but that is no round they joined, so it is no field change. A mexicano's next round is still to be drawn:
      // its joiner joins it.
      // Defect fix (ruling "candidate defect"): a person NEVER in the field (left before the round they joined, `writeLeave`'s floor - a
      // joiner withdrawn before their first round, or a leaver before round 1) changed no round: no "joined" and no "left after round N" chip.
      field_changes: table.persons
        .filter((p) => !neverInField(p))
        .filter((p) => (p.joined_before_round > 1 && (plan.planned_rounds === null || p.joined_before_round <= plan.planned_rounds)) || p.left_after_round != null)
        .map((p) => ({ person_id: p.person_id, joined_before_round: p.joined_before_round, left_after_round: p.left_after_round ?? null,
                       returned_before_round: p.returned_before_round ?? null })) };
    // T15 F10 (review m-12): one moment - a result committed between two of these statements is in all of them or in none.
  }, { snapshot: true });
}
